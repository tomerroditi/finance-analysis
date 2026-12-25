import type { ConditionNode } from "../../services/api";

/**
 * Whether two tagging rules' filters can match the same transaction — judged
 * from the condition trees alone, so the answer holds for charges that have
 * not happened yet.
 *
 * Mirrors `backend/services/tagging_rule_overlap.py`; both are checked against
 * `ruleOverlapCases.json`. The test is sound and deliberately incomplete:
 * `false` means no transaction can satisfy both trees, `true` means no
 * contradiction was found. Two `description contains` conditions always can
 * overlap (some description holds both words), which is why overlap alone is
 * not a conflict.
 */

const TEXT_FIELDS = ["description", "account_name", "provider"];
const MAX_BRANCHES = 512;

type Branch = ConditionNode[];

/** A tree's alternatives, each a list of leaves that must all hold; `null` when too many to expand. */
export function branches(node: ConditionNode): Branch[] | null {
  if (node.type === "CONDITION") return [[node]];
  const children = (node.subconditions ?? []).map(branches);
  if (children.some((child) => child === null)) return null;
  const expanded = children as Branch[][];
  if (node.type === "OR") {
    const merged = expanded.flat();
    return merged.length <= MAX_BRANCHES ? merged : null;
  }
  if (node.type === "AND") {
    let combined: Branch[] = [[]];
    for (const child of expanded) {
      if (combined.length * child.length > MAX_BRANCHES) return null;
      combined = combined.flatMap((left) => child.map((right) => [...left, ...right]));
    }
    return combined;
  }
  return [];
}

function amountsPossible(conditions: ConditionNode[]): boolean {
  let low = -Infinity;
  let lowOpen = false;
  let high = Infinity;
  let highOpen = false;
  const raise = (bound: number, open: boolean) => {
    if (bound > low || (bound === low && open)) [low, lowOpen] = [bound, open];
  };
  const lower = (bound: number, open: boolean) => {
    if (bound < high || (bound === high && open)) [high, highOpen] = [bound, open];
  };
  for (const { operator, value } of conditions) {
    const number = (raw: unknown) => (raw === null || raw === "" ? NaN : Number(raw));
    if (operator === "between") {
      if (!Array.isArray(value)) return false;
      const [from, to] = [number(value[0]), number(value[1])];
      if (Number.isNaN(from) || Number.isNaN(to)) return false;
      raise(from, false);
      lower(to, false);
      continue;
    }
    const bound = number(value);
    if (Number.isNaN(bound)) return false;
    if (operator === "equals") {
      raise(bound, false);
      lower(bound, false);
    } else if (operator === "gt" || operator === "gte") {
      raise(bound, operator === "gt");
    } else if (operator === "lt" || operator === "lte") {
      lower(bound, operator === "lt");
    } else {
      return false;
    }
  }
  if (low > high) return false;
  return !(low === high && (lowOpen || highOpen));
}

function servicesPossible(conditions: ConditionNode[]): boolean {
  const named = new Set<string>();
  for (const { operator, value } of conditions) {
    if (operator !== "equals") return false;
    named.add(String(value).toLowerCase().replace(/ /g, "_"));
  }
  return named.size <= 1;
}

function textPossible(conditions: ConditionNode[]): boolean {
  const grouped = new Map<string, string[]>();
  for (const { operator, value } of conditions) {
    const key = String(operator);
    grouped.set(key, [...(grouped.get(key) ?? []), String(value ?? "")]);
  }
  const known = ["equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with"];
  if ([...grouped.keys()].some((operator) => !known.includes(operator))) return false;

  const lowered = (operator: string) => (grouped.get(operator) ?? []).map((v) => v.toLowerCase());
  const contains = lowered("contains");
  const excluded = lowered("not_contains");
  const starts = lowered("starts_with");
  const ends = lowered("ends_with");

  const exact = new Set(grouped.get("equals") ?? []);
  if (exact.size > 1) return false;
  if (exact.size === 1) {
    const [value] = exact;
    const low = value.toLowerCase();
    return (
      !(grouped.get("not_equals") ?? []).includes(value) &&
      contains.every((part) => low.includes(part)) &&
      !excluded.some((part) => low.includes(part)) &&
      starts.every((part) => low.startsWith(part)) &&
      ends.every((part) => low.endsWith(part))
    );
  }

  // Two prefixes (or suffixes) fit one value only if one extends the other.
  for (const one of starts) {
    for (const other of starts) {
      if (!one.startsWith(other) && !other.startsWith(one)) return false;
    }
  }
  for (const one of ends) {
    for (const other of ends) {
      if (!one.endsWith(other) && !other.endsWith(one)) return false;
    }
  }
  // A required fragment that itself holds an excluded one can never appear.
  const required = [...contains, ...starts, ...ends];
  return !excluded.some(
    (banned) => banned === "" || required.some((fragment) => fragment.includes(banned)),
  );
}

function satisfiable(leaves: Branch): boolean {
  const byField = new Map<string, ConditionNode[]>();
  for (const leaf of leaves) {
    const field = String(leaf.field);
    byField.set(field, [...(byField.get(field) ?? []), leaf]);
  }
  for (const [field, conditions] of byField) {
    const possible =
      field === "amount"
        ? amountsPossible(conditions)
        : field === "service"
          ? servicesPossible(conditions)
          : TEXT_FIELDS.includes(field)
            ? textPossible(conditions)
            : false;
    if (!possible) return false;
  }
  return true;
}

/**
 * Tell whether some transaction could match both condition trees.
 *
 * @returns `false` only when the filters contradict each other on some field
 *   in every combination of their branches.
 */
export function canOverlap(first: ConditionNode, second: ConditionNode): boolean {
  const mine = branches(first);
  const theirs = branches(second);
  if (mine === null || theirs === null) return true;
  return mine.some((a) => theirs.some((b) => satisfiable([...a, ...b])));
}

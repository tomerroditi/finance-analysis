import type { ConditionNode, TaggingRule } from "../../services/api";
import type { Transaction } from "../../types/transaction";
import { evalConditionTree, isRuleApplicable } from "../../utils/taggingRuleEval";
import { branches, canOverlap } from "./ruleOverlap";

/** Past this many texts an exclusion list stops being a readable rule. */
const MAX_EXCLUSIONS = 6;

/** An existing rule a new condition overlaps, and the transactions both match. */
export interface RuleConflict {
  rule: TaggingRule;
  overlap: Transaction[];
}

/**
 * A way to save the new rule so that it and the rules it conflicts with are
 * *provably* apart — no transaction, present or future, can match both.
 * `mine` is the new rule's branch; `others` are the conflicting rules as they
 * must be narrowed for that to hold (empty when the new rule's own exclusion
 * is enough).
 */
export type ConflictResolution = {
  mine: ConditionNode;
  others: { rule: TaggingRule; conditions: ConditionNode }[];
} & (
  | { kind: "exclude"; excluded: string[] }
  | { kind: "amount"; side: "below" | "above"; threshold: number }
  | { kind: "account"; account: string }
);

const leaf = (field: string, operator: ConditionNode["operator"], value: ConditionNode["value"]): ConditionNode => ({
  type: "CONDITION",
  field,
  operator,
  value,
});

/** `description contains <text>` — what the review queue's rule matches on. */
export function descriptionContains(text: string): ConditionNode {
  return leaf("description", "contains", text);
}

/**
 * The rules a new condition would be rejected against: those assigning a
 * different category/tag whose filters can overlap it *and* that match at
 * least one transaction it matches too. This is the backend's own test
 * (`check_conflicts`), run in the browser so the conflict can be shown before
 * anything is saved. Rules that could overlap but share no transaction yet
 * are {@link findPossibleOverlaps}' — allowed, and the likely ones among them
 * ({@link findLikelyOverlaps}) are worth a note.
 *
 * @param rules - Every tagging rule.
 * @param transactions - Every known transaction.
 * @param conditions - The new rule's conditions.
 * @param pair - The category/tag the new rule assigns; a rule assigning the
 *   same pair never conflicts. Omitted while nothing is picked yet, when every
 *   overlapping rule counts.
 */
export function findConflicts(
  rules: TaggingRule[],
  transactions: Transaction[],
  conditions: ConditionNode,
  pair?: { category: string; tag: string },
): RuleConflict[] {
  const matched = transactions.filter(
    (tx) => isRuleApplicable(tx) && evalConditionTree(conditions, tx),
  );
  if (matched.length === 0) return [];
  const conflicts: RuleConflict[] = [];
  for (const rule of rules) {
    if (pair && rule.category === pair.category && rule.tag === pair.tag) continue;
    if (!canOverlap(conditions, rule.conditions)) continue;
    const overlap = matched.filter((tx) => evalConditionTree(rule.conditions, tx));
    if (overlap.length > 0) conflicts.push({ rule, overlap });
  }
  return conflicts;
}

/**
 * Rules whose filters are not provably apart from a condition — the ones a
 * future transaction could match together with it, whether or not any does
 * today. A rule assigning the same pair is left out.
 */
export function findPossibleOverlaps(
  rules: TaggingRule[],
  conditions: ConditionNode,
  pair?: { category: string; tag: string },
): TaggingRule[] {
  return rules.filter(
    (rule) =>
      !(pair && rule.category === pair.category && rule.tag === pair.tag) &&
      canOverlap(conditions, rule.conditions),
  );
}

/** The description texts one alternative of a rule requires, lowercased. */
function requiredTexts(alternative: ConditionNode[]): string[] {
  return alternative
    .filter(
      (node) =>
        node.field === "description" &&
        ["contains", "starts_with", "ends_with", "equals"].includes(String(node.operator)),
    )
    .map((node) => String(node.value ?? "").trim().toLowerCase())
    .filter((text) => text !== "");
}

const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3);

/** One text sits inside the other, or they share a word: the same merchant, or close to it. */
function textsRelated(first: string, second: string): boolean {
  if (first.includes(second) || second.includes(first)) return true;
  const shared = new Set(words(first));
  return words(second).some((word) => shared.has(word));
}

/**
 * The possible overlaps worth telling the user about. Any two "description
 * contains" rules *could* match one future charge, so naming them all is
 * noise; what is likely is narrower — two alternatives that can hold together
 * and either name related texts ("AM" and "AMAZON", "SUPER PHARM" and
 * "SUPER YUDA") or where one of them names no description at all (a rule on
 * an amount or an account alone reaches every merchant).
 */
export function findLikelyOverlaps(
  rules: TaggingRule[],
  conditions: ConditionNode,
  pair?: { category: string; tag: string },
): TaggingRule[] {
  // An alternative still being typed (an empty value) says nothing yet.
  const blank = (node: ConditionNode) => node.value === null || node.value === undefined || node.value === "";
  const mine = branches(conditions)?.filter((alternative) => !alternative.some(blank)) ?? null;
  return findPossibleOverlaps(rules, conditions, pair).filter((rule) => {
    const theirs = branches(rule.conditions);
    if (mine === null || theirs === null) return true;
    return mine.some((left) =>
      theirs.some((right) => {
        const together =
          canOverlap({ type: "AND", subconditions: left }, { type: "AND", subconditions: right });
        if (!together) return false;
        const [leftTexts, rightTexts] = [requiredTexts(left), requiredTexts(right)];
        if (leftTexts.length === 0 || rightTexts.length === 0) return true;
        return leftTexts.some((a) => rightTexts.some((b) => textsRelated(a, b)));
      }),
    );
  });
}

const matches = (conditions: ConditionNode, tx: Transaction) =>
  isRuleApplicable(tx) && evalConditionTree(conditions, tx);

/**
 * Narrow every conflicting rule with one more condition, or give up: a split
 * is only offered when each narrowed rule still matches everything it matches
 * today — otherwise "fixing" the new rule would quietly untag the old one's
 * charges.
 */
function narrowAll(
  conflicts: RuleConflict[],
  transactions: Transaction[],
  complement: ConditionNode,
): { rule: TaggingRule; conditions: ConditionNode }[] | null {
  const narrowed: { rule: TaggingRule; conditions: ConditionNode }[] = [];
  for (const { rule } of conflicts) {
    const conditions: ConditionNode = { type: "AND", subconditions: [rule.conditions, complement] };
    const losesNothing = transactions.every(
      (tx) => !matches(rule.conditions, tx) || matches(conditions, tx),
    );
    if (!losesNothing) return null;
    narrowed.push({ rule, conditions });
  }
  return narrowed;
}

/**
 * Description texts the new rule can exclude to step out of every conflicting
 * rule's way: one text from each alternative of each rule, none of which the
 * transaction being tagged contains. `null` when some alternative has no
 * description text to exclude (a rule on amount alone, say).
 */
function exclusionsFor(conflicts: RuleConflict[], current: Transaction): string[] | null {
  const description = (current.description ?? current.desc ?? "").toLowerCase();
  const excluded = new Map<string, string>();
  for (const { rule } of conflicts) {
    const alternatives = branches(rule.conditions);
    if (alternatives === null) return null;
    for (const alternative of alternatives) {
      const text = alternative
        .filter(
          (node) =>
            node.field === "description" &&
            ["contains", "starts_with", "ends_with", "equals"].includes(String(node.operator)),
        )
        .map((node) => String(node.value ?? ""))
        .find((value) => value.trim() !== "" && !description.includes(value.toLowerCase()));
      if (text === undefined) return null;
      excluded.set(text.toLowerCase(), text);
    }
  }
  return [...excluded.values()];
}

/**
 * Ways to save the new rule despite its conflicts, each leaving the rules
 * provably apart: on the filters alone, not just on the transactions that
 * exist. Restricting only the new rule by amount or account would not do
 * that — the other rule would still cover the same pool — so those splits
 * narrow both sides, and are offered only when that costs the other rule
 * nothing it matches today.
 *
 * @param current - The transaction the rule is being saved from.
 * @param text - The description text the rule matches on.
 * @param conflicts - What {@link findConflicts} found for that text.
 * @param transactions - Every known transaction.
 * @returns The resolutions that hold, most conservative first: excluding the
 *   other rules' texts (they are left untouched), then an amount split, then
 *   an account split.
 */
export function suggestResolutions(
  current: Transaction,
  text: string,
  conflicts: RuleConflict[],
  transactions: Transaction[],
): ConflictResolution[] {
  const overlap = conflicts.flatMap((conflict) => conflict.overlap);
  if (overlap.length === 0) return [];
  const match = descriptionContains(text);
  const candidates: ConflictResolution[] = [];

  const excluded = exclusionsFor(conflicts, current);
  if (excluded !== null && excluded.length > 0 && excluded.length <= MAX_EXCLUSIONS) {
    candidates.push({
      kind: "exclude",
      excluded,
      mine: {
        type: "AND",
        subconditions: [match, ...excluded.map((value) => leaf("description", "not_contains", value))],
      },
      others: [],
    });
  }

  const amounts = overlap.map((tx) => tx.amount);
  const lowest = Math.min(...amounts);
  const highest = Math.max(...amounts);
  if (current.amount < lowest || current.amount > highest) {
    const below = current.amount < lowest;
    // Halfway between this charge and the nearest overlapping one, as a whole
    // number where one fits strictly between them.
    const nearest = below ? lowest : highest;
    const middle = (current.amount + nearest) / 2;
    const rounded = Math.round(middle);
    const threshold =
      rounded > Math.min(current.amount, nearest) && rounded < Math.max(current.amount, nearest)
        ? rounded
        : middle;
    const others = narrowAll(conflicts, transactions, leaf("amount", below ? "gte" : "lte", threshold));
    if (others !== null) {
      candidates.push({
        kind: "amount",
        side: below ? "below" : "above",
        threshold,
        mine: { type: "AND", subconditions: [match, leaf("amount", below ? "lt" : "gt", threshold)] },
        others,
      });
    }
  }

  const account = current.account_name ?? "";
  if (account) {
    const others = narrowAll(conflicts, transactions, leaf("account_name", "not_equals", account));
    if (others !== null) {
      candidates.push({
        kind: "account",
        account,
        mine: { type: "AND", subconditions: [match, leaf("account_name", "equals", account)] },
        others,
      });
    }
  }

  // Only what is provably apart is offered — judged on the filters, against
  // each conflicting rule as it would stand afterwards.
  return candidates.filter(
    (candidate) =>
      matches(candidate.mine, current) &&
      conflicts.every(({ rule }) => {
        const after = candidate.others.find((other) => other.rule.id === rule.id);
        return !canOverlap(candidate.mine, after ? after.conditions : rule.conditions);
      }),
  );
}

/**
 * Add one branch to a rule's conditions: into its `OR` root, or beside
 * whatever it was under a new `OR`, so the rule goes on matching everything
 * it matched before.
 */
export function addBranch(conditions: ConditionNode, branch: ConditionNode): ConditionNode {
  if (conditions.type === "OR") {
    return { ...conditions, subconditions: [branch, ...(conditions.subconditions ?? [])] };
  }
  return { type: "OR", subconditions: [branch, conditions] };
}

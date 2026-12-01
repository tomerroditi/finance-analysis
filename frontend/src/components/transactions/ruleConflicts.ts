import type { ConditionNode, TaggingRule } from "../../services/api";
import type { Transaction } from "../../types/transaction";
import { evalConditionTree, isRuleApplicable } from "../../utils/taggingRuleEval";

/** An existing rule a new condition overlaps, and the transactions both match. */
export interface RuleConflict {
  rule: TaggingRule;
  overlap: Transaction[];
}

/** A way to save the new rule without it overlapping the rules it conflicts with. */
export type ConflictResolution =
  | {
      kind: "amount";
      /** Which side of `threshold` the new rule keeps (signed amounts). */
      side: "below" | "above";
      threshold: number;
      /** The new rule's branch: the description match plus the restriction. */
      mine: ConditionNode;
      /** Conflicting rules narrowed to the other side, where that costs them nothing. */
      others: { rule: TaggingRule; conditions: ConditionNode }[];
    }
  | {
      kind: "account";
      account: string;
      mine: ConditionNode;
      others: { rule: TaggingRule; conditions: ConditionNode }[];
    };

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
 * different category/tag that match at least one transaction the condition
 * matches too. This is the backend's own test (`check_conflicts` — overlap is
 * judged on the transactions that exist, not on the conditions' logic), run
 * in the browser so the conflict can be shown before anything is saved.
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
    const overlap = matched.filter((tx) => evalConditionTree(rule.conditions, tx));
    if (overlap.length > 0) conflicts.push({ rule, overlap });
  }
  return conflicts;
}

/**
 * Narrow each conflicting rule to the far side of a split — but only where
 * that takes nothing away from it: a rule that today matches a transaction
 * the narrowed version would drop is left as it is. The new rule's own
 * restriction already keeps the two apart on the data that exists; narrowing
 * the other rule as well is what keeps them apart for charges still to come.
 */
function narrowOthers(
  conflicts: RuleConflict[],
  transactions: Transaction[],
  complement: ConditionNode,
): { rule: TaggingRule; conditions: ConditionNode }[] {
  const narrowed: { rule: TaggingRule; conditions: ConditionNode }[] = [];
  for (const { rule } of conflicts) {
    const conditions: ConditionNode = { type: "AND", subconditions: [rule.conditions, complement] };
    const losesNothing = transactions.every(
      (tx) =>
        !isRuleApplicable(tx) ||
        !evalConditionTree(rule.conditions, tx) ||
        evalConditionTree(conditions, tx),
    );
    if (losesNothing) narrowed.push({ rule, conditions });
  }
  return narrowed;
}

/**
 * Restrictions that would let the new rule be saved despite its conflicts:
 * one more condition on the new rule that the transaction being tagged meets
 * and none of the overlapping transactions do — an amount on the far side of
 * a threshold, or the transaction's own account.
 *
 * @param current - The transaction the rule is being saved from.
 * @param text - The description text the rule matches on.
 * @param conflicts - What {@link findConflicts} found for that text.
 * @param transactions - Every known transaction.
 * @returns Zero, one or two resolutions; empty when neither the amount nor
 *   the account tells the transaction apart from the overlap.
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
  const resolutions: ConflictResolution[] = [];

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
    resolutions.push({
      kind: "amount",
      side: below ? "below" : "above",
      threshold,
      mine: { type: "AND", subconditions: [match, leaf("amount", below ? "lt" : "gt", threshold)] },
      others: narrowOthers(conflicts, transactions, leaf("amount", below ? "gte" : "lte", threshold)),
    });
  }

  const account = current.account_name ?? "";
  if (account && overlap.every((tx) => (tx.account_name ?? "") !== account)) {
    const otherAccounts = [
      ...new Set(
        transactions
          .filter(
            (tx) =>
              isRuleApplicable(tx) &&
              conflicts.some(({ rule }) => evalConditionTree(rule.conditions, tx)),
          )
          .map((tx) => tx.account_name ?? "")
          .filter((name) => name && name !== account),
      ),
    ].sort();
    resolutions.push({
      kind: "account",
      account,
      mine: { type: "AND", subconditions: [match, leaf("account_name", "equals", account)] },
      others:
        otherAccounts.length > 0
          ? narrowOthers(conflicts, transactions, {
              type: "OR",
              subconditions: otherAccounts.map((name) => leaf("account_name", "equals", name)),
            })
          : [],
    });
  }

  return resolutions;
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

import type { Transaction } from "../types/transaction";
import { isPart, wholeRowKey } from "./rowAddress";

/** Whether a row is a split part that says what it was cut from. */
export function isSplitPart(tx: Transaction): boolean {
  return isPart(tx) && tx.parent_unique_id != null;
}

/** "Category / Tag", or the category alone, or null when the parent had neither. */
export function parentTagLabel(tx: Transaction): string | null {
  if (!tx.parent_category) return null;
  return tx.parent_tag ? `${tx.parent_category} / ${tx.parent_tag}` : tx.parent_category;
}

/**
 * Every part of the split a row belongs to — a part, itself included, or the
 * split parent — largest first. `unique_id` is per table, so a part is matched
 * on its source as well.
 */
export function splitSiblings(transactions: Transaction[], tx: Transaction): Transaction[] {
  const whole = wholeRowKey(tx);
  return transactions
    .filter((other) => isSplitPart(other) && wholeRowKey(other) === whole)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}

import type { Transaction } from "../types/transaction";

/**
 * Whether a row still waits for a category.
 *
 * The one meaning behind every "to categorize" count and filter, and the same
 * rows `GET /transactions/uncategorized-count` counts for the sidebar: a
 * category without a tag is an answer, and a split transaction is answered by
 * its parts rather than by the parent some lists show above them.
 */
export const isUncategorized = (tx: Pick<Transaction, "category" | "type">): boolean =>
  tx.type !== "split_parent" && (!tx.category || tx.category === "Uncategorized");

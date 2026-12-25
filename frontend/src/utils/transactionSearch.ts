import type { Transaction } from "../types/transaction";

/**
 * Whether a transaction matches a search box's text: any part of its
 * description, category, tag, provider, account or note, whatever the case.
 * A blank search matches everything.
 */
export function matchesSearch(tx: Transaction, search: string): boolean {
  const text = search.trim().toLowerCase();
  if (!text) return true;
  return [
    tx.description || tx.desc,
    tx.category,
    tx.tag,
    tx.provider,
    tx.account_name,
    tx.note,
  ].some((field) => (field ?? "").toLowerCase().includes(text));
}

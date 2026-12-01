import type { Transaction } from "../../types/transaction";

export interface TagSuggestion {
  category: string;
  tag: string;
  /** How many already-tagged transactions back this suggestion. */
  count: number;
}

const MAX_SUGGESTIONS = 4;

/**
 * A description reduced to what identifies the merchant: lower-cased, with
 * digits and punctuation dropped, so "AM:PM 0423 TLV" and "am:pm 0518 tlv"
 * read as the same place.
 *
 * @param description - The transaction's description as scraped.
 */
export function merchantKey(description: string | undefined): string {
  return (description ?? "")
    .toLowerCase()
    .replace(/[\d\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function describe(tx: Transaction): string {
  return tx.description ?? tx.desc ?? "";
}

function isTagged(tx: Transaction): boolean {
  return !!tx.category && tx.category !== "Uncategorized";
}

/**
 * Rank the category/tag pairs most likely to fit an untagged transaction,
 * from how the user tagged the same merchant before. Exact merchant matches
 * come first; when there are none, transactions sharing the merchant's first
 * word stand in ("SHUFERSAL DEAL" for "SHUFERSAL ONLINE").
 *
 * @param target - The transaction awaiting a category.
 * @param history - Every known transaction, tagged or not.
 * @returns Up to four suggestions, most-used first; empty when the merchant
 *   has never been tagged.
 */
export function suggestTags(target: Transaction, history: Transaction[]): TagSuggestion[] {
  const key = merchantKey(describe(target));
  if (!key) return [];
  const firstWord = key.split(" ")[0];

  const exact = new Map<string, TagSuggestion>();
  const loose = new Map<string, TagSuggestion>();
  const bump = (map: Map<string, TagSuggestion>, tx: Transaction) => {
    const id = `${tx.category}\u0000${tx.tag ?? ""}`;
    const entry = map.get(id);
    if (entry) entry.count += 1;
    else map.set(id, { category: tx.category!, tag: tx.tag ?? "", count: 1 });
  };

  for (const tx of history) {
    if (!isTagged(tx)) continue;
    // Income and expenses at one merchant (a refund, a salary reversal) are
    // tagged differently — only rows on the target's side of zero count.
    if (Math.sign(tx.amount) !== Math.sign(target.amount)) continue;
    const other = merchantKey(describe(tx));
    if (other === key) bump(exact, tx);
    else if (firstWord.length >= 3 && other.split(" ")[0] === firstWord) bump(loose, tx);
  }

  const ranked = (map: Map<string, TagSuggestion>) =>
    [...map.values()].sort((a, b) => b.count - a.count);
  const source = exact.size > 0 ? ranked(exact) : ranked(loose);
  return source.slice(0, MAX_SUGGESTIONS);
}

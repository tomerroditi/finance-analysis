import type { PendingRefund } from "../../../services/api";
import type { Transaction } from "../../../types/transaction";
import { linkRowKey, rowKey, wholeRowKey } from "../../../utils/rowAddress";

/** Amounts closer than this are the same amount. */
export const EPS = 0.005;

/** How long after a purchase a same-category credit is still read as its refund. */
const CATEGORY_MATCH_WINDOW_DAYS = 120;

/** Categories that are never a purchase being paid back. */
const NOT_A_PURCHASE = new Set(["Ignore", "Salary", "Other Income", "Investments", "Liabilities"]);

/** Incoming money that is almost never a refund: pay, own transfers, holdings. */
const RARELY_A_REFUND = new Set(["Ignore", "Salary", "Investments", "Liabilities"]);

/** Whether an incoming transaction is the kind a refund pick list can fold away. */
export const isRarelyARefund = (txn: Transaction) => RARELY_A_REFUND.has(txn.category ?? "");

/**
 * Why an incoming transaction looks like the money a refund is waiting for,
 * strongest first: it is exactly the amount still owed, it comes from the
 * merchant that was paid, it reads like a refund already linked to this
 * purchase (the next of several instalments), or it sits in the purchase's
 * own category soon after it.
 */
export type MatchReason = "amount" | "merchant" | "sender" | "category";

const REASON_WEIGHT: Record<MatchReason, number> = {
  amount: 8,
  merchant: 4,
  sender: 2,
  category: 1,
};

export interface RefundMatch {
  transaction: Transaction;
  /** The strongest reason, for the label beside the suggestion. */
  reason: MatchReason;
  /** What linking it would put against the refund: never more than is owed. */
  amount: number;
  /** What the transaction still has to give. */
  available: number;
  score: number;
}

export const isOpenRefund = (refund: PendingRefund) =>
  refund.status === "pending" || refund.status === "partial";

/** What a refund is still waiting for. */
export const remainingOf = (refund: PendingRefund) =>
  refund.remaining ?? Math.max(0, refund.expected_amount - (refund.total_refunded ?? 0));

/**
 * Whether a refund already took money from this row — or from the whole
 * transaction the row is a part of, before it was split.
 */
const isLinkedTo = (refund: PendingRefund, txn: Transaction) =>
  (refund.links ?? []).some((link) => {
    const taken = linkRowKey(link);
    return taken === rowKey(txn) || taken === wholeRowKey(txn);
  });

/** A transaction's identity across tables: `unique_id` alone repeats per table. */
export const sourceKey = (source: string | undefined, id: string | number | undefined) =>
  `${source ?? ""}_${id ?? ""}`;

export const transactionKey = (txn: Transaction) =>
  sourceKey(txn.source, txn.unique_id ?? txn.id);

/** How much of each incoming transaction, and of each split part, is already linked. */
export interface Allocations {
  byTransaction: Map<string, number>;
  bySplit: Map<number, number>;
}

/**
 * Add up what every refund link has taken from the transactions that fund
 * them.
 *
 * @param refunds - Every tracked refund, with its links.
 * @returns Linked totals per transaction and per split part.
 */
export function allocationsOf(refunds: PendingRefund[] | undefined): Allocations {
  const byTransaction = new Map<string, number>();
  const bySplit = new Map<number, number>();
  for (const refund of refunds ?? []) {
    for (const link of refund.links ?? []) {
      const key = sourceKey(link.refund_source, link.refund_transaction_id);
      byTransaction.set(key, (byTransaction.get(key) ?? 0) + link.amount);
      if (link.refund_split_id != null) {
        bySplit.set(link.refund_split_id, (bySplit.get(link.refund_split_id) ?? 0) + link.amount);
      }
    }
  }
  return { byTransaction, bySplit };
}

/**
 * What an incoming transaction can still give to a refund. A part of a split
 * transaction answers for itself: only the links pinned to that part count
 * against it.
 *
 * @param txn - The incoming transaction, or one part of a split one.
 * @param allocations - Linked totals from {@link allocationsOf}.
 * @returns The unlinked amount, never negative.
 */
export function availableOf(txn: Transaction, allocations: Allocations): number {
  const used =
    txn.split_id != null
      ? (allocations.bySplit.get(txn.split_id) ?? 0)
      : (allocations.byTransaction.get(transactionKey(txn)) ?? 0);
  return Math.max(0, txn.amount - used);
}

const normalize = (text: string | undefined | null) =>
  (text ?? "")
    .toLowerCase()
    .replace(/^split:\s*/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The first two words of a description, digits aside: who the money is from. */
const senderOf = (text: string | undefined | null) => {
  const words = normalize(text)
    .split(" ")
    .filter((word) => /\p{L}/u.test(word));
  return words.length >= 2 ? `${words[0]} ${words[1]}` : null;
};

const daysBetween = (from: string, to: string) =>
  (new Date(to.slice(0, 10)).getTime() - new Date(from.slice(0, 10)).getTime()) / 86_400_000;

/**
 * Whether an incoming transaction looks like the money a refund is waiting
 * for, and why.
 *
 * @param refund - An open refund.
 * @param txn - An incoming transaction.
 * @param available - What `txn` still has unlinked ({@link availableOf}).
 * @returns The match, or `null` when nothing ties the two together.
 */
export function matchRefund(
  refund: PendingRefund,
  txn: Transaction,
  available: number,
): RefundMatch | null {
  const remaining = remainingOf(refund);
  if (txn.amount <= 0 || available <= EPS || remaining <= EPS) return null;
  if (refund.date && txn.date && txn.date.slice(0, 10) < refund.date.slice(0, 10)) return null;
  if (isLinkedTo(refund, txn)) return null;

  const description = normalize(txn.description ?? txn.desc);
  const reasons: MatchReason[] = [];

  if (Math.abs(available - remaining) < EPS || Math.abs(txn.amount - remaining) < EPS) {
    reasons.push("amount");
  }

  const merchant = normalize(refund.description);
  if (
    merchant.length >= 3 &&
    description.length >= 3 &&
    (description.includes(merchant) || merchant.includes(description))
  ) {
    reasons.push("merchant");
  }

  const sender = senderOf(txn.description ?? txn.desc);
  if (sender && (refund.links ?? []).some((link) => senderOf(link.description) === sender)) {
    reasons.push("sender");
  }

  if (
    refund.category &&
    !NOT_A_PURCHASE.has(refund.category) &&
    txn.category === refund.category &&
    (txn.tag ?? null) === (refund.tag ?? null) &&
    (!refund.date || !txn.date || daysBetween(refund.date, txn.date) <= CATEGORY_MATCH_WINDOW_DAYS)
  ) {
    reasons.push("category");
  }

  if (reasons.length === 0) return null;
  return {
    transaction: txn,
    reason: reasons[0],
    amount: Math.round(Math.min(available, remaining) * 100) / 100,
    available,
    score: reasons.reduce((sum, reason) => sum + REASON_WEIGHT[reason], 0),
  };
}

/**
 * The incoming transactions that look like a refund's money, best first.
 *
 * @param refund - An open refund.
 * @param incoming - Candidate incoming transactions.
 * @param allocations - Linked totals from {@link allocationsOf}.
 * @returns Every match, strongest first and the most recent first among equals.
 */
export function matchesFor(
  refund: PendingRefund,
  incoming: Transaction[],
  allocations: Allocations,
): RefundMatch[] {
  return incoming
    .flatMap((txn) => matchRefund(refund, txn, availableOf(txn, allocations)) ?? [])
    .sort(
      (a, b) =>
        b.score - a.score || (b.transaction.date ?? "").localeCompare(a.transaction.date ?? ""),
    );
}

/**
 * The single best suggestion for each open refund. A transaction is offered
 * to one refund only — the one it fits best — so two refunds from the same
 * shop are not both told the same credit is theirs.
 *
 * @param refunds - Every tracked refund.
 * @param incoming - Candidate incoming transactions.
 * @param dismissed - Suggestions the user ruled out ({@link suggestionKey}).
 * @returns Refund id → its suggestion.
 */
export function suggestMatches(
  refunds: PendingRefund[],
  incoming: Transaction[],
  dismissed: ReadonlySet<string> = new Set(),
): Map<number, RefundMatch> {
  const allocations = allocationsOf(refunds);
  const pairs = refunds
    .filter(isOpenRefund)
    .flatMap((refund) =>
      matchesFor(refund, incoming, allocations)
        .filter((match) => !dismissed.has(suggestionKey(refund, match.transaction)))
        .map((match) => ({ refund, match })),
    )
    .sort((a, b) => b.match.score - a.match.score);

  const suggestions = new Map<number, RefundMatch>();
  const taken = new Set<string>();
  for (const { refund, match } of pairs) {
    const key = `${transactionKey(match.transaction)}_${match.transaction.split_id ?? ""}`;
    if (suggestions.has(refund.id) || taken.has(key)) continue;
    suggestions.set(refund.id, match);
    taken.add(key);
  }
  return suggestions;
}

/** Identifies one suggestion, so a dismissal survives reloads. */
export const suggestionKey = (refund: PendingRefund, txn: Transaction) =>
  `${refund.id}:${transactionKey(txn)}:${txn.split_id ?? ""}`;

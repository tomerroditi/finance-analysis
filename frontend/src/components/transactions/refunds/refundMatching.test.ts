import { describe, expect, it } from "vitest";
import type { PendingRefund, RefundLink } from "../../../services/api";
import type { Transaction } from "../../../types/transaction";
import {
  allocationsOf,
  availableOf,
  matchRefund,
  matchesFor,
  suggestMatches,
  suggestionKey,
} from "./refundMatching";

const refund = (over: Partial<PendingRefund> = {}): PendingRefund => ({
  id: 1,
  source_type: "transaction",
  source_id: 10,
  source_table: "credit_card_transactions",
  expected_amount: 200,
  status: "pending",
  total_refunded: 0,
  remaining: 200,
  links: [],
  date: "2026-11-01",
  description: "ZARA",
  category: "Shopping",
  tag: "Clothing",
  ...over,
});

const incoming = (over: Partial<Transaction> = {}): Transaction => ({
  unique_id: "50",
  source: "bank_transactions",
  amount: 75,
  date: "2026-11-10",
  description: "BANK TRANSFER 4471",
  category: "Other Income",
  ...over,
});

const link = (over: Partial<RefundLink> = {}): RefundLink => ({
  id: 1,
  pending_refund_id: 1,
  refund_transaction_id: 50,
  refund_source: "bank_transactions",
  amount: 120,
  ...over,
});

describe("availableOf", () => {
  it("takes what every refund has linked off a transaction", () => {
    const allocations = allocationsOf([
      refund({ id: 1, links: [link({ amount: 30 })] }),
      refund({ id: 2, links: [link({ id: 2, pending_refund_id: 2, amount: 20 })] }),
    ]);
    expect(availableOf(incoming({ amount: 75 }), allocations)).toBe(25);
  });

  it("measures a split part by the links pinned to that part alone", () => {
    const allocations = allocationsOf([
      refund({ links: [link({ amount: 80, refund_split_id: 7 })] }),
    ]);
    expect(availableOf(incoming({ amount: 80, split_id: 7 }), allocations)).toBe(0);
    expect(availableOf(incoming({ amount: 70, split_id: 8 }), allocations)).toBe(70);
  });

  it("never goes below zero", () => {
    const allocations = allocationsOf([refund({ links: [link({ amount: 500 })] })]);
    expect(availableOf(incoming({ amount: 75 }), allocations)).toBe(0);
  });
});

describe("matchRefund", () => {
  it("matches the exact amount still owed", () => {
    const match = matchRefund(refund(), incoming({ amount: 200 }), 200);
    expect(match).toMatchObject({ reason: "amount", amount: 200 });
  });

  it("matches a credit from the merchant that was paid, whatever its amount", () => {
    const match = matchRefund(refund(), incoming({ description: "Zara - credit", amount: 50 }), 50);
    expect(match).toMatchObject({ reason: "merchant", amount: 50 });
  });

  it("reads a split's merchant without the 'Split:' prefix", () => {
    const match = matchRefund(
      refund({ description: "Split: RAMI LEVY" }),
      incoming({ description: "RAMI LEVY" }),
      75,
    );
    expect(match?.reason).toBe("merchant");
  });

  it("matches the next instalment of a refund already linked", () => {
    const partial = refund({
      status: "partial",
      remaining: 80,
      total_refunded: 120,
      links: [link({ refund_transaction_id: 40, description: "RIDE REFUND - PARTIAL" })],
    });
    const match = matchRefund(
      partial,
      incoming({ description: "RIDE REFUND - REMAINING", amount: 150 }),
      150,
    );
    expect(match).toMatchObject({ reason: "sender", amount: 80 });
  });

  it("matches money in the purchase's own category soon after it", () => {
    const tagged = incoming({ category: "Shopping", tag: "Clothing" });
    expect(matchRefund(refund(), tagged, 75)?.reason).toBe("category");
    expect(matchRefund(refund(), { ...tagged, date: "2027-06-01" }, 75)).toBeNull();
    expect(matchRefund(refund(), { ...tagged, tag: "Shoes" }, 75)).toBeNull();
  });

  it("never offers money that arrived before the purchase", () => {
    expect(matchRefund(refund(), incoming({ amount: 200, date: "2026-10-31" }), 200)).toBeNull();
  });

  it("never offers money that is spoken for, an expense, or already linked here", () => {
    expect(matchRefund(refund(), incoming({ amount: 200 }), 0)).toBeNull();
    expect(matchRefund(refund(), incoming({ amount: -200 }), 200)).toBeNull();
    const linked = refund({ links: [link({ refund_transaction_id: 50, amount: 10 })] });
    expect(matchRefund(linked, incoming({ amount: 200 }), 190)).toBeNull();
  });

  it("knows a part of a split transaction by its own links and its parent's", () => {
    const part = incoming({
      unique_id: "split_7",
      split_id: 7,
      type: "split_child",
      parent_unique_id: 50,
      amount: 200,
    });
    const onPart = refund({ links: [link({ refund_split_id: 7, amount: 10 })] });
    const onSibling = refund({ links: [link({ refund_split_id: 8, amount: 10 })] });
    const onWhole = refund({ links: [link({ amount: 10 })] });
    // Another transaction that happens to carry the part's number.
    const onNamesake = refund({ links: [link({ refund_transaction_id: 7, amount: 10 })] });

    expect(matchRefund(onPart, part, 190)).toBeNull();
    expect(matchRefund(onWhole, part, 190)).toBeNull();
    expect(matchRefund(onSibling, part, 200)).not.toBeNull();
    expect(matchRefund(onNamesake, part, 200)).not.toBeNull();
  });

  it("offers nothing when nothing ties the two together", () => {
    expect(matchRefund(refund(), incoming(), 75)).toBeNull();
  });

  it("links no more than is owed and no more than the transaction has left", () => {
    expect(matchRefund(refund({ remaining: 80 }), incoming({ description: "ZARA", amount: 150 }), 150)?.amount).toBe(80);
    expect(matchRefund(refund(), incoming({ description: "ZARA", amount: 150 }), 40)?.amount).toBe(40);
  });
});

describe("matchesFor", () => {
  it("puts an exact amount ahead of a mere category match", () => {
    const allocations = allocationsOf([]);
    const sameCategory = incoming({ unique_id: "1", category: "Shopping", tag: "Clothing", date: "2026-11-20" });
    const sameAmount = incoming({ unique_id: "2", amount: 200, date: "2026-11-05" });
    const matches = matchesFor(refund(), [sameCategory, sameAmount], allocations);
    expect(matches.map((m) => m.transaction.unique_id)).toEqual(["2", "1"]);
  });
});

describe("suggestMatches", () => {
  it("skips refunds that are no longer open", () => {
    const settled = refund({ status: "resolved", remaining: 0, total_refunded: 200 });
    expect(suggestMatches([settled], [incoming({ amount: 200 })]).size).toBe(0);
  });

  it("offers one transaction to one refund only — the one it fits best", () => {
    const exact = refund({ id: 1, description: "SHEIN", remaining: 75, expected_amount: 75 });
    const sameShop = refund({ id: 2, description: "SHEIN" });
    const credit = incoming({ description: "SHEIN", amount: 75 });
    const suggestions = suggestMatches([sameShop, exact], [credit]);
    expect([...suggestions.keys()]).toEqual([1]);
  });

  it("falls back to the next best once a suggestion is dismissed", () => {
    const first = incoming({ unique_id: "1", amount: 200 });
    const second = incoming({ unique_id: "2", description: "ZARA REFUND" });
    const open = refund();
    expect(suggestMatches([open], [first, second]).get(1)?.transaction.unique_id).toBe("1");
    const dismissed = new Set([suggestionKey(open, first)]);
    expect(suggestMatches([open], [first, second], dismissed).get(1)?.transaction.unique_id).toBe("2");
  });
});

import { describe, it, expect } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  UNCHANGED_BY_ROW_WRITE,
  cancelPendingRefund,
  closePendingRefund,
  markPendingRefund,
  patchRefundLink,
  reopenPendingRefund,
  splitInTransactionLists,
  patchTransactionLists,
  patchTransactionNote,
  planMonthMove,
  removeFromTransactionLists,
  rowsOfService,
  unsplitInTransactionLists,
} from "./writePlans";
import type { Transaction } from "./types/transaction";
import { cleanNote, noteTarget } from "./utils/transactionNote";
import type { BudgetMonthOverride, PendingRefund } from "./services/api";
import type { MonthlyAnalysis } from "./components/budget/budgetOptimistic";

const ALL = ["transactions", "list", "all", false, false];
const WITH_PARENTS = ["transactions", "list", "all", true, false];

const row = (source: string, uniqueId: number | string, extra: Partial<Transaction> = {}) =>
  ({ source, unique_id: uniqueId, amount: -10, date: "2026-10-01", ...extra }) as Transaction;

function seeded() {
  const client = new QueryClient();
  client.setQueryData(ALL, [
    row("bank_transactions", 5, { category: "Food", tag: "Groceries" }),
    row("credit_card_transactions", 5, { category: "Food", tag: "Groceries" }),
    row("bank_transactions", "split_1", { split_id: 1, category: "Food", tag: "Out" }),
  ]);
  client.setQueryData(WITH_PARENTS, [row("bank_transactions", 5, { category: "Food" })]);
  return client;
}

describe("transaction list patches", () => {
  it("retags the named row in every cached list, and only that row", () => {
    const client = seeded();

    patchTransactionLists(client, [
      { source: "bank_transactions", unique_id: "5", category: "Fun", tag: "" },
    ]);

    const all = client.getQueryData<Transaction[]>(ALL)!;
    expect(all[0]).toMatchObject({ category: "Fun", tag: undefined });
    // Same id in another table is a different transaction.
    expect(all[1]).toMatchObject({ category: "Food", tag: "Groceries" });
    // A split part keeps its own tag.
    expect(all[2]).toMatchObject({ category: "Food", tag: "Out" });
    expect(client.getQueryData<Transaction[]>(WITH_PARENTS)![0].category).toBe("Fun");
  });

  it("keeps a field the write leaves out", () => {
    const client = seeded();
    patchTransactionLists(client, [{ source: "bank_transactions", unique_id: 5, tag: "Cinema" }]);
    expect(client.getQueryData<Transaction[]>(ALL)![0]).toMatchObject({
      category: "Food",
      tag: "Cinema",
    });
  });

  it("puts every list back for a failed write", () => {
    const client = seeded();
    const before = client.getQueryData(ALL);
    const restore = patchTransactionLists(client, [
      { source: "bank_transactions", unique_id: 5, category: "" },
    ]);
    restore();
    expect(client.getQueryData(ALL)).toEqual(before);
  });

  it("takes deleted rows off every list and can put them back", () => {
    const client = seeded();
    const restore = removeFromTransactionLists(client, [
      { source: "credit_card_transactions", unique_id: "5" },
    ]);
    expect(client.getQueryData<Transaction[]>(ALL)!.map((r) => r.source)).toEqual([
      "bank_transactions",
      "bank_transactions",
    ]);
    restore();
    expect(client.getQueryData<Transaction[]>(ALL)).toHaveLength(3);
  });
});

describe("service filters over the merged list", () => {
  const rows = [
    row("bank_transactions", 1),
    row("credit_card_transactions", 1),
    row("cash_transactions", 1),
    row("manual_investment_transactions", 1),
    row("credit_card_transactions", "split_3", { split_id: 3, type: "split_child" }),
  ];

  it("keeps the rows of the chosen service's table, split parts included", () => {
    expect(rowsOfService(rows, "credit_cards").map((r) => r.unique_id)).toEqual([1, "split_3"]);
    expect(rowsOfService(rows, "banks")).toHaveLength(1);
    expect(rowsOfService(rows, "cash")).toHaveLength(1);
    expect(rowsOfService(rows, "manual_investments")).toHaveLength(1);
  });

  it("returns the whole list for all", () => {
    expect(rowsOfService(rows, "all")).toBe(rows);
  });
});

describe("row-write plans", () => {
  it("refresh the month overrides and the onboarding status a row's existence reaches", () => {
    expect(UNCHANGED_BY_ROW_WRITE).not.toContainEqual(["budget", "month-overrides"]);
    expect(UNCHANGED_BY_ROW_WRITE).not.toContainEqual(["onboardingStatus"]);
    expect(UNCHANGED_BY_ROW_WRITE).toContainEqual(["categories"]);
  });
});

describe("split list patches", () => {
  it("puts the parts in the parent's place, or after it where parents are kept", () => {
    const client = seeded();

    splitInTransactionLists(client, { source: "bank_transactions", unique_id: 5 }, [
      { amount: -6, category: "Food", tag: "Groceries" },
      { amount: -4, category: "Home", tag: "" },
    ]);

    const all = client.getQueryData<Transaction[]>(ALL)!;
    expect(all.map((r) => [r.source, r.split_id ?? null, r.amount])).toEqual([
      ["bank_transactions", -1, -6],
      ["bank_transactions", -2, -4],
      ["credit_card_transactions", null, -10],
      ["bank_transactions", 1, -10],
    ]);
    expect(all[1]).toMatchObject({ type: "split_child", parent_unique_id: 5, tag: undefined });
    const kept = client.getQueryData<Transaction[]>(WITH_PARENTS)!;
    expect(kept.map((r) => r.type)).toEqual(["split_parent", "split_child", "split_child"]);
  });

  /** Lists holding bank transaction 9 (₪10, Food / Out) in two parts, 21 and 22. */
  const ofNine = (splitId: number, amount: number, category: string) =>
    row("bank_transactions", `split_${splitId}`, {
      split_id: splitId,
      type: "split_child",
      amount,
      category,
      parent_unique_id: 9,
      parent_category: "Food",
      parent_tag: "Out",
      parent_amount: -10,
    });
  function seededSplit() {
    const client = new QueryClient();
    const parts = [ofNine(21, -7, "Food"), ofNine(22, -3, "Home")];
    client.setQueryData(ALL, [row("bank_transactions", 5), ...parts]);
    client.setQueryData(WITH_PARENTS, [
      row("bank_transactions", 9, { type: "split_parent", category: "Food", tag: "Out" }),
      ...parts,
    ]);
    return client;
  }
  const shape = (client: QueryClient, key: unknown[]) =>
    client.getQueryData<Transaction[]>(key)!.map((r) => [r.type ?? null, r.amount]);

  it("replaces the old parts when a part's split is changed", () => {
    const client = seededSplit();

    const restore = splitInTransactionLists(client, ofNine(22, -3, "Home"), [
      { amount: -1, category: "Home", tag: "" },
      { amount: -9, category: "Food", tag: "Out" },
    ]);

    expect(shape(client, ALL)).toEqual([
      [null, -10],
      ["split_child", -1],
      ["split_child", -9],
    ]);
    expect(client.getQueryData<Transaction[]>(ALL)![1]).toMatchObject({
      parent_unique_id: 9,
      parent_category: "Food",
      parent_amount: -10,
    });
    expect(shape(client, WITH_PARENTS)).toEqual([
      ["split_parent", -10],
      ["split_child", -1],
      ["split_child", -9],
    ]);

    restore();
    expect(client.getQueryData(ALL)).toEqual(seededSplit().getQueryData(ALL));
  });

  it("puts the whole transaction back in the place of its parts", () => {
    const client = seededSplit();

    unsplitInTransactionLists(client, ofNine(21, -7, "Food"));

    expect(shape(client, ALL)).toEqual([
      [null, -10],
      ["normal", -10],
    ]);
    expect(client.getQueryData<Transaction[]>(ALL)![1]).toMatchObject({
      unique_id: "9",
      category: "Food",
      tag: "Out",
      split_id: null,
    });
    expect(shape(client, WITH_PARENTS)).toEqual([["normal", -10]]);
  });
});

describe("month moves", () => {
  const OVERRIDES = ["budget", "month-overrides", false];
  const whole = row("credit_card_transactions", 7, { date: "2026-10-05" });
  const part = row("credit_card_transactions", "split_12", {
    date: "2026-10-05",
    split_id: 12,
    type: "split_child",
    parent_unique_id: 7,
  });
  /** The whole purchase 7, moved to November. */
  const parentMove: BudgetMonthOverride = {
    id: 1,
    source_type: "transaction",
    source_id: 7,
    source_table: "credit_card_transactions",
    override_year: 2026,
    override_month: 11,
  };
  const move = (client: QueryClient, tx: Transaction, fromMonth: number, month: number) => {
    planMonthMove(client, OVERRIDES, { tx, fromYear: 2026, fromMonth, year: 2026, month });
    return client
      .getQueryData<BudgetMonthOverride[]>(OVERRIDES)!
      .map((o) => [o.source_type, Number(o.source_id), o.override_month]);
  };

  it("moves a part under its own name, leaving the whole transaction's move alone", () => {
    const client = new QueryClient();
    client.setQueryData(OVERRIDES, []);
    expect(move(client, part, 10, 11)).toEqual([["split", 12, 11]]);
    expect(move(client, whole, 10, 12)).toEqual([
      ["split", 12, 11],
      ["transaction", 7, 12],
    ]);
  });

  it("drops the entry of a transaction sent back to the month it happened in", () => {
    const client = new QueryClient();
    client.setQueryData(OVERRIDES, [parentMove]);
    expect(move(client, whole, 11, 10)).toEqual([]);
  });

  it("says so when one part goes home while the whole purchase stays moved", () => {
    const client = new QueryClient();
    client.setQueryData(OVERRIDES, [parentMove]);
    expect(move(client, part, 11, 10)).toEqual([
      ["transaction", 7, 11],
      ["split", 12, 10],
    ]);
  });
});

describe("refund patches", () => {
  const LIST = ["pending-refunds", false];
  const MONTH = ["budget", "analysis", 2026, 10, false, false];
  const purchase = row("credit_card_transactions", 7, {
    amount: -200,
    category: "Shopping",
    tag: "Online",
  });
  const open: PendingRefund = {
    id: 3,
    source_type: "transaction",
    source_id: 7,
    source_table: "credit_card_transactions",
    expected_amount: 200,
    status: "partial",
    total_refunded: 50,
    remaining: 150,
    links: [
      { id: 9, pending_refund_id: 3, refund_transaction_id: 41, refund_source: "bank_transactions", amount: 50 },
    ],
  };
  const analysis = (net: number | null, items: PendingRefund[], expected: number): MonthlyAnalysis => ({
    rules: [
      {
        rule: { id: 1, name: "Total Budget", amount: 1000, category: "Total Budget", tags: ["all_tags"] },
        current_amount: -(net ?? -200),
        data: [],
        allow_edit: true,
        allow_delete: false,
      },
      {
        rule: { id: 2, name: "Shopping", amount: 500, category: "Shopping", tags: ["all_tags"] },
        current_amount: -(net ?? -200),
        data: [{ ...purchase, net_amount: net, split_id: null }],
        allow_edit: true,
        allow_delete: true,
      },
    ],
    project_spending: { projects: [] },
    pending_refunds: { items, total_expected: expected },
  });
  const shopping = (client: QueryClient) =>
    client.getQueryData<MonthlyAnalysis>(MONTH)!.rules!.find((i) => i.rule.name === "Shopping")!;

  it("marks a purchase at once: its badge, the awaiting section, and its cost", () => {
    const client = new QueryClient();
    client.setQueryData(LIST, []);
    client.setQueryData(MONTH, analysis(null, [], 0));

    const restore = markPendingRefund(client, LIST, purchase, 200);

    const list = client.getQueryData<PendingRefund[]>(LIST)!;
    expect(list).toEqual([
      expect.objectContaining({ source_id: 7, source_table: "credit_card_transactions", status: "pending" }),
    ]);
    expect(list[0].id).toBeLessThan(0);
    expect(shopping(client).current_amount).toBe(0);
    expect(shopping(client).data[0].net_amount).toBe(0);
    const section = client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!;
    expect(section.total_expected).toBe(200);
    expect(section.items).toHaveLength(1);

    restore();
    expect(client.getQueryData(LIST)).toEqual([]);
    expect(shopping(client).current_amount).toBe(200);
  });

  it("marks a part under its own name, not the purchase it was cut from", () => {
    const client = new QueryClient();
    client.setQueryData(LIST, []);

    markPendingRefund(
      client,
      LIST,
      row("credit_card_transactions", "split_12", {
        amount: -80,
        split_id: 12,
        type: "split_child",
        parent_unique_id: 7,
      }),
      80,
    );

    expect(client.getQueryData(LIST)).toEqual([
      expect.objectContaining({ source_type: "split", source_id: 12, expected_amount: 80 }),
    ]);
  });

  it("cancels a refund at once: the badge goes and the purchase counts in full", () => {
    const client = new QueryClient();
    client.setQueryData(LIST, [open]);
    client.setQueryData(MONTH, analysis(0, [], 150));

    cancelPendingRefund(client, LIST, 3);

    expect(client.getQueryData(LIST)).toEqual([]);
    expect(shopping(client).current_amount).toBe(200);
    expect(shopping(client).data[0].net_amount).toBeNull();
    expect(client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!.total_expected).toBe(0);
  });

  it("closes a refund at once: only what came back is taken off the purchase", () => {
    const client = new QueryClient();
    client.setQueryData(LIST, [open]);
    client.setQueryData(MONTH, analysis(0, [], 150));

    closePendingRefund(client, LIST, open);

    expect(client.getQueryData<PendingRefund[]>(LIST)![0].status).toBe("closed");
    expect(shopping(client).current_amount).toBe(150);
    expect(client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!.total_expected).toBe(0);
  });

  it("reopens a closed refund at once: the purchase drops by all it expects back again", () => {
    const client = new QueryClient();
    const closed = { ...open, status: "closed" as const };
    client.setQueryData(LIST, [closed]);
    client.setQueryData(MONTH, analysis(-150, [], 0));

    const restore = reopenPendingRefund(client, LIST, 3);

    const [reopened] = client.getQueryData<PendingRefund[]>(LIST)!;
    expect(reopened.status).toBe(open.status);
    expect(shopping(client).current_amount).toBeCloseTo(200 - open.expected_amount);
    const section = client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!;
    expect(section.items).toEqual([expect.objectContaining({ id: 3 })]);

    restore();
    expect(client.getQueryData(LIST)).toEqual([closed]);
    expect(shopping(client).current_amount).toBe(150);
  });

  it("keeps a partly returned refund in the awaiting section, at what is still owed", () => {
    const client = new QueryClient();
    const waiting = { ...open, status: "pending" as const, links: [], total_refunded: 0, remaining: 200 };
    client.setQueryData(LIST, [waiting]);
    client.setQueryData(MONTH, analysis(0, [waiting], 200));

    patchRefundLink(client, LIST, {
      pendingId: 3,
      link: { refund_transaction_id: 42, refund_source: "bank_transactions", amount: 50 },
    });

    const section = client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!;
    expect(section.items).toEqual([
      expect.objectContaining({ id: 3, status: "partial", total_refunded: 50, remaining: 150 }),
    ]);
    expect(section.total_expected).toBe(150);
  });

  it("unlinks and links at once, recomputing totals and status as the backend does", () => {
    const client = new QueryClient();
    client.setQueryData(LIST, [open]);
    client.setQueryData(MONTH, analysis(0, [], 150));

    const restore = patchRefundLink(client, LIST, { unlink: 9 });
    expect(client.getQueryData<PendingRefund[]>(LIST)![0]).toMatchObject({
      status: "pending",
      total_refunded: 0,
      remaining: 200,
      links: [],
    });
    const section = client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!;
    expect(section.items!.map((r) => r.id)).toEqual([3]);
    expect(section.total_expected).toBe(200);
    restore();

    patchRefundLink(client, LIST, {
      pendingId: 3,
      link: { refund_transaction_id: 42, refund_source: "bank_transactions", amount: 150 },
    });
    expect(client.getQueryData<PendingRefund[]>(LIST)![0]).toMatchObject({
      status: "resolved",
      total_refunded: 200,
      remaining: 0,
    });
    expect(client.getQueryData<MonthlyAnalysis>(MONTH)!.pending_refunds!.total_expected).toBe(0);
  });
});

describe("transaction notes", () => {
  const bank = { source: "bank_transactions", unique_id: "5" };
  const listKey = ["transactions", "list", "all", false, false];
  const monthKey = ["budget", "analysis", 2026, 11, false];
  const projectKey = ["budget", "project-details", "Wedding", false, false];
  const refundsKey = ["pending-refunds", "all", false];
  const sourcesKey = ["pending-refunds", "sources", false];

  const seeded = () => {
    const client = new QueryClient();
    client.setQueryData(listKey, [
      { source: "bank_transactions", unique_id: "5", amount: -10, date: "2026-11-02" },
      // The same id in another table is another transaction.
      { source: "credit_card_transactions", unique_id: "5", amount: -20, date: "2026-11-02" },
      // A part of bank #9, and a part of bank #5.
      {
        source: "bank_transactions",
        unique_id: "split_1",
        split_id: 1,
        type: "split_child",
        parent_unique_id: 9,
        amount: -1,
        date: "2026-11-03",
      },
      {
        source: "bank_transactions",
        unique_id: "split_2",
        split_id: 2,
        type: "split_child",
        parent_unique_id: 5,
        amount: -4,
        date: "2026-11-02",
      },
    ]);
    client.setQueryData(monthKey, {
      rules: [
        {
          rule: { id: 1 },
          data: [{ source: "bank_transactions", unique_id: 5, amount: -10, date: "2026-11-02" }],
        },
        {
          rule: { id: 2 },
          data: [{ source: "bank_transactions", unique_id: 6, amount: -3, date: "2026-11-02" }],
        },
      ],
      uncategorized_count: 0,
    });
    client.setQueryData(projectKey, {
      tags: [{ transactions: [{ source: "bank_transactions", unique_id: 5, amount: -10 }] }],
    });
    client.setQueryData(refundsKey, [
      {
        id: 1,
        source_table: "bank_transactions",
        source_id: 5,
        notes: "the refund's own note",
        links: [
          { id: 7, refund_source: "bank_transactions", refund_transaction_id: 5, amount: 10 },
          { id: 8, refund_source: "cash_transactions", refund_transaction_id: 5, amount: 2 },
        ],
      },
    ]);
    client.setQueryData(sourcesKey, [
      { refund_source: "bank_transactions", refund_transaction_id: 5, note: null },
    ]);
    return client;
  };

  it("shows a note on every cached copy of the transaction, and only on it", () => {
    const client = seeded();
    patchTransactionNote(client, bank, "Dana's gift");

    const list = client.getQueryData<Transaction[]>(listKey)!;
    expect(list.map((row) => row.note)).toEqual(["Dana's gift", undefined, undefined, "Dana's gift"]);

    const month = client.getQueryData<MonthlyAnalysis>(monthKey)!;
    expect(month.rules!.map((item) => item.data?.[0].note)).toEqual(["Dana's gift", undefined]);

    const project = client.getQueryData<{ tags: { transactions: Transaction[] }[] }>(projectKey)!;
    expect(project.tags[0].transactions[0].note).toBe("Dana's gift");

    const [refund] = client.getQueryData<PendingRefund[]>(refundsKey)!;
    expect(refund.notes).toBe("the refund's own note");
    expect(refund.links!.map((link) => link.note)).toEqual(["Dana's gift", undefined]);
    expect(client.getQueryData<{ note: string | null }[]>(sourcesKey)![0].note).toBe("Dana's gift");
  });

  it("keeps the identity of everything it did not touch", () => {
    const client = seeded();
    const before = client.getQueryData<MonthlyAnalysis>(monthKey)!;
    patchTransactionNote(client, bank, "Dana's gift");
    const after = client.getQueryData<MonthlyAnalysis>(monthKey)!;

    expect(after).not.toBe(before);
    expect(after.rules![1]).toBe(before.rules![1]);

    const untouched = client.getQueryData(monthKey);
    patchTransactionNote(client, { source: "bank_transactions", unique_id: "404" }, "nobody");
    expect(client.getQueryData(monthKey)).toBe(untouched);
  });

  it("clears a note with an empty one, and puts everything back on restore", () => {
    const client = seeded();
    const original = structuredClone(client.getQueryData(listKey));
    const restoreWrite = patchTransactionNote(client, bank, "Dana's gift");
    const restoreClear = patchTransactionNote(client, bank, "");

    expect(client.getQueryData<Transaction[]>(listKey)![0].note).toBeNull();
    restoreClear();
    expect(client.getQueryData<Transaction[]>(listKey)![0].note).toBe("Dana's gift");
    restoreWrite();
    expect(client.getQueryData(listKey)).toEqual(original);
  });

  it("addresses a split part's note to the transaction it was cut from", () => {
    expect(noteTarget({ source: "bank_transactions", unique_id: "5", amount: 1, date: "" })).toEqual(bank);
    expect(
      noteTarget({
        source: "bank_transactions",
        unique_id: "split_2",
        split_id: 2,
        type: "split_child",
        parent_unique_id: 5,
        amount: 1,
        date: "",
      }),
    ).toEqual(bank);
    // A part that does not say what it came from cannot be written to.
    expect(
      noteTarget({ source: "bank_transactions", unique_id: "split_2", split_id: 2, amount: 1, date: "" }),
    ).toBeNull();
    expect(noteTarget({ unique_id: "5", amount: 1, date: "" })).toBeNull();
  });

  it("cleans a note the way the backend stores it", () => {
    expect(cleanNote("  gift\n for   Dana \t")).toBe("gift for Dana");
    expect(cleanNote("   ")).toBe("");
    expect(cleanNote(null)).toBe("");
  });
});

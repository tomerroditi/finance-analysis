import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { Transaction } from "./types/transaction";
import type { BudgetMonthOverride, PendingRefund, RefundLink } from "./services/api";
import { qkPrefix } from "./services/queryKeys";
import {
  UNCHANGED_BY_RETAG,
  patchBudgetForMonthMove,
  patchBudgetNets,
  splitRows,
  wholeOf,
  type AnalysisRow,
  type MonthlyAnalysis,
  type RetagEdit,
  type SplitPart,
} from "./components/budget/budgetOptimistic";
import type { RefreshPlan } from "./queryInvalidation";
import type { NoteTarget } from "./utils/transactionNote";
import {
  isPart,
  rowAddress,
  rowKey,
  sourceAddress,
  sourceRowKey,
  wholeRowKey,
  type RowIdentity,
} from "./utils/rowAddress";

/**
 * Reads a transaction-row write (create, edit, delete) cannot change: the
 * rules, categories and accounts themselves. {@link UNCHANGED_BY_RETAG} less
 * the two a row's existence does reach — the month overrides that point at
 * it, and whether the database holds any transactions at all.
 */
export const UNCHANGED_BY_ROW_WRITE: readonly QueryKey[] = UNCHANGED_BY_RETAG.filter(
  (key) => key[1] !== "month-overrides" && key[0] !== "onboardingStatus",
);

/**
 * The refresh after a write to a pending refund or a refund link (mark,
 * cancel, close, reopen, link, unlink): the refund list and the budget months it
 * nets into first; never the static reads, the holdings, or the retirement
 * plan, none of which read refund state.
 */
export const REFUND_WRITE_PLAN: RefreshPlan = {
  first: [qkPrefix.pendingRefunds, qkPrefix.budgetAnalysis],
  skip: [
    ...UNCHANGED_BY_RETAG,
    qkPrefix.investments,
    qkPrefix.liabilities,
    qkPrefix.cashBalances,
    qkPrefix.fire,
  ],
};

/**
 * The refresh after a link between a refund and its purchase is made or
 * repaired: as {@link REFUND_WRITE_PLAN}, except that a link may retag the
 * refund, which the retirement plan's spending figures do read.
 */
export const REFUND_LINK_PLAN: RefreshPlan = {
  first: REFUND_WRITE_PLAN.first,
  skip: [...UNCHANGED_BY_RETAG, qkPrefix.investments, qkPrefix.liabilities, qkPrefix.cashBalances],
};

/**
 * The refresh after a tagging rule is saved. Saving applies it at once,
 * retagging rows in months nothing here knows — so every tag-fed read
 * refreshes, the rule list first; only the reads a retag never changes are
 * left alone.
 */
export const RULE_SAVE_PLAN: RefreshPlan = {
  first: [qkPrefix.taggingRules],
  skip: UNCHANGED_BY_RETAG.filter((key) => key[0] !== qkPrefix.taggingRules[0]),
};

/** Restore every cached list to what it held before a patch. */
function snapshotLists(client: QueryClient): () => void {
  const before = client.getQueriesData<Transaction[]>({ queryKey: qkPrefix.transactionsList });
  return () => {
    for (const [key, data] of before) client.setQueryData(key, data);
  };
}

/**
 * Show a category/tag write on every cached transaction list, now.
 *
 * A split part carries its own tag: an edit naming the part changes it and
 * nothing else, and one naming its parent leaves it alone — exactly the rows
 * `patchBudgetForRetag` moves.
 *
 * @param client - The app's query client.
 * @param edits - The writes being sent.
 * @returns A function that puts every list back, for a failed write.
 */
export function patchTransactionLists(client: QueryClient, edits: readonly RetagEdit[]): () => void {
  const restore = snapshotLists(client);
  if (edits.length === 0) return restore;
  const byRow = new Map(edits.map((edit) => [rowKey(edit), edit]));
  client.setQueriesData<Transaction[]>({ queryKey: qkPrefix.transactionsList }, (old) => {
    if (!Array.isArray(old)) return old;
    let changed = false;
    const next = old.map((row) => {
      const edit = byRow.get(rowKey(row));
      if (!edit) return row;
      changed = true;
      const category = edit.category === undefined ? row.category : edit.category || undefined;
      const tag = edit.tag === undefined ? row.tag : edit.tag || undefined;
      return { ...row, category, tag };
    });
    return changed ? next : old;
  });
  return restore;
}

/** Whether a cached object is a transaction row (or one of its split parts) the note is on. */
function carriesNoteOf(value: Record<string, unknown>, target: NoteTarget): boolean {
  if (value.refund_source === target.source) {
    return String(value.refund_transaction_id ?? "") === target.unique_id;
  }
  if (value.source !== target.source) return false;
  const part = value.split_id != null || value.type === "split_child";
  const id = part ? value.parent_unique_id : (value.unique_id ?? value.id);
  return id != null && String(id) === target.unique_id;
}

/** `value` with the note set on every matching row inside it; itself when nothing matched. */
function withNote<T>(value: T, target: NoteTarget, note: string | null): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const patched = withNote(item, target, note);
      if (patched !== item) changed = true;
      return patched;
    });
    return changed ? (next as T) : value;
  }
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  for (const [key, child] of Object.entries(record)) {
    const patched = withNote(child, target, note);
    if (patched !== child) (next ??= { ...record })[key] = patched;
  }
  if (carriesNoteOf(record, target) && (record.note ?? null) !== note) {
    (next ??= { ...record }).note = note;
  }
  return (next ?? record) as T;
}

/** Every cache that lists transaction rows: the lists, the budget pools, the refund views. */
const NOTE_BEARING: readonly QueryKey[] = [
  qkPrefix.transactionsList,
  qkPrefix.budget,
  qkPrefix.pendingRefunds,
];

/**
 * Show a note on every cached copy of its transaction, now.
 *
 * The same transaction is listed in many shapes — a row in a transaction
 * list, in a budget pool, in a project's or a year's rows; each part of a
 * split; the money behind a refund link. Rather than know every shape, this
 * walks each cached payload and sets the note wherever the row appears.
 *
 * @param client - The app's query client.
 * @param target - The transaction the note is on ({@link noteTarget}).
 * @param note - The note being written; empty clears it.
 * @returns A function that puts every cache back, for a failed write.
 */
export function patchTransactionNote(
  client: QueryClient,
  target: NoteTarget,
  note: string,
): () => void {
  const before = NOTE_BEARING.flatMap((queryKey) => client.getQueriesData({ queryKey }));
  const value = note || null;
  for (const [key, data] of before) {
    const next = withNote(data, target, value);
    if (next !== data) client.setQueryData(key, next);
  }
  return () => {
    for (const [key, data] of before) client.setQueryData(key, data);
  };
}

/**
 * Take deleted rows off every cached transaction list, now.
 *
 * @param client - The app's query client.
 * @param rows - The rows being deleted.
 * @returns A function that puts every list back, for a failed write.
 */
export function removeFromTransactionLists(
  client: QueryClient,
  rows: readonly RowIdentity[],
): () => void {
  const restore = snapshotLists(client);
  const targets = new Set(rows.map(rowKey));
  client.setQueriesData<Transaction[]>({ queryKey: qkPrefix.transactionsList }, (old) => {
    if (!Array.isArray(old)) return old;
    const next = old.filter((row) => !targets.has(rowKey(row)));
    return next.length === old.length ? old : next;
  });
  return restore;
}

/**
 * Replace a transaction — listed whole, as its split parts, or both — in
 * every cached list.
 */
function replaceInTransactionLists(
  client: QueryClient,
  row: RowIdentity,
  replacement: (whole: Transaction, keepsParents: boolean) => Transaction[],
): () => void {
  const restore = snapshotLists(client);
  const whole = wholeRowKey(row);
  const isListed = (listed: Transaction) => wholeRowKey(listed) === whole;
  for (const [key, old] of client.getQueriesData<Transaction[]>({
    queryKey: qkPrefix.transactionsList,
  })) {
    if (!Array.isArray(old)) continue;
    const index = old.findIndex(isListed);
    if (index === -1) continue;
    client.setQueryData<Transaction[]>(key, [
      ...old.slice(0, index),
      ...replacement(wholeOf(old[index]), key[3] === true),
      ...old.slice(index + 1).filter((listed) => !isListed(listed)),
    ]);
  }
  return restore;
}

/**
 * Show a split on every cached transaction list, now: the parent gives way to
 * its parts, or — in a list that keeps split parents — is marked as one with
 * its parts after it. Splitting again replaces the parts already there.
 *
 * @param client - The app's query client.
 * @param row - The row being split, or any part of a split being changed.
 * @param parts - The parts being sent.
 * @returns A function that puts every list back, for a failed write.
 */
export const splitInTransactionLists = (
  client: QueryClient,
  row: RowIdentity,
  parts: readonly SplitPart[],
): (() => void) =>
  replaceInTransactionLists(client, row, (whole, keepsParents) => [
    ...(keepsParents ? [{ ...whole, type: "split_parent" }] : []),
    ...splitRows(whole, parts),
  ]);

/**
 * Show an undone split on every cached transaction list, now: the parts give
 * way to the transaction they were cut from.
 *
 * @param client - The app's query client.
 * @param row - The split transaction, or any of its parts.
 * @returns A function that puts every list back, for a failed write.
 */
export const unsplitInTransactionLists = (client: QueryClient, row: RowIdentity): (() => void) =>
  replaceInTransactionLists(client, row, (whole) => [{ ...whole, type: "normal" }]);

/** A row moved to another budget month: from where it is counted now, to where. */
export interface MonthMove {
  tx: Transaction;
  fromYear: number;
  fromMonth: number;
  year: number;
  month: number;
}

/**
 * Show a budget month override at once and plan the refresh after it.
 *
 * The row's badge moves, and so does the row itself: out of the month it was
 * counted in and into the rule that claims it in the other one, with its
 * cost, in every cached analysis of either month.
 *
 * An override only re-months a row for the budget, so the refresh is the
 * budget — the two months it moved between and the override list first —
 * plus the two analytics reads built on budget months.
 *
 * @param client - The app's query client.
 * @param overridesKey - The cached override list's key
 *   (`qk.budget.monthOverrides()`), patched so the row's badge moves now.
 * @param move - The move being sent.
 * @returns `restore` for a failed write, and the refresh plan.
 */
export function planMonthMove(
  client: QueryClient,
  overridesKey: QueryKey,
  { tx, fromYear, fromMonth, year, month }: MonthMove,
): { restore: () => void; refresh: RefreshPlan } {
  const before = client.getQueryData<BudgetMonthOverride[]>(overridesKey);
  const address = rowAddress(tx);
  if (before && address) {
    const date = new Date(tx.date);
    const ownMonth = date.getFullYear() === year && date.getMonth() + 1 === month;
    const others = before.filter((o) => sourceRowKey(o) !== rowKey(tx));
    // A part without a move of its own follows its parent's, so sending it
    // home needs an entry of its own to say so until the refetch.
    const followsParent =
      isPart(tx) && others.some((o) => sourceRowKey(o) === wholeRowKey(tx));
    client.setQueryData<BudgetMonthOverride[]>(
      overridesKey,
      ownMonth && !followsParent
        ? others
        : [
            ...others,
            {
              id: -1,
              ...sourceAddress(address),
              override_year: year,
              override_month: month,
            },
          ],
    );
  }
  const budget = patchBudgetForMonthMove(client, { tx, fromYear, fromMonth, year, month });
  return {
    restore: () => {
      client.setQueryData(overridesKey, before);
      budget.restore();
    },
    refresh: {
      first: [
        [...qkPrefix.budgetAnalysis, fromYear, fromMonth],
        [...qkPrefix.budgetAnalysis, year, month],
        [...qkPrefix.budget, "month-overrides"],
      ],
      only: [
        qkPrefix.budget,
        [...qkPrefix.analytics, "insights"],
        [...qkPrefix.analytics, "cash-flow-forecast"],
      ],
    },
  };
}

/**
 * The transaction table each filter on the Transactions page shows: the
 * `source` a row of that service carries in the merged list, split parts
 * included (they carry their parent's table).
 */
export const SERVICE_SOURCE: Readonly<Record<string, string>> = {
  credit_cards: "credit_card_transactions",
  banks: "bank_transactions",
  cash: "cash_transactions",
  manual_investments: "manual_investment_transactions",
};

/**
 * Narrow the merged transaction list to one service, the way
 * `GET /transactions/?service=` would answer.
 *
 * @param rows - The merged list (every service but insurance).
 * @param service - A Transactions-page filter, or `"all"`.
 * @returns The rows of that service; the input itself for `"all"`.
 */
export function rowsOfService<T extends { source?: string }>(rows: T[], service: string): T[] {
  const source = SERVICE_SOURCE[service];
  return source === undefined ? rows : rows.filter((row) => row.source === source);
}

/** Whether a refund still expects money: none of it back yet, or only part. */
const isOpenRefund = (refund: PendingRefund) =>
  refund.status === "pending" || refund.status === "partial";

/** What an open refund still expects: its expectation less what came back. */
const stillExpected = (refund: PendingRefund | undefined) =>
  refund && isOpenRefund(refund)
    ? Math.max(0, refund.expected_amount - (refund.total_refunded ?? 0))
    : 0;

/** A refund's totals and status after its links change, as the backend recomputes them. */
function withLinks(refund: PendingRefund, links: RefundLink[]): PendingRefund {
  const refunded = links.reduce((sum, link) => sum + link.amount, 0);
  const status: PendingRefund["status"] =
    refund.status === "closed"
      ? "closed"
      : refunded <= 0
        ? "pending"
        : refunded >= refund.expected_amount
          ? "resolved"
          : "partial";
  return {
    ...refund,
    links,
    status,
    total_refunded: refunded,
    remaining: Math.max(0, refund.expected_amount - refunded),
  };
}

let nextStandInId = 0;
/** A negative id no stored record can carry, until the refetch brings the real one. */
const standInId = () => --nextStandInId;

/**
 * Put a refund write on every cached copy of the refund list, now: the full
 * list behind every row's badge, and each monthly analysis' "awaiting
 * refunds" section (the open ones and what they still expect).
 */
function patchRefundCaches(
  client: QueryClient,
  listKey: QueryKey,
  before: PendingRefund | undefined,
  after: PendingRefund | null,
): () => void {
  const list = client.getQueryData<PendingRefund[]>(listKey);
  const months = client.getQueriesData<MonthlyAnalysis>({ queryKey: qkPrefix.budgetAnalysis });
  if (list) {
    const listed = before !== undefined && list.some((refund) => refund.id === before.id);
    client.setQueryData<PendingRefund[]>(
      listKey,
      listed
        ? list.flatMap((refund) => (refund.id !== before.id ? [refund] : after ? [after] : []))
        : after
          ? [...list, after]
          : list,
    );
  }
  const shift = stillExpected(after ?? undefined) - stillExpected(before);
  for (const [key, data] of months) {
    const section = data?.pending_refunds;
    if (!section) continue;
    const shown = after && isOpenRefund(after) ? after : undefined;
    const current = section.items ?? [];
    const items = current.some((refund) => refund.id === before?.id)
      ? current.flatMap((refund) => (refund.id !== before?.id ? [refund] : shown ? [shown] : []))
      : shown
        ? [...current, shown]
        : current;
    client.setQueryData<MonthlyAnalysis>(key, {
      ...data,
      pending_refunds: { ...section, items, total_expected: (section.total_expected ?? 0) + shift },
    });
  }
  return () => {
    client.setQueryData(listKey, list);
    for (const [key, data] of months) client.setQueryData(key, data);
  };
}

/** A refund by id from the cached list, or as the caller already holds it. */
const findRefund = (client: QueryClient, listKey: QueryKey, target: number | PendingRefund) => {
  const id = typeof target === "number" ? target : target.id;
  return (
    client.getQueryData<PendingRefund[]>(listKey)?.find((refund) => refund.id === id) ??
    (typeof target === "number" ? undefined : target)
  );
};

/**
 * Show a new pending refund at once: the row's badge, the budget's
 * awaiting-refunds section, and the purchase's cost, which drops by what is
 * now expected back.
 *
 * @param client - The app's query client.
 * @param listKey - The cached refund list's key (`qk.pendingRefunds.all()`).
 * @param tx - The purchase being marked, or the part of it that is.
 * @param expected - The amount expected back (positive).
 * @returns A function that puts every cache back, for a failed write.
 */
export function markPendingRefund(
  client: QueryClient,
  listKey: QueryKey,
  tx: Transaction,
  expected: number,
): () => void {
  const address = rowAddress(tx);
  if (!address) return () => {};
  const refund: PendingRefund = {
    id: standInId(),
    ...sourceAddress(address),
    expected_amount: expected,
    status: "pending",
    links: [],
    total_refunded: 0,
    remaining: expected,
    date: tx.date,
    description: tx.description ?? tx.desc,
    account_name: tx.account_name,
    provider: tx.provider,
    category: tx.category,
    tag: tx.tag,
  };
  const budget = patchBudgetNets(
    client,
    new Map([[rowKey(tx), (row: AnalysisRow) => Math.min(0, row.amount + expected)]]),
  );
  const restore = patchRefundCaches(client, listKey, undefined, refund);
  return () => {
    restore();
    budget.restore();
  };
}

/**
 * Show a cancelled pending refund at once: the badge goes, and the purchase
 * counts in full again.
 *
 * @param client - The app's query client.
 * @param listKey - The cached refund list's key (`qk.pendingRefunds.all()`).
 * @param target - The refund being cancelled, or its id when the list holds it.
 * @returns A function that puts every cache back, for a failed write.
 */
export function cancelPendingRefund(
  client: QueryClient,
  listKey: QueryKey,
  target: number | PendingRefund,
): () => void {
  const refund = findRefund(client, listKey, target);
  if (!refund) return () => {};
  const budget = patchBudgetNets(client, new Map([[sourceRowKey(refund), () => null]]));
  const restore = patchRefundCaches(client, listKey, refund, null);
  return () => {
    restore();
    budget.restore();
  };
}

/**
 * Show a closed pending refund at once: what never came back is an expense
 * for good, so the purchase counts net of the refunds actually linked only.
 *
 * @param client - The app's query client.
 * @param listKey - The cached refund list's key (`qk.pendingRefunds.all()`).
 * @param target - The refund being closed, or its id when the list holds it.
 * @returns A function that puts every cache back, for a failed write.
 */
export function closePendingRefund(
  client: QueryClient,
  listKey: QueryKey,
  target: number | PendingRefund,
): () => void {
  const refund = findRefund(client, listKey, target);
  if (!refund) return () => {};
  const refunded = refund.total_refunded ?? 0;
  const budget = patchBudgetNets(
    client,
    new Map([[sourceRowKey(refund), (row: AnalysisRow) => Math.min(0, row.amount + refunded)]]),
  );
  const restore = patchRefundCaches(client, listKey, refund, { ...refund, status: "closed" });
  return () => {
    restore();
    budget.restore();
  };
}

/**
 * Show a closed refund reopened at once: it waits again for what never came,
 * so the purchase counts net of everything it expects back.
 *
 * @param client - The app's query client.
 * @param listKey - The cached refund list's key (`qk.pendingRefunds.all()`).
 * @param target - The refund being reopened, or its id when the list holds it.
 * @returns A function that puts every cache back, for a failed write.
 */
export function reopenPendingRefund(
  client: QueryClient,
  listKey: QueryKey,
  target: number | PendingRefund,
): () => void {
  const refund = findRefund(client, listKey, target);
  if (!refund) return () => {};
  const reopened = withLinks({ ...refund, status: "pending" }, refund.links ?? []);
  const credit = Math.max(refund.expected_amount, reopened.total_refunded ?? 0);
  const budget = patchBudgetNets(
    client,
    new Map([[sourceRowKey(refund), (row: AnalysisRow) => Math.min(0, row.amount + credit)]]),
  );
  const restore = patchRefundCaches(client, listKey, refund, reopened);
  return () => {
    restore();
    budget.restore();
  };
}

/**
 * Show a refund link made or removed at once: the refund's totals and status
 * move with its links. The purchase's cost does not — an open refund already
 * counts what it expects back, linked or not — and the refund transaction's
 * own netting is left to the refetch.
 *
 * @param client - The app's query client.
 * @param listKey - The cached refund list's key (`qk.pendingRefunds.all()`).
 * @param change - The link to remove (by id), or the one to add to a refund.
 * @returns A function that puts every cache back, for a failed write.
 */
export function patchRefundLink(
  client: QueryClient,
  listKey: QueryKey,
  change:
    | { unlink: number }
    | {
        pendingId: number;
        link: Pick<RefundLink, "refund_transaction_id" | "refund_source" | "amount"> &
          Partial<RefundLink>;
      },
): () => void {
  const list = client.getQueryData<PendingRefund[]>(listKey);
  const refund =
    "unlink" in change
      ? list?.find((r) => r.links?.some((link) => link.id === change.unlink))
      : list?.find((r) => r.id === change.pendingId);
  if (!refund) return () => {};
  const links =
    "unlink" in change
      ? (refund.links ?? []).filter((link) => link.id !== change.unlink)
      : [
          ...(refund.links ?? []),
          { id: standInId(), pending_refund_id: refund.id, ...change.link } as RefundLink,
        ];
  return patchRefundCaches(client, listKey, refund, withLinks(refund, links));
}

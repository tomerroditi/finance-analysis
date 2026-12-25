/**
 * Which stored record a listed row is, and how a write names it.
 *
 * A split part is not a transaction: its own `unique_id` ("split_7") exists
 * only in the merged lists, so a write sent there is refused. A part is named
 * by its split id, and the transaction it was cut from by `parent_unique_id`.
 * Every write and every per-row lookup goes through here rather than reading
 * `unique_id` itself. (A note is the exception that always goes to the whole
 * transaction — `utils/transactionNote.ts`.)
 */

/** The fields that identify a row; a `Transaction` has them all. */
export interface RowIdentity {
  id?: number | string;
  unique_id?: string | number;
  source?: string;
  split_id?: number | null;
  type?: string | null;
  parent_unique_id?: number | null;
}

/** A row as a write names it. */
export interface RowAddress {
  /** The transaction table — a part carries its parent's. */
  source: string;
  /** The transaction's id in that table: the parent's, for a part. */
  unique_id: string | number;
  /** The part's id, or `null` for a whole transaction. */
  split_id: number | null;
}

/** How the pending-refund and month-override endpoints name a row. */
export interface SourceAddress {
  source_type: "transaction" | "split";
  source_id: string | number;
  source_table: string;
}

/** Whether a row is one part of a split transaction. */
export const isPart = (row: RowIdentity): boolean =>
  row.split_id != null || row.type === "split_child";

/** Whether a row is a split transaction, listed as one of its parts or as the parent. */
export const isOfSplit = (row: RowIdentity): boolean => isPart(row) || row.type === "split_parent";

/**
 * Whether a row is a hand-entered transaction (cash, manual investment), the
 * only kind whose details can be edited and that can be deleted. A part of a
 * split one is neither: it is changed through its split.
 */
export const isManualEntry = (row: RowIdentity): boolean =>
  !isPart(row) &&
  !!row.source &&
  (row.source.includes("cash") || row.source.includes("manual_investment"));

const tableOf = (row: RowIdentity) => row.source || "unknown";
const partKey = (table: string, splitId: string | number) => `${table}_split_${splitId}`;

/**
 * Where a write on this row goes.
 *
 * @returns The address, or `null` for a row no write can reach yet: a part
 *   that is still a stand-in for a split being saved (its id is negative), or
 *   one that does not say what it was cut from.
 */
export function rowAddress(row: RowIdentity): RowAddress | null {
  if (!isPart(row)) {
    return { source: tableOf(row), unique_id: row.unique_id || row.id || "", split_id: null };
  }
  if (row.split_id == null || row.split_id < 0 || row.parent_unique_id == null) return null;
  return { source: tableOf(row), unique_id: row.parent_unique_id, split_id: row.split_id };
}

/**
 * {@link rowAddress} for a request that is about to be sent.
 *
 * @throws When no write can reach the row yet, which fails the write the way
 *   a refusal from the server would: its patch is undone and a toast says so.
 */
export function writableAddress(row: RowIdentity): RowAddress {
  const address = rowAddress(row);
  if (!address) throw new Error("This row cannot be written to yet");
  return address;
}

/** A row's identity among all rows: `unique_id` alone repeats per table. */
export const rowKey = (row: RowIdentity): string =>
  row.split_id != null && row.split_id >= 0
    ? partKey(tableOf(row), row.split_id)
    : `${tableOf(row)}_${row.unique_id || row.id || ""}`;

/** The {@link rowKey} of the transaction behind a row: its parent's for a part, else its own. */
export const wholeRowKey = (row: RowIdentity): string =>
  isPart(row) ? `${tableOf(row)}_${row.parent_unique_id ?? ""}` : rowKey(row);

/**
 * The id in its table of the transaction behind a row, for the writes a whole
 * transaction takes (splitting it, undoing its split): its parent's for a
 * part, else its own. Never the provider's `id`, which names no stored row —
 * `null` when the row carries nothing better.
 */
export const wholeId = (row: RowIdentity): string | number | null =>
  (isPart(row) ? row.parent_unique_id : row.unique_id) || null;

/** The {@link SourceAddress} of an addressed row. */
export const sourceAddress = ({ source, unique_id, split_id }: RowAddress): SourceAddress =>
  split_id != null
    ? { source_type: "split", source_id: split_id, source_table: source }
    : { source_type: "transaction", source_id: unique_id, source_table: source };

/** The {@link rowKey} of the row a pending refund or a month override is on. */
export const sourceRowKey = ({ source_type, source_id, source_table }: SourceAddress): string =>
  source_type === "split" ? partKey(source_table, source_id) : `${source_table}_${source_id}`;

/**
 * The {@link rowKey} of the row a refund link took its money from: the part
 * it is pinned to, else the whole transaction.
 */
export const linkRowKey = (link: {
  refund_source: string;
  refund_transaction_id: string | number;
  refund_split_id?: number | null;
}): string =>
  link.refund_split_id != null
    ? partKey(link.refund_source, link.refund_split_id)
    : `${link.refund_source}_${link.refund_transaction_id}`;

/** One bulk tag request: the rows of one table, whole transactions and parts apart. */
export interface RowBatch {
  source: string;
  transaction_ids: (string | number)[];
  split_ids: number[];
}

/** Group rows into one bulk request per table; rows no write can reach are left out. */
export function bulkBatches(rows: readonly RowIdentity[]): RowBatch[] {
  const batches = new Map<string, RowBatch>();
  for (const row of rows) {
    const address = rowAddress(row);
    if (!address) continue;
    const batch = batches.get(address.source) ?? {
      source: address.source,
      transaction_ids: [],
      split_ids: [],
    };
    if (address.split_id != null) batch.split_ids.push(address.split_id);
    else batch.transaction_ids.push(address.unique_id);
    batches.set(address.source, batch);
  }
  return [...batches.values()];
}

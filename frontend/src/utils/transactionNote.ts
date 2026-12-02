import type { Transaction } from "../types/transaction";

/** Longest note a transaction can carry; the backend refuses a longer one. */
export const NOTE_MAX_LENGTH = 100;

/** A note as it is stored: one line, single spaces, no blank edges. */
export const cleanNote = (value: string | null | undefined): string =>
  (value ?? "").split(/\s+/).filter(Boolean).join(" ");

/** The transaction a note is written on: its table and its id there. */
export interface NoteTarget {
  source: string;
  unique_id: string;
}

/**
 * Where a row's note lives. A note belongs to the whole transaction, so a
 * split part answers with the transaction it was cut from — a part has no
 * note of its own, and its own `unique_id` ("split_7") is not one the backend
 * can write to.
 *
 * @returns The target, or null for a row that cannot be addressed (no source,
 *   or a split part that does not say what it was split from).
 */
export function noteTarget(tx: Transaction): NoteTarget | null {
  if (!tx.source) return null;
  const isPart = tx.split_id != null || tx.type === "split_child";
  const id = isPart ? tx.parent_unique_id : (tx.unique_id ?? tx.id);
  if (id == null || id === "") return null;
  return { source: tx.source, unique_id: String(id) };
}

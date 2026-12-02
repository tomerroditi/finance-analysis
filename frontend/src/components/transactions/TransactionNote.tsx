import { StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTransactionNote } from "../../hooks/useTransactionNote";
import type { Transaction } from "../../types/transaction";
import { NOTE_MAX_LENGTH, noteTarget } from "../../utils/transactionNote";
import { InlineNote } from "./InlineNote";

interface TransactionNoteProps {
  transaction: Transaction;
  variant?: "block" | "line" | "panel";
  /** Open with the field ready to type in. */
  startEditing?: boolean;
  /** Called when the field closes, saved or not. */
  onDone?: () => void;
}

/**
 * A transaction's note, shown in full and edited where it is read. Without a
 * note it is an "Add a note" button. A row that cannot be written to still
 * shows the note it carries.
 */
export function TransactionNote({
  transaction,
  variant = "block",
  startEditing,
  onDone,
}: TransactionNoteProps) {
  const { t } = useTranslation();
  const save = useTransactionNote();

  if (!noteTarget(transaction)) {
    return transaction.note ? <NoteLine note={transaction.note} wrap className="text-xs" /> : null;
  }
  return (
    <InlineNote
      variant={variant}
      value={transaction.note}
      onSave={(note) => save(transaction, note)}
      maxLength={NOTE_MAX_LENGTH}
      placeholder={t("transactions.note.placeholder")}
      addLabel={t("transactions.note.add")}
      ariaLabel={t("transactions.note.aria")}
      startEditing={startEditing}
      onDone={onDone}
    />
  );
}

interface NoteLineProps {
  note: string;
  /** Show the whole note on as many lines as it needs, instead of one. */
  wrap?: boolean;
  /** Text size and spacing; defaults to the size of a row's secondary line. */
  className?: string;
}

/**
 * A note as a row shows it at rest: the sticky-note mark and the text, on one
 * truncated line unless told otherwise. The full text is the tooltip.
 */
export function NoteLine({ note, wrap = false, className = "text-[11px]" }: NoteLineProps) {
  return (
    <span
      data-testid="tx-note"
      title={note}
      className={`flex min-w-0 items-start gap-1 leading-tight text-[var(--text-muted)] ${className}`}
    >
      <StickyNote size={11} className="mt-px shrink-0 text-amber-400" aria-hidden="true" />
      <span
        dir="auto"
        className={`min-w-0 ${wrap ? "break-words" : "truncate"}`}
      >
        {note}
      </span>
    </span>
  );
}

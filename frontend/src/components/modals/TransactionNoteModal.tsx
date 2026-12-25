import { useState } from "react";
import { StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Modal } from "../common/Modal";
import { useTransactionNote } from "../../hooks/useTransactionNote";
import type { Transaction } from "../../types/transaction";
import { formatDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { NOTE_MAX_LENGTH, cleanNote } from "../../utils/transactionNote";
import { NoteField } from "../transactions/NoteField";

interface TransactionNoteModalProps {
  transaction: Transaction;
  onClose: () => void;
}

/**
 * Write, change or remove one transaction's note. The note is on screen the
 * moment Save is pressed, so the dialog closes with it.
 */
export function TransactionNoteModal({ transaction, onClose }: TransactionNoteModalProps) {
  const { t } = useTranslation();
  const save = useTransactionNote();
  const stored = transaction.note ?? "";
  const [draft, setDraft] = useState(stored);

  const cleaned = cleanNote(draft);
  const tooLong = cleaned.length > NOTE_MAX_LENGTH;
  const isPart = transaction.type === "split_child";
  const description = transaction.description || transaction.desc || "";

  const commit = (note: string) => {
    if (note !== stored) save(transaction, note);
    onClose();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={stored ? t("transactions.note.edit") : t("transactions.note.add")}
      titleIcon={<StickyNote size={18} className="text-amber-400" />}
      maxWidth="md"
    >
      <form
        data-testid="tx-note-dialog"
        className="space-y-4 p-4 md:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tooLong) commit(cleaned);
        }}
      >
        <div className="flex items-start justify-between gap-3 rounded-xl bg-[var(--surface-light)]/30 px-3 py-2.5">
          <div className="min-w-0">
            <p dir="auto" className="break-words text-sm font-medium text-[var(--text-default)]">
              {description || t("transactions.noDescription")}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              <span dir="ltr">{formatDate(transaction.date)}</span>
              {!!transaction.account_name && (
                <>
                  {" · "}
                  <span dir="auto">{transaction.account_name}</span>
                </>
              )}
            </p>
          </div>
          <p
            dir="ltr"
            className={`shrink-0 text-sm font-semibold tabular-nums ${
              transaction.amount < 0 ? "text-rose-400" : "text-emerald-400"
            }`}
          >
            {formatCurrency(isPart ? (transaction.parent_amount ?? transaction.amount) : transaction.amount)}
          </p>
        </div>

        <NoteField value={draft} onChange={setDraft} autoFocus />

        {isPart && (
          <p className="text-xs text-[var(--text-muted)]">{t("transactions.note.splitHint")}</p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!!stored && (
            <button
              type="button"
              onClick={() => commit("")}
              className="rounded-xl px-3 py-2.5 text-sm font-medium text-rose-400 transition-colors hover:bg-rose-500/10"
            >
              {t("transactions.note.remove")}
            </button>
          )}
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-sm font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)]"
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={tooLong || cleaned === stored}
            className="rounded-xl bg-[var(--primary-solid)] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

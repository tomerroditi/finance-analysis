import { useId } from "react";
import { useTranslation } from "react-i18next";
import { NOTE_MAX_LENGTH, cleanNote } from "../../utils/transactionNote";

interface NoteFieldProps {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  /** Classes for the label, so the field matches the form it sits in. */
  labelClassName?: string;
  /** Classes for the input, so the field matches the form it sits in. */
  inputClassName?: string;
}

const LABEL =
  "block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 ms-1";
const INPUT =
  "w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-2.5 text-sm outline-none focus:border-[var(--primary)] transition-all";

/**
 * The note field of a transaction form: one line, capped at the note limit,
 * with a running count so the limit is never a surprise.
 */
export function NoteField({
  value,
  onChange,
  autoFocus = false,
  labelClassName = LABEL,
  inputClassName = INPUT,
}: NoteFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const length = cleanNote(value).length;
  // Only a note written before the limit existed can be over it.
  const tooLong = length > NOTE_MAX_LENGTH;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={labelClassName}>
          {t("transactions.note.label")}
        </label>
        <span
          data-testid="tx-note-count"
          dir="ltr"
          className={`me-1 text-[11px] tabular-nums ${
            tooLong ? "text-rose-400" : "text-[var(--text-muted)]"
          }`}
        >
          {length}/{NOTE_MAX_LENGTH}
        </span>
      </div>
      <input
        id={id}
        type="text"
        data-testid="tx-note-input"
        autoFocus={autoFocus}
        value={value}
        maxLength={tooLong ? undefined : NOTE_MAX_LENGTH}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("transactions.note.placeholder")}
        aria-invalid={tooLong || undefined}
        aria-describedby={`${id}-hint`}
        enterKeyHint="done"
        dir="auto"
        className={inputClassName}
      />
      <p id={`${id}-hint`} className={`ms-1 mt-1.5 text-xs ${tooLong ? "text-rose-400" : "text-[var(--text-muted)]"}`}>
        {tooLong
          ? t("transactions.note.tooLong", { max: NOTE_MAX_LENGTH })
          : t("transactions.note.hint")}
      </p>
    </div>
  );
}

import { useState } from "react";
import { Pencil, StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cleanNote } from "../../utils/transactionNote";

interface InlineNoteProps {
  value: string | null | undefined;
  onSave: (note: string) => void;
  /**
   * `block` reads as the card's own note; `line` sits inside a received line;
   * `panel` is a full-width line of a row's actions panel.
   */
  variant?: "block" | "line" | "panel";
  /** The longest note the field accepts; a count shows as it is approached. */
  maxLength?: number;
  /** Placeholder for the field, when the default refund wording does not fit. */
  placeholder?: string;
  /** Label of the empty state's button. */
  addLabel?: string;
  /** Accessible name of the field. */
  ariaLabel?: string;
  /** Open with the field ready to type in (an "add a note" control elsewhere). */
  startEditing?: boolean;
  /** Called when the field closes, saved or not. */
  onDone?: () => void;
}

/** How close to the limit the remaining count starts to show. */
const COUNT_FROM = 20;

/**
 * A note that is edited where it is read: click it (or "Add a note") to type,
 * Enter or leaving the field saves, Escape puts the old text back. Shown in
 * full — a reminder that is cut off after three words reminds nobody.
 */
export function InlineNote({
  value,
  onSave,
  variant = "block",
  maxLength,
  placeholder,
  addLabel,
  ariaLabel,
  startEditing = false,
  onDone,
}: InlineNoteProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState(startEditing ? (value ?? "") : "");

  if (editing) {
    const cleaned = cleanNote(draft);
    // Only a note written before the limit existed can be over it; it stays
    // readable, and is saved again once it has been shortened.
    const tooLong = maxLength !== undefined && cleaned.length > maxLength;
    const commit = (save: boolean) => {
      if (save && tooLong) return;
      setEditing(false);
      if (save && cleaned !== (value ?? "")) onSave(cleaned);
      onDone?.();
    };
    const left = maxLength === undefined ? null : maxLength - draft.length;
    return (
      <span className="flex w-full items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={draft}
          maxLength={tooLong ? undefined : maxLength}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => (tooLong ? commit(false) : commit(true))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(true);
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              commit(false);
            }
          }}
          placeholder={placeholder ?? t("transactions.refunds.notePlaceholder")}
          aria-label={ariaLabel ?? t("transactions.refunds.noteAria")}
          aria-invalid={tooLong || undefined}
          enterKeyHint="done"
          dir="auto"
          className="min-w-0 flex-1 rounded-lg border border-amber-500/50 bg-[var(--background)] px-2.5 py-1.5 text-sm text-[var(--text-default)] focus:border-amber-400 focus:outline-none"
        />
        {left !== null && left <= COUNT_FROM && (
          <span
            data-testid="inline-note-count"
            dir="ltr"
            className={`shrink-0 text-[11px] tabular-nums ${
              left < 0 ? "text-rose-400" : "text-[var(--text-muted)]"
            }`}
          >
            {left}
          </span>
        )}
      </span>
    );
  }

  const open = () => {
    setDraft(value ?? "");
    setEditing(true);
  };

  if (!value) {
    return (
      <button
        type="button"
        data-testid="inline-note"
        onClick={(e) => {
          e.stopPropagation();
          open();
        }}
        className={`inline-flex items-center gap-1.5 rounded-md text-[var(--text-muted)] transition-colors hover:text-[var(--text-default)] ${
          variant === "block" ? "py-1 text-xs" : "text-xs"
        }`}
      >
        <StickyNote size={12} className="shrink-0" />
        {addLabel ?? t("transactions.refunds.addNote")}
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="inline-note"
      onClick={(e) => {
        e.stopPropagation();
        open();
      }}
      title={t("transactions.refunds.editNote")}
      className={`group/note flex w-full items-start gap-2 text-start transition-colors ${
        {
          block:
            "rounded-lg bg-[var(--surface-light)]/30 px-2.5 py-2 text-sm hover:bg-[var(--surface-light)]/50",
          line: "rounded-lg text-xs hover:text-[var(--text-default)]",
          panel: "rounded-md px-1.5 py-1.5 text-sm hover:bg-[var(--surface-light)]",
        }[variant]
      }`}
    >
      <StickyNote
        size={variant === "line" ? 12 : 14}
        className="mt-0.5 shrink-0 text-amber-400"
      />
      <span
        className={`min-w-0 flex-1 break-words rtl:text-right ${
          variant === "line" ? "text-[var(--text-muted)]" : "text-[var(--text-default)]"
        }`}
        dir="auto"
      >
        {value}
      </span>
      <Pencil
        size={12}
        className="mt-0.5 shrink-0 text-[var(--text-muted)] opacity-60 transition-opacity md:opacity-0 md:group-hover/note:opacity-100 md:group-focus-visible/note:opacity-100"
      />
    </button>
  );
}

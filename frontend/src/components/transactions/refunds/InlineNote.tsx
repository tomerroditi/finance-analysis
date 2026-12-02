import { useState } from "react";
import { Pencil, StickyNote } from "lucide-react";
import { useTranslation } from "react-i18next";

interface InlineNoteProps {
  value: string | null | undefined;
  onSave: (note: string) => void;
  /** `block` reads as the card's own note; `line` sits inside a received line. */
  variant?: "block" | "line";
}

/**
 * A note that is edited where it is read: click it (or "Add a note") to type,
 * Enter or leaving the field saves, Escape puts the old text back. Shown in
 * full — a reminder that is cut off after three words reminds nobody.
 */
export function InlineNote({ value, onSave, variant = "block" }: InlineNoteProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  if (editing) {
    const commit = (save: boolean) => {
      setEditing(false);
      const cleaned = draft.trim();
      if (save && cleaned !== (value ?? "")) onSave(cleaned);
    };
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(true);
          if (e.key === "Escape") commit(false);
        }}
        placeholder={t("transactions.refunds.notePlaceholder")}
        aria-label={t("transactions.refunds.noteAria")}
        dir="auto"
        className="w-full rounded-lg border border-amber-500/50 bg-[var(--background)] px-2.5 py-1.5 text-sm text-[var(--text-default)] focus:border-amber-400 focus:outline-none"
      />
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
        onClick={open}
        className={`inline-flex items-center gap-1.5 rounded-md text-[var(--text-muted)] transition-colors hover:text-[var(--text-default)] ${
          variant === "block" ? "py-1 text-xs" : "text-xs"
        }`}
      >
        <StickyNote size={12} className="shrink-0" />
        {t("transactions.refunds.addNote")}
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="inline-note"
      onClick={open}
      title={t("transactions.refunds.editNote")}
      className={`group/note flex w-full items-start gap-2 rounded-lg text-start transition-colors ${
        variant === "block"
          ? "bg-[var(--surface-light)]/30 px-2.5 py-2 text-sm hover:bg-[var(--surface-light)]/50"
          : "text-xs hover:text-[var(--text-default)]"
      }`}
    >
      <StickyNote
        size={variant === "block" ? 14 : 12}
        className="mt-0.5 shrink-0 text-amber-400"
      />
      <span
        className={`min-w-0 flex-1 break-words rtl:text-right ${
          variant === "block" ? "text-[var(--text-default)]" : "text-[var(--text-muted)]"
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

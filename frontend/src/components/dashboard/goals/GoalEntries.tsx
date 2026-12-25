import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Undo2, X } from "lucide-react";
import type { SavingsGoal, SavingsGoalEntry } from "../../../services/api";
import { formatDate } from "../../../utils/dateFormatting";
import { formatChange, formatCurrency } from "../../../utils/numberFormatting";
import { PendingButton } from "../../common/PendingButton";

/** How many entries a goal lists before "show all". */
const ENTRIES_SHOWN = 5;

/** The inline amount form behind "Add money" / "Take out". */
export function EntryForm({
  mode,
  goal,
  busy,
  saving,
  onCancel,
  onSubmit,
}: {
  mode: "add" | "take";
  goal: SavingsGoal;
  busy: boolean;
  /** This form's own write is in flight. */
  saving: boolean;
  onCancel: () => void;
  /** Signed: taking out submits a negative amount. */
  onSubmit: (amount: number, note: string | null) => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const value = Number(amount);
  // Half an agora of slack, so taking out everything the card shows works.
  const tooMuch = mode === "take" && value > goal.available + 0.005;
  const valid = value > 0 && !tooMuch;

  return (
    <form
      className="mt-2 space-y-1.5"
      data-testid="goal-entry-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        onSubmit(mode === "take" ? -value : value, note.trim() || null);
      }}
    >
      <div className="flex items-center gap-2">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-label={t(
            mode === "add" ? "dashboard.goals.addAmountLabel" : "dashboard.goals.takeAmountLabel",
            { name: goal.name },
          )}
          placeholder={t("dashboard.goals.amountPlaceholder")}
          className="w-28 shrink-0 rounded-lg bg-[var(--surface-light)] px-3 py-1.5 text-sm"
          dir="ltr"
        />
        <input
          type="text"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          aria-label={t("dashboard.goals.noteLabel")}
          placeholder={t("dashboard.goals.notePlaceholder")}
          className="min-w-0 flex-1 rounded-lg bg-[var(--surface-light)] px-3 py-1.5 text-sm"
          dir="auto"
        />
        <PendingButton
          pending={saving}
          type="submit"
          disabled={!valid || busy}
          aria-label={t("common.save")}
          className="p-2 rounded-lg text-emerald-400 hover:bg-[var(--surface-light)] disabled:opacity-50"
          icon={<Check size={16} />}
          spinnerSize={16}
        />
        <button
          type="button"
          onClick={onCancel}
          aria-label={t("common.cancel")}
          className="p-2 rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-light)]"
        >
          <X size={16} />
        </button>
      </div>
      {mode === "take" && (
        <p className={`text-xs ${tooMuch ? "text-amber-400" : "text-[var(--text-muted)]"}`}>
          {t("dashboard.goals.takeAvailable", { amount: formatCurrency(goal.available) })}
        </p>
      )}
    </form>
  );
}

/** A goal's entries, newest first, each with an undo. */
export function EntryList({
  entries,
  canUndo,
  isUndoing,
  onUndo,
}: {
  entries: SavingsGoalEntry[];
  /** A closed goal's entries are history: reopen it to change them. */
  canUndo: boolean;
  isUndoing: (entryId: number) => boolean;
  onUndo: (entryId: number) => void;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? entries : entries.slice(0, ENTRIES_SHOWN);

  /** What the entry was, in words: its note, or where it came from. */
  const describe = (entry: SavingsGoalEntry): string => {
    if (entry.note) return entry.note;
    switch (entry.source) {
      case "cover":
        return t("dashboard.goals.entrySource.cover");
      case "migrated":
        return t("dashboard.goals.entrySource.migrated");
      case "close":
        return t("dashboard.goals.entrySource.close");
      default:
        return t(
          entry.amount >= 0
            ? "dashboard.goals.entrySource.added"
            : "dashboard.goals.entrySource.takenOut",
        );
    }
  };

  return (
    <div className="mt-3" data-testid="goal-entries">
      <ul className="space-y-0.5">
        {shown.map((entry) => (
          <li
            key={entry.id}
            className="flex items-center gap-2 text-xs"
            data-testid="goal-entry"
          >
            <span className="text-[var(--text-muted)] tabular-nums shrink-0" dir="ltr">
              {formatDate(entry.date)}
            </span>
            <span className="min-w-0 flex-1 truncate" dir="auto" title={describe(entry)}>
              {describe(entry)}
            </span>
            <span
              className={`font-semibold tabular-nums shrink-0 ${entry.amount < 0 ? "text-amber-400" : "text-emerald-400"}`}
            >
              {formatChange(entry.amount, { compact: false })}
            </span>
            {canUndo && entry.source !== "close" ? (
              <PendingButton
                pending={isUndoing(entry.id)}
                onClick={() => onUndo(entry.id)}
                aria-label={t("dashboard.goals.undoEntry")}
                title={t("dashboard.goals.undoEntry")}
                className="p-2 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--surface-light)] disabled:opacity-40 transition-colors shrink-0"
                icon={<Undo2 size={14} />}
              />
            ) : (
              <span className="h-[30px] w-[30px] shrink-0" />
            )}
          </li>
        ))}
      </ul>
      {entries.length > ENTRIES_SHOWN && (
        <button
          type="button"
          onClick={() => setShowAll((all) => !all)}
          className="py-1.5 text-xs text-[var(--primary-text)] hover:opacity-80"
        >
          {showAll
            ? t("dashboard.goals.showFewerEntries")
            : t("dashboard.goals.showAllEntries", { count: entries.length })}
        </button>
      )}
    </div>
  );
}

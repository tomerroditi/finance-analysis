import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronUp,
  HandCoins,
  Lock,
  LockOpen,
  Minus,
  Pencil,
  Plus,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { SavingsGoal } from "../../../services/api";
import { formatMonthYearShort } from "../../../utils/dateFormatting";
import {
  formatAmount,
  formatCurrency,
  formatShortAmount,
  formatShortCurrency,
} from "../../../utils/numberFormatting";
import { PendingButton, SavingSpinner } from "../../common/PendingButton";
import { ROW_MENU_ITEM, RowActionsMenu } from "../../transactions/RowActionsMenu";
import { EntryForm, EntryList } from "./GoalEntries";
import { showsShekels, type GoalWrite } from "./goalState";

const MONEY_BUTTON =
  "flex flex-1 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--surface-light)] px-3 py-2.5 text-xs md:text-sm font-semibold hover:bg-[var(--primary)]/20 disabled:opacity-40 disabled:hover:bg-[var(--surface-light)] transition-colors";

interface GoalRowProps {
  goal: SavingsGoal;
  /** The row is showing its actions and its history. */
  open: boolean;
  onToggle: () => void;
  /** The write on this goal that is in flight, if any. */
  writing: GoalWrite | null;
  isUndoing: (entryId: number) => boolean;
  /** Absent when the goal is already at that end of the list. */
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onEdit: () => void;
  /** Signed amount; `done` runs once the entry is saved. */
  onEntry: (amount: number, note: string | null, done: () => void) => void;
  onUndo: (entryId: number) => void;
  onFund: () => void;
  onToggleClosed: () => void;
  onDelete: () => void;
}

/**
 * One goal: what it holds against its target, and this month's "Fund" button.
 *
 * Everything else waits behind a tap on the row — adding and taking out money,
 * the goal's entries, and a menu with the occasional actions.
 */
export function GoalRow({
  goal,
  open,
  onToggle,
  writing,
  isUndoing,
  onMoveUp,
  onMoveDown,
  onEdit,
  onEntry,
  onUndo,
  onFund,
  onToggleClosed,
  onDelete,
}: GoalRowProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<"add" | "take" | null>(null);
  const closed = !!goal.is_closed;
  // Once a goal pays for something, the headline is what it gathered rather
  // than what is left of it, and the bar marks the part already spent.
  const hasSpent = showsShekels(goal.spent);
  const owes = showsShekels(goal.owed);
  // Nothing is asked of such a goal any more: one word at the end of its
  // figures says so, where a goal in progress has its "Fund" button.
  const settled = closed || (!!goal.is_achieved && !owes);
  const hasLeftToSpend = hasSpent && !closed && !owes;
  // A closed row is a summary; opening it gives the figures to the shekel.
  const toAmount = open ? formatAmount : formatShortAmount;
  const toCurrency = open ? formatCurrency : formatShortCurrency;

  return (
    <div className="group border-t border-[var(--surface-light)] py-4 first:border-t-0">
      {/* The name's button is stretched over the whole summary, so a tap
          anywhere on it opens the row; the controls sit above it. It opts out
          of the global pressed-state scale: a transform would make the button
          its overlay's containing block, shrinking it from under the finger. */}
      <div className="relative">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-start after:absolute after:inset-0 active:transform-none!"
          >
            {closed && <Lock size={14} className="shrink-0 text-[var(--text-muted)]" />}
            {!closed && !!goal.is_achieved && (
              <Check size={15} className="shrink-0 text-emerald-400" />
            )}
            <span className="truncate text-sm md:text-base font-semibold" dir="auto" title={goal.name}>
              {goal.name}
            </span>
          </button>
          {open && (
            <div className="relative z-10 -my-2.5 shrink-0">
              {writing === "close" || writing === "delete" ? (
                <span className="flex p-2.5 text-[var(--text-muted)]" aria-busy="true">
                  <SavingSpinner size={18} />
                </span>
              ) : (
                <GoalMenu
                  closed={closed}
                  onEdit={onEdit}
                  onMoveUp={onMoveUp}
                  onMoveDown={onMoveDown}
                  onToggleClosed={onToggleClosed}
                  onDelete={onDelete}
                />
              )}
            </div>
          )}
          <ChevronDown
            size={16}
            aria-hidden
            className={`shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text)] transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>

        <GoalBar goal={goal} hasSpent={hasSpent} />

        <div className="mt-2.5 flex items-center justify-between gap-3" data-testid="goal-figures">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <p dir="ltr" className="text-xs md:text-sm rtl:text-end" data-testid="goal-balance">
                <span className="font-bold">
                  {toAmount(hasSpent ? goal.saved : goal.available)}
                </span>
                <span className="text-[var(--text-muted)]">
                  {" / "}
                  {toCurrency(goal.target_amount)}
                </span>
              </p>
              {settled && (
                <span
                  className={`shrink-0 text-xs md:text-sm ${closed ? "text-[var(--text-muted)]" : "text-emerald-400"}`}
                >
                  {closed ? t("dashboard.goals.closed") : t("dashboard.goals.achieved")}
                </span>
              )}
            </div>
            {(!settled || hasLeftToSpend) && (
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--text-muted)]">
                {!settled && <GoalStatus goal={goal} toCurrency={toCurrency} />}
                {hasLeftToSpend && (
                  <span data-testid="goal-left-to-spend">
                    {t("dashboard.goals.leftToSpend", { amount: toCurrency(goal.available) })}
                  </span>
                )}
              </p>
            )}
          </div>
          {!closed && showsShekels(goal.suggested_this_month) && (
            <PendingButton
              pending={writing === "fund"}
              onClick={onFund}
              disabled={writing !== null}
              title={t("dashboard.goals.fundHint")}
              className="relative z-10 flex shrink-0 items-center rounded-[10px] bg-emerald-500/15 px-3.5 py-2 text-xs md:text-sm font-semibold text-emerald-400 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
              icon={<HandCoins size={14} />}
            >
              {t("dashboard.goals.fund", { amount: formatCurrency(goal.suggested_this_month) })}
            </PendingButton>
          )}
        </div>
      </div>

      {open && (
        <div className="mt-3.5" data-testid="goal-details">
          {!closed && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setForm(form === "add" ? null : "add")}
                aria-pressed={form === "add"}
                className={MONEY_BUTTON}
              >
                <Plus size={14} />
                {t("dashboard.goals.addMoney")}
              </button>
              <button
                type="button"
                onClick={() => setForm(form === "take" ? null : "take")}
                aria-pressed={form === "take"}
                disabled={!showsShekels(goal.available)}
                className={MONEY_BUTTON}
              >
                <Minus size={14} />
                {t("dashboard.goals.takeOut")}
              </button>
            </div>
          )}

          {form && !closed && (
            <EntryForm
              key={form}
              mode={form}
              goal={goal}
              busy={writing !== null}
              saving={writing === "entry"}
              onCancel={() => setForm(null)}
              onSubmit={(amount, note) => onEntry(amount, note, () => setForm(null))}
            />
          )}

          {(showsShekels(goal.added_this_month) || hasSpent) && (
            <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
              {showsShekels(goal.added_this_month) && (
                <span>
                  {t("dashboard.goals.addedThisMonth", {
                    amount: formatCurrency(goal.added_this_month),
                  })}
                </span>
              )}
              {hasSpent && (
                <span className="flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-3 rounded-sm"
                    style={spentStripes(goal)}
                    aria-hidden
                  />
                  {t("dashboard.goals.spentAmount", { amount: formatCurrency(goal.spent) })}
                </span>
              )}
            </div>
          )}

          {goal.entries.length > 0 && (
            <EntryList
              entries={goal.entries}
              canUndo={!closed}
              isUndoing={isUndoing}
              onUndo={onUndo}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The goal's color: muted once closed, green once filled, the goals' blue until then. */
function goalColor(goal: SavingsGoal): string {
  if (goal.is_closed) return "var(--text-muted)";
  return goal.is_achieved ? "#10b981" : "var(--primary)";
}

/**
 * Hatching in the goal's color, for the part of it already spent.
 *
 * The tint under the stripes is what gives the part an edge: bare stripes on
 * the track end ragged, and its rounded cap would not show.
 */
function spentStripes(goal: SavingsGoal) {
  const color = goalColor(goal);
  return {
    backgroundColor: `color-mix(in srgb, ${color} 30%, transparent)`,
    backgroundImage: `repeating-linear-gradient(135deg, ${color} 0 2px, transparent 2px 5px)`,
  };
}

/**
 * Progress toward the target, hatched up to what the goal has already spent.
 *
 * The two parts meet as the card's other bars do: each rounded, a hair apart.
 */
function GoalBar({ goal, hasSpent }: { goal: SavingsGoal; hasSpent: boolean }) {
  const filledPct = Math.min(100, Math.max(0, goal.progress_pct));
  const spentPct =
    hasSpent && goal.target_amount > 0
      ? Math.min(filledPct, (Math.min(goal.spent, goal.saved) / goal.target_amount) * 100)
      : 0;

  return (
    <div className="mt-2.5 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-[var(--surface-light)]">
      {spentPct > 0 && (
        <div
          className="h-2 rounded-full transition-all duration-500"
          style={{ width: `${spentPct}%`, ...spentStripes(goal) }}
          data-testid="goal-bar-spent"
        />
      )}
      {(spentPct === 0 || filledPct > spentPct) && (
        <div
          className="h-2 rounded-full transition-all duration-500"
          style={{ width: `${filledPct - spentPct}%`, backgroundColor: goalColor(goal) }}
          data-testid="goal-bar-held"
        />
      )}
    </div>
  );
}

/** Where a goal still in progress stands, in one phrase. */
function GoalStatus({
  goal,
  toCurrency,
}: {
  goal: SavingsGoal;
  toCurrency: (value: number) => string;
}) {
  const { t } = useTranslation();

  if (showsShekels(goal.owed)) {
    return (
      <span className="text-amber-400">
        {t("dashboard.goals.owed", { amount: toCurrency(goal.owed) })}
      </span>
    );
  }
  if (goal.is_past_due) {
    return (
      <span className="text-amber-400">
        {t("dashboard.goals.pastDue", { amount: toCurrency(goal.remaining) })}
      </span>
    );
  }
  if (goal.monthly_needed != null && goal.target_date) {
    return (
      <span>
        {goal.months_remaining === 0
          ? t("dashboard.goals.dueThisMonth", { amount: toCurrency(goal.monthly_needed) })
          : t("dashboard.goals.neededBy", {
              amount: toCurrency(goal.monthly_needed),
              date: formatMonthYearShort(goal.target_date),
            })}
      </span>
    );
  }
  return <span>{t("dashboard.goals.remaining", { amount: toCurrency(goal.remaining) })}</span>;
}

/** The goal's occasional actions, each by name. */
function GoalMenu({
  closed,
  onEdit,
  onMoveUp,
  onMoveDown,
  onToggleClosed,
  onDelete,
}: Pick<GoalRowProps, "onEdit" | "onMoveUp" | "onMoveDown" | "onToggleClosed" | "onDelete"> & {
  closed: boolean;
}) {
  const { t } = useTranslation();
  const items: {
    label: string;
    icon: LucideIcon;
    run?: () => void;
    destructive?: boolean;
  }[] = [
    { label: t("common.edit"), icon: Pencil, run: onEdit },
    { label: t("dashboard.goals.moveUp"), icon: ChevronUp, run: onMoveUp },
    { label: t("dashboard.goals.moveDown"), icon: ChevronDown, run: onMoveDown },
    closed
      ? { label: t("dashboard.goals.reopen"), icon: LockOpen, run: onToggleClosed }
      : { label: t("dashboard.goals.close"), icon: Lock, run: onToggleClosed },
    { label: t("common.delete"), icon: Trash2, run: onDelete, destructive: true },
  ];

  return (
    <RowActionsMenu size="card">
      {(closeMenu) =>
        items.map(
          ({ label, icon: Icon, run, destructive }) =>
            run && (
              <button
                key={label}
                type="button"
                role="menuitem"
                className={`${ROW_MENU_ITEM} ${destructive ? "text-red-400" : ""}`}
                onClick={() => {
                  closeMenu();
                  run();
                }}
              >
                <Icon
                  size={15}
                  className={`shrink-0 ${destructive ? "" : "text-[var(--text-muted)]"}`}
                />
                {label}
              </button>
            ),
        )
      }
    </RowActionsMenu>
  );
}

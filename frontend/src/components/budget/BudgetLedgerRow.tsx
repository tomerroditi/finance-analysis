import React from "react";
import { useTranslation } from "react-i18next";
import { Archive, ArchiveRestore, PenSquare, PieChart, Trash2 } from "lucide-react";
import { formatCurrency } from "../../utils/numberFormatting";
import { PendingButton } from "../common/PendingButton";
import { ActionDivider } from "../common/ActionDivider";

const ACTION_ICON = {
  edit: PenSquare,
  delete: Trash2,
  close: Archive,
  reopen: ArchiveRestore,
  breakdown: PieChart,
} as const;

/**
 * One row action, rendered whether or not the rule allows it.
 *
 * A row that simply omitted its buttons got a wider grid than its neighbours
 * — the actions sit outside the grid, so their absence widened every
 * flexible track and knocked that row's figures out of line with the rest
 * (the "Other Expenses" catch-all against every budgeted row above it).
 * Rendering the slot disabled keeps the width identical and says why the
 * control is unavailable, instead of leaving a mystery gap.
 */
export const LedgerRowAction: React.FC<{
  kind: keyof typeof ACTION_ICON;
  label: string;
  /** Omit to render the slot disabled. */
  onClick?: () => void;
  /** Forwarded to the button so a spec can address one action directly. */
  testId?: string;
  /** The write this action fired waits for the server: the icon spins until it settles. */
  pending?: boolean;
  /** Set for a toggle: highlights the slot while it is on. */
  pressed?: boolean;
}> = ({ kind, label, onClick, testId, pending = false, pressed }) => {
  const Icon = ACTION_ICON[kind];
  // Destructive red is reserved for delete; retiring a rule is a
  // reversible bookkeeping act, so it gets the neutral hover the edit
  // control uses rather than a warning colour.
  const enabled =
    kind === "delete"
      ? "hover:text-red-400 hover:bg-red-500/10"
      : "hover:text-blue-500 hover:bg-blue-500/10";
  return (
    <>
      {kind === "delete" && <ActionDivider />}
      <PendingButton
        pending={pending}
        data-testid={testId}
        aria-pressed={pressed}
        disabled={!onClick}
        onClick={
          onClick
            ? (e) => {
                e.stopPropagation();
                onClick();
              }
            : undefined
        }
        className={`p-1.5 rounded-lg transition-all ${
          onClick
            ? pressed
              ? "text-[var(--primary-text)] bg-[var(--primary)]/10"
              : `text-[var(--text-muted)] ${enabled}`
            : "text-[var(--text-muted)]/25 cursor-not-allowed"
        }`}
        title={label}
        aria-label={label}
        icon={<Icon size={16} />}
        spinnerSize={16}
      />
    </>
  );
};

export interface BudgetLedgerRowProps {
  label: string;
  subLabel?: string;
  /** Raw signed amount: positive = net spend, negative = net refund. */
  current: number;
  total: number;
  isExpanded: boolean;
  onToggleExpand: () => void;
  actions?: React.ReactNode;
  /** Per-rule trend cell (see RuleSparkline). */
  trend?: React.ReactNode;
  /** Short chip shown beside the label, e.g. to mark a retired rule. */
  badge?: React.ReactNode;
  /**
   * Render the row as settled: faded, so a row that is only kept for its
   * history reads as background against the rules still being spent from.
   */
  dimmed?: boolean;
  /** Shown under the row whether or not it is expanded. */
  details?: React.ReactNode;
  children?: React.ReactNode;
}

/**
 * One rule per line.
 *
 * Replaces the two-line card (title line + full-width 20px bar + padding,
 * ~76px) with a single grid line on desktop, so a month with a dozen
 * rules fits on one screen. Below `md:` it keeps two lines — name and
 * percentage, then bar, figures and trend — because eight columns don't fit
 * on a phone.
 *
 * `current` is the signed net for the period: a negative value means refunds
 * exceeded spend. That is not spending, so it is clamped to 0 for the bar and
 * the over-budget test — otherwise a large refund fills the bar and reads as
 * an overspend.
 */
export const BudgetLedgerRow: React.FC<BudgetLedgerRowProps> = ({
  label,
  subLabel,
  current,
  total,
  isExpanded,
  onToggleExpand,
  actions,
  trend,
  badge,
  dimmed = false,
  details,
  children,
}) => {
  const { t } = useTranslation();

  const isNetRefund = current < 0;
  const spent = Math.max(current, 0);
  // No budget means no proportion to draw: a 0-ceiling rule used to
  // render a full amber bar, which read as "spent out" rather than "no
  // budget set" — and every other cell on the row already shows an em dash.
  const percent = total > 0 ? Math.min((spent / total) * 100, 100) : 0;
  const over = spent > total && total > 0;
  const near = !over && total > 0 && spent > total * 0.9;
  const remaining = total - spent;

  const barColor = over ? "bg-rose-500" : near ? "bg-amber-500" : "bg-emerald-500";
  const pctColor = over
    ? "text-rose-400"
    : near
      ? "text-amber-400"
      : "text-[var(--text-default)]";

  const bar = (
    <span className="relative block h-1.5 w-full rounded-full bg-[var(--surface-light)] overflow-hidden">
      <span
        className={`absolute inset-y-0 start-0 rounded-full ${barColor} transition-all duration-300 ease-out`}
        style={{ width: `${percent}%` }}
      />
    </span>
  );

  const figures = (
    <>
      {formatCurrency(current)}{" "}
      <span className="text-[var(--text-muted)] font-normal">
        / {total > 0 ? formatCurrency(total) : "—"}
      </span>
    </>
  );

  const leftLabel = isNetRefund
    ? t("budget.netRefund", { amount: formatCurrency(Math.abs(current)) })
    : total > 0
      ? over
        ? t("budget.overByAmount", { amount: formatCurrency(Math.abs(remaining)) })
        : t("budget.remainingAmount", { amount: formatCurrency(remaining) })
      : "";

  return (
    <div
      className={`w-full rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] shadow-sm hover:shadow-md transition-shadow ${
        dimmed ? "opacity-60" : ""
      }`}
    >
      <div className="flex items-center gap-1 px-2 md:px-3">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={isExpanded}
          className="flex-1 min-w-0 py-2 text-start"
        >
          {/* Desktop: one line, eight columns.
              Every row is its own grid, so the numeric tracks are fixed and
              must fit their widest realistic value — a `whitespace-nowrap`
              figure that outgrows its track doesn't shrink, it spills into
              the next column and knocks that row out of line with the rest
              (the old 112px figures track already spilled at "1,770 ₪ /
              3,000 ₪"). Sized measured: 152px holds "123,456 ₪ / 100,000 ₪"
              and 76px holds "-123,456 ₪". */}
          <span
            className={`hidden md:grid items-center gap-3 ${
              trend
                ? "grid-cols-[10px_minmax(0,1.3fr)_minmax(0,1fr)_152px_76px_44px_78px]"
                : "grid-cols-[10px_minmax(0,1.3fr)_minmax(0,1fr)_152px_76px_44px]"
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${total > 0 ? barColor : "bg-[var(--surface-light)]"}`}
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 min-w-0">
                <span
                  className="font-semibold text-sm text-[var(--text-default)] truncate"
                  dir="auto"
                >
                  {label}
                </span>
                {badge}
              </span>
              {subLabel && (
                <span
                  data-testid="ledger-sublabel"
                  className="block text-2xs tracking-wide text-[var(--text-muted)] truncate"
                  dir="auto"
                >
                  {subLabel}
                </span>
              )}
            </span>
            {bar}
            <span
              className="text-end font-bold tabular-nums text-xs whitespace-nowrap"
              dir="ltr"
              data-testid="ledger-figures"
            >
              {figures}
            </span>
            <span
              className={`text-end tabular-nums text-xs whitespace-nowrap ${over ? "text-rose-400" : "text-[var(--text-muted)]"}`}
              dir="ltr"
              title={leftLabel}
              data-testid="ledger-remaining"
            >
              {total > 0
                ? over
                  ? `-${formatCurrency(Math.abs(remaining))}`
                  : formatCurrency(remaining)
                : "—"}
            </span>
            <span
              className={`text-end tabular-nums text-xs font-bold ${pctColor}`}
              dir="ltr"
              data-testid="ledger-percent"
            >
              {total > 0 ? `${Math.round((spent / total) * 100)}%` : "—"}
            </span>
            {trend && <span className="flex justify-end">{trend}</span>}
          </span>

          {/* Mobile: two lines */}
          <span className="md:hidden flex flex-col gap-1.5">
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${total > 0 ? barColor : "bg-[var(--surface-light)]"}`}
                />
                <span
                  className="font-semibold text-sm text-[var(--text-default)] truncate"
                  dir="auto"
                >
                  {label}
                </span>
                {badge}
              </span>
              <span
                className={`tabular-nums text-xs font-bold shrink-0 ${pctColor}`}
                dir="ltr"
                data-testid="ledger-percent"
              >
                {total > 0 ? `${Math.round((spent / total) * 100)}%` : "—"}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {bar}
              <span
                className="tabular-nums text-2xs text-[var(--text-muted)] whitespace-nowrap"
                dir="ltr"
                data-testid="ledger-figures"
              >
                {figures}
              </span>
              {trend}
            </span>
            {leftLabel && !actions && (
              <span className="text-2xs text-[var(--text-muted)]">
                {leftLabel}
              </span>
            )}
          </span>
        </button>

        {/* Always on screen, not hover-revealed: a budget page is a handful of
            rows a user edits directly, and hiding the controls until the
            pointer arrives cost more than the quieter row bought — it also
            left them unreachable while scanning with the keyboard. */}
        {actions && (
          <div className="hidden md:flex items-center gap-1 shrink-0">{actions}</div>
        )}
      </div>

      {/* Mobile: the remaining / over figure and the actions share the last
          line, actions at the end, rather than the actions taking a row of
          their own under it. */}
      {actions && (
        <div className="md:hidden flex items-center justify-between gap-2 px-2 pb-1">
          <span
            className="text-2xs text-[var(--text-muted)] min-w-0"
            onClick={onToggleExpand}
            data-testid="ledger-left-label"
          >
            {leftLabel}
          </span>
          <div className="flex items-center gap-1 shrink-0">{actions}</div>
        </div>
      )}

      {details}

      {isExpanded && children}
    </div>
  );
};

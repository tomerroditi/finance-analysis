import React, { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CalendarRange, CheckCircle2, ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { formatCurrency } from "../../../utils/numberFormatting";

/** One rule at or past the attention threshold, whatever its kind. */
export interface AttentionItem {
  key: string;
  name: string;
  kind: "monthly" | "yearly" | "project";
  percent: number;
  /** Signed: positive is headroom left, negative is the overspend. */
  remaining: number;
  /** Open the rule's own tab. */
  onOpen: () => void;
}

interface AttentionListProps {
  items: AttentionItem[];
  /** A settled month lists monthly rules only — the others have no limit for it. */
  isPast: boolean;
  monthLabel: string;
  /**
   * What stands in for the monthly rules while they are not in hand: a spinner,
   * or a failed read and its retry. "All within limits" is not claimed then.
   */
  unread?: ReactNode;
}

/**
 * The rules that need a decision, each one a way into its own tab.
 *
 * The header counts exactly the rows listed beneath it. It used to sit in a
 * separate tile that counted every kind while a settled month's list showed
 * monthly rules only, so the two disagreed about the same month.
 */
export const AttentionList: React.FC<AttentionListProps> = ({
  items,
  isPast,
  monthLabel,
  unread,
}) => {
  const { t, i18n } = useTranslation();
  const Chevron = i18n.language === "he" ? ChevronLeft : ChevronRight;
  // Read off the money, not the rounded percent: 100.4% is over its limit.
  const overCount = items.filter((item) => item.remaining < 0).length;
  const closeCount = items.length - overCount;

  const tone =
    overCount > 0
      ? "bg-rose-500/15 text-rose-400"
      : closeCount > 0
        ? "bg-amber-500/15 text-amber-400"
        : unread
          ? "bg-[var(--surface-light)]/60 text-[var(--text-muted)]"
          : "bg-emerald-500/15 text-emerald-400";
  const HeaderIcon = items.length > 0 || unread ? AlertTriangle : CheckCircle2;

  const summary = [
    overCount > 0 && t("budget.overview.overCount", { count: overCount }),
    closeCount > 0 && t("budget.overview.closeCount", { count: closeCount }),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      data-testid="overview-attention"
      className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3 h-full"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`inline-flex p-1.5 rounded-lg shrink-0 ${tone}`}>
            <HeaderIcon size={16} />
          </span>
          <p className="type-card-title truncate">
            {isPast
              ? t("budget.overview.overOrClose")
              : t("budget.overview.needsAttention")}
          </p>
        </div>
        {summary && (
          <span
            data-testid="overview-attention-summary"
            className="text-xs text-[var(--text-muted)] shrink-0"
          >
            {summary}
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        {items.map((item) => {
          const isOver = item.remaining < 0;
          const KindIcon = item.kind === "project" ? Layers : CalendarRange;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onOpen}
              data-testid="overview-attention-row"
              className="group flex items-center gap-3 px-3 py-2.5 rounded-xl border border-[var(--surface-light)] text-start hover:bg-[var(--surface-light)]/40 transition-colors"
            >
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${isOver ? "bg-rose-500" : "bg-amber-500"}`}
              />
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="font-semibold text-sm truncate" dir="auto">
                  {item.name}
                </span>
                {item.kind !== "monthly" && (
                  <span className="type-label inline-flex items-center gap-1 text-[var(--text-muted)]">
                    <KindIcon size={10} className="shrink-0" />
                    {item.kind === "project" ? t("budget.project") : t("budget.yearly.tab")}
                  </span>
                )}
              </span>
              <span className="flex flex-col items-end shrink-0">
                <span
                  dir="ltr"
                  className={`text-xs tabular-nums font-bold ${isOver ? "text-rose-400" : "text-amber-400"}`}
                >
                  {item.percent}%
                </span>
                <span className="text-2xs text-[var(--text-muted)]">
                  {item.remaining < 0
                    ? t("budget.overByAmount", {
                        amount: formatCurrency(Math.abs(item.remaining)),
                      })
                    : t("budget.remainingAmount", {
                        amount: formatCurrency(item.remaining),
                      })}
                </span>
              </span>
              <Chevron
                size={16}
                className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-default)] transition-colors"
              />
            </button>
          );
        })}
        {unread}
        {items.length === 0 && !unread && (
          <p className="text-sm text-emerald-400 py-2">
            {t("budget.overview.allWithinLimits")}
          </p>
        )}
      </div>

      {isPast && (
        <p className="text-2xs text-[var(--text-muted)] text-pretty mt-auto">
          {t("budget.overview.closedAgainstLimit", { month: monthLabel })}
        </p>
      )}
    </div>
  );
};

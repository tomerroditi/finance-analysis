import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { BudgetOverview } from "../../../services/api";
import { formatAmount, formatCurrency } from "../../../utils/numberFormatting";
import { monthStatus, type MonthStatus } from "./overviewStatus";

const HEADLINE_TONE: Record<MonthStatus["kind"], string> = {
  free: "text-emerald-400",
  closedUnder: "text-emerald-400",
  over: "text-rose-400",
  closedOver: "text-rose-400",
  notStarted: "",
  noBudget: "",
};

interface MonthHeadlineProps {
  overview: BudgetOverview;
  /** A line above the figure, naming what is being looked at. */
  eyebrow?: ReactNode;
}

/**
 * The month's answer: the one figure, what it is measured against, and where
 * the month is heading.
 *
 * Shared by the Budget page's hero and the dashboard's budget card, so the two
 * cannot lead with different numbers for the same month. One ₪ for the block,
 * carried by the headline: the figures around it are plainly the same currency.
 */
export function MonthHeadline({ overview, eyebrow }: MonthHeadlineProps) {
  const { t } = useTranslation();
  const { monthly_spent: spent, monthly_budget: budget, days_left: daysLeft } = overview;
  const status = monthStatus(overview);

  const headlineLabel = {
    free: t("budget.overview.freeToSpend"),
    over: t("budget.overview.headlineOver"),
    closedUnder: t("budget.overview.headlineClosedUnder"),
    closedOver: t("budget.overview.headlineClosedOver"),
    notStarted: t("budget.overview.headlineNotStarted"),
    noBudget: t("budget.overview.headlineNoBudget"),
  }[status.kind];

  const chip =
    status.kind === "free"
      ? {
          tone: "bg-emerald-500/15 text-emerald-400",
          text: t("budget.overview.chipOnTrack", { amount: formatAmount(status.delta) }),
        }
      : status.kind === "over"
        ? {
            tone: "bg-rose-500/15 text-rose-400",
            text:
              status.delta < 0
                ? t("budget.overview.chipHeadingOver", {
                    amount: formatAmount(Math.abs(status.delta)),
                  })
                : t("budget.overview.chipCommittedOver"),
          }
        : null;

  return (
    <div className="flex items-start justify-between gap-3 flex-wrap">
      <div className="flex flex-col gap-1 min-w-0">
        {eyebrow && (
          <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">{eyebrow}</p>
        )}
        <p className="flex items-baseline gap-2 flex-wrap">
          <span
            data-testid="overview-headline"
            className={`text-3xl md:text-4xl font-bold font-mono leading-none ${HEADLINE_TONE[status.kind]}`}
          >
            {formatCurrency(status.amount)}
          </span>
          <span className="text-sm font-semibold">{headlineLabel}</span>
        </p>
        <p className="text-xs text-[var(--text-muted)]">
          {budget > 0
            ? t("budget.overview.spentOfBudget", {
                spent: formatAmount(spent),
                budget: formatAmount(budget),
                percent: status.spentPercent,
              })
            : t("budget.overview.noBudgetForMonth")}
          {status.perDay !== null && (
            <>
              {" · "}
              {t("budget.overview.perDayLeft", {
                amount: formatAmount(status.perDay),
                count: daysLeft,
              })}
            </>
          )}
        </p>
      </div>
      {chip && (
        <span
          data-testid="overview-status-chip"
          className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold ${chip.tone}`}
        >
          {chip.text}
        </span>
      )}
    </div>
  );
}

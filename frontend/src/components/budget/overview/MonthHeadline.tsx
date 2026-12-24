import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { BudgetOverview } from "../../../services/api";
import { formatAmount, formatCurrency } from "../../../utils/numberFormatting";
import { monthStatus, type MonthStatus } from "./overviewStatus";

const HEADLINE_TONE: Record<MonthStatus["kind"], string> = {
  left: "text-emerald-400",
  headingOver: "text-amber-400",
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
 * The month's answer: what is left of the budget today (or how far past it),
 * and, in the chip, where the month is heading. What was spent is the bar's legend to say.
 *
 * Shared by the Budget page's hero and the dashboard's budget card, so the two
 * cannot lead with different numbers for the same month. One ₪ for the block,
 * carried by the headline: the figures around it are plainly the same currency.
 */
export function MonthHeadline({ overview, eyebrow }: MonthHeadlineProps) {
  const { t } = useTranslation();
  const status = monthStatus(overview);
  const budget = formatAmount(overview.monthly_budget);

  const headlineLabel = {
    left: t("budget.overview.headlineLeft", { budget }),
    headingOver: t("budget.overview.headlineLeft", { budget }),
    over: t("budget.overview.headlineOver", { budget }),
    closedUnder: t("budget.overview.headlineLeft", { budget }),
    closedOver: t("budget.overview.headlineOver", { budget }),
    notStarted: t("budget.overview.headlineNotStarted"),
    noBudget: t("budget.overview.headlineNoBudget"),
  }[status.kind];

  const chip =
    status.kind === "left"
      ? {
          tone: "bg-emerald-500/15 text-emerald-400",
          text: t("budget.overview.chipOnTrack", { amount: formatAmount(status.delta) }),
        }
      : status.kind === "over" || status.kind === "headingOver"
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
          <p className="type-label text-[var(--text-muted)]">{eyebrow}</p>
        )}
        <p className="flex items-baseline gap-2 flex-wrap">
          <span
            data-testid="overview-headline"
            className={`type-hero font-mono leading-none ${HEADLINE_TONE[status.kind]}`}
          >
            {formatCurrency(status.amount)}
          </span>
          <span className="text-sm font-semibold">{headlineLabel}</span>
        </p>
        {status.kind === "noBudget" && (
          <p className="text-xs text-[var(--text-muted)]">
            {t("budget.overview.noBudgetForMonth")}
          </p>
        )}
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

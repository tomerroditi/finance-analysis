import React from "react";
import { useTranslation } from "react-i18next";
import { Calendar, CalendarRange, Layers, Target } from "lucide-react";
import type { BudgetOverview } from "../../../services/api";
import { formatCurrency } from "../../../utils/numberFormatting";
import type { BudgetTabId } from "../../../utils/budgetNavigation";

interface AcrossAllThreeProps {
  overview: BudgetOverview;
  /** Month label, e.g. "September". */
  monthLabel: string;
  /** Money set aside into savings goals this month — stated, never summed in. */
  intoGoals: number;
  /** Open the tab a pool belongs to. */
  onOpen: (tab: BudgetTabId) => void;
}

/**
 * What left the accounts this month, and which of the three budgets it sat in.
 *
 * The three kinds are separate pools, not slices of one: the backend's
 * ``get_filtered_expenses`` drops project categories and
 * ``_exclude_yearly_claimed`` drops yearly-claimed spend, so neither is inside
 * the monthly budget at all. The total leads because it is the one figure no
 * single tab gives; each pool underneath opens its own tab. A pool the month
 * put nothing into is left out — a row of zeros is not information.
 */
export const AcrossAllThree: React.FC<AcrossAllThreeProps> = ({
  overview,
  monthLabel,
  intoGoals,
  onOpen,
}) => {
  const { t } = useTranslation();
  const {
    monthly_spent: spent,
    projects_month_spent: projects,
    yearly_month_spent: yearly,
    total_out: totalOut,
  } = overview;

  const pools = [
    { tab: "monthly" as const, Icon: Calendar, label: t("budget.monthlyBudget"), amount: spent },
    { tab: "projects" as const, Icon: Layers, label: t("budget.projectBudgets"), amount: projects },
    { tab: "yearly" as const, Icon: CalendarRange, label: t("budget.overview.yearlyRules"), amount: yearly },
  ].filter((pool) => pool.tab === "monthly" || pool.amount > 0);

  return (
    <div
      data-testid="budget-across-all-three"
      className="border-t border-[var(--surface-light)] pt-3 flex flex-col gap-2.5"
    >
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <span className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
          {t("budget.overview.leftYourAccounts", { month: monthLabel })}
        </span>
        <span data-testid="overview-total-out" className="text-base font-mono font-bold">
          {formatCurrency(totalOut)}
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-1.5">
        {pools.map(({ tab, Icon, label, amount }) => (
          <button
            key={tab}
            type="button"
            onClick={() => onOpen(tab)}
            data-testid={`overview-pool-${tab}`}
            className="flex items-center gap-2.5 min-w-0 px-3 py-2 rounded-xl border border-[var(--surface-light)] text-start hover:bg-[var(--surface-light)]/40 transition-colors"
          >
            <Icon size={16} className="shrink-0 text-[var(--primary)]" />
            <span className="flex flex-col min-w-0">
              <span className="text-[13px] font-mono font-bold">{formatCurrency(amount)}</span>
              <span className="text-[11px] text-[var(--text-muted)] truncate">{label}</span>
            </span>
          </button>
        ))}
      </div>

      {(pools.length > 1 || intoGoals > 0) && (
        <p className="text-[11px] text-[var(--text-muted)] text-pretty">
          {pools.length > 1 && t("budget.overview.separatePools")}
          {intoGoals > 0 && (
            <span className="inline-flex items-center gap-1 ms-1">
              <Target size={11} className="shrink-0" />
              {t("budget.overview.intoGoals", { amount: formatCurrency(intoGoals) })}
            </span>
          )}
        </p>
      )}
    </div>
  );
};

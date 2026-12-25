import React from "react";
import { useTranslation } from "react-i18next";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { ChevronLeft, ChevronRight, Clock, Lock } from "lucide-react";
import { budgetApi } from "../../../services/api";
import { Skeleton } from "../../common/Skeleton";
import { LoadError } from "../../common/LoadError";
import { useQueryKeys } from "../../../hooks/useQueryKeys";
import { formatMonthYear } from "../../../utils/dateFormatting";
import { formatAmount, formatCurrency } from "../../../utils/numberFormatting";
import { CommitmentBar } from "../../budget/overview/CommitmentBar";
import { MonthHeadline } from "../../budget/overview/MonthHeadline";
import { percentOf, rankRules, ruleColor, ruleTextColor } from "../../budget/overview/ruleMath";
import { budgetLink } from "../../../utils/budgetNavigation";
import { monthMayStillChange, useBudgetFreshness } from "../../../hooks/useBudgetFreshness";
import { ForwardArrow } from "../../common/ForwardArrow";

/** How many long rules fit the card before it outgrows the dashboard slot. */
const CARD_ENVELOPES = 3;

interface OverviewBudgetTabProps {
  year: number;
  month: number;
  onYearChange: (year: number) => void;
  onMonthChange: (month: number) => void;
}

/**
 * The dashboard budget card's Overview tab: the whole budget in one glance.
 *
 * Reads in the Budget page's order: the month's answer (the same headline the
 * page opens on), what the money went on, then the yearly and project rules.
 * Those have no monthly limit, so each row shows where the rule stands overall
 * and, apart from it, what this month put in. On another month the block says
 * the standing is as of today, because that is what it describes.
 */
export const OverviewBudgetTab: React.FC<OverviewBudgetTabProps> = ({
  year,
  month,
  onYearChange,
  onMonthChange,
}) => {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language === "he";
  const qk = useQueryKeys();

  const { data: overview, isLoadingError, refetch } = useQuery({
    queryKey: qk.budget.overview(year, month, false),
    queryFn: () => budgetApi.getOverview(year, month).then((res) => res.data),
    placeholderData: keepPreviousData,
  });

  const freshness = useBudgetFreshness();
  const notFinal = monthMayStillChange(freshness, year, month);

  const monthName = formatMonthYear(new Date(year, month - 1));
  const shortMonth = new Date(year, month - 1).toLocaleString(
    isRtl ? "he-IL" : "en-US",
    { month: "short" },
  );

  const step = (delta: number) => {
    const next = new Date(year, month - 1 + delta);
    onYearChange(next.getFullYear());
    onMonthChange(next.getMonth() + 1);
  };

  const nav = (
    <div className="h-9 flex items-center justify-between w-full mb-4">
      <div className="flex items-center gap-2">
        <button
          onClick={() => step(-1)}
          aria-label={t("common.previous")}
          className="p-1 rounded-lg hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
        >
          {isRtl ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
        <p data-testid="dashboard-budget-month" className="text-sm font-semibold w-32 sm:w-36 text-center">
          {monthName}
        </p>
        <button
          onClick={() => step(1)}
          aria-label={t("common.next")}
          className="p-1 rounded-lg hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
        >
          {isRtl ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
        </button>
      </div>
      {overview && (
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-2xs sm:text-xs text-[var(--text-muted)]">
          {overview.is_current_month ? (
            <>
              <Clock size={12} />
              {t("dashboard.daysRemaining", { count: overview.days_left })}
            </>
          ) : notFinal ? (
            <>
              <Clock size={12} />
              {t("budget.overview.notFinal")}
            </>
          ) : (
            <>
              <Lock size={12} />
              {t("budget.overview.closed")}
            </>
          )}
        </span>
      )}
    </div>
  );

  if (isLoadingError) {
    return (
      <div className="flex flex-1 flex-col min-h-0">
        {nav}
        <LoadError onRetry={refetch} />
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="flex flex-1 flex-col min-h-0">
        {nav}
        <Skeleton variant="card" className="h-40" />
      </div>
    );
  }

  const {
    is_current_month: isCurrent,
    monthly_spent: spent,
    monthly_budget: budget,
    long_envelopes: longRules,
  } = overview;

  if (budget <= 0 && spent === 0) {
    return (
      <div className="flex flex-1 flex-col min-h-0">
        {nav}
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-sm text-[var(--text-muted)] mb-3">
            {t("budget.overview.noBudgetForMonth")}
          </p>
          <Link
            to={budgetLink("overview", { year, month })}
            className="text-sm font-medium text-[var(--primary-text)] hover:text-[var(--primary-text-hover)] transition-colors"
          >
            {t("budget.overview.openOverview")} <ForwardArrow />
          </Link>
        </div>
      </div>
    );
  }

  const ranked = rankRules(longRules);
  const shown = ranked.slice(0, CARD_ENVELOPES);
  const remaining = ranked.length - shown.length;

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {nav}

      <MonthHeadline overview={overview} />

      <div className="mt-4">
        {/* Free to spend differs from the headline only while bills are due. */}
        <CommitmentBar
          overview={overview}
          height={12}
          compact
          hideFreeInLegend={!overview.is_current_month || overview.committed_remaining <= 0}
        />
      </div>

      {shown.length > 0 && (
        <div className="mt-4 pt-3 border-t border-[var(--surface-light)]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 mb-1">
            <span className="type-label text-[var(--text-muted)]">
              {t("budget.overview.longRulesShort")}
            </span>
            {/* The standing is always today's, whatever month is on screen. */}
            <span className="text-2xs text-[var(--text-muted)]">
              {isCurrent
                ? t("budget.overview.longRulesOutside")
                : t("budget.overview.overallNow")}
            </span>
          </div>
          {shown.map((rule) => {
            const percent = percentOf(rule);
            return (
              <Link
                key={`${rule.kind}-${rule.name}`}
                to={
                  rule.kind === "project"
                    ? budgetLink("projects", { project: rule.category })
                    : budgetLink("yearly", { year })
                }
                data-testid="card-long-rule"
                className="block -mx-2 px-2 py-2 rounded-lg hover:bg-[var(--surface-light)]/40 transition-colors"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-sm truncate" dir="auto">
                    {rule.name}
                  </span>
                  <span
                    dir="ltr"
                    className={`shrink-0 text-xs tabular-nums font-bold ${ruleTextColor(rule)}`}
                  >
                    {rule.budget > 0 ? `${percent}%` : "—"}
                  </span>
                </span>
                <span className="block h-1.5 my-1.5 rounded-full bg-[var(--surface-light)] overflow-hidden">
                  <span
                    className={`block h-full rounded-full ${ruleColor(rule)}`}
                    style={{ width: `${Math.min(percent, 100)}%` }}
                  />
                </span>
                <span className="flex flex-wrap justify-between gap-x-3 text-2xs text-[var(--text-muted)]">
                  {/* Joined by hand, so it is one left-to-right run. */}
                  <span dir="ltr" data-testid="card-long-rule-standing">
                    <span>
                      {rule.budget > 0
                        ? formatAmount(rule.spent)
                        : formatCurrency(rule.spent)}
                    </span>
                    <span> / {rule.budget > 0 ? formatCurrency(rule.budget) : "—"}</span>
                  </span>
                  {!!rule.month_contribution && (
                    <span>
                      {t("budget.overview.inMonth", { month: shortMonth })}:{" "}
                      {formatCurrency(rule.month_contribution)}
                    </span>
                  )}
                </span>
              </Link>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mt-auto pt-3">
        <span className="text-2xs text-[var(--text-muted)]">
          {remaining > 0 && t("budget.overview.moreLongRules", { count: remaining })}
        </span>
        <Link
          to={budgetLink("overview", { year, month })}
          className="ms-auto text-sm font-medium text-[var(--primary-text)] hover:underline"
        >
          {t("budget.overview.openOverview")} <ForwardArrow />
        </Link>
      </div>
    </div>
  );
};

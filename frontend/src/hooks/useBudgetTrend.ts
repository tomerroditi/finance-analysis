import { useQuery } from "@tanstack/react-query";
import { isTotalBudget } from "../components/budget/monthTransactions";
import { budgetApi } from "../services/api";
import { useQueryKeys } from "./useQueryKeys";

export interface BudgetTrendPoint {
  /** ISO-ish month key, e.g. "2026-05". */
  key: string;
  year: number;
  month: number;
  budget: number;
  actual: number;
}

interface TrendRuleItem {
  rule: { name: string; category?: string; amount: number };
  current_amount: number;
}

/** Per-rule series, aligned index-for-index with the returned `data`. */
export type RuleTrendMap = Record<string, number[]>;

/**
 * Build a budget-vs-actual series for the trailing `months` calendar months
 * ending at (and including) the given year/month.
 *
 * Served by a single `GET /budget/trend/{year}/{month}`. This used to run one
 * `qk.budget.analysis(y, m, …)` query per month — twelve concurrent requests
 * for a twelve-month sparkline, re-fired in full by the global
 * `MutationCache` invalidation after *every* mutation. Individually cheap,
 * collectively saturating: `/budget/overview` answers in ~0.5 s on its own
 * and ~12 s alongside them, which is how the Overview came to sit on stale
 * data for twelve seconds after reopening a project.
 *
 * `budget` and `actual` come from each month's "Total Budget" row — the same
 * single source of truth the monthly gauge uses — so the trend bars match the
 * gauge exactly. A month with no budget rules at all plots zeros.
 */
export function useBudgetTrend(
  year: number,
  month: number,
  months = 6,
  includeSplitParents = false,
) {
  const qk = useQueryKeys();

  const trendQuery = useQuery({
    queryKey: qk.budget.trend(year, month, months, includeSplitParents),
    queryFn: () =>
      budgetApi
        .getTrend(year, month, months, includeSplitParents)
        .then((res) => res.data),
  });

  // The viewed month, read from the analysis query the page already runs.
  // Same key, so React Query serves both callers from one request rather
  // than issuing a second.
  //
  // It is not redundant with the trend's own last point: `/budget/trend` is
  // read-only, while `/budget/analysis` auto-fills an empty current or future
  // month by copying the previous month's rules. Without this overlay, the
  // first visit to a brand-new month would plot a zero bar for it and keep
  // plotting one until something else invalidated the trend.
  const viewedMonthQuery = useQuery({
    queryKey: qk.budget.analysis(year, month, includeSplitParents),
    queryFn: () =>
      budgetApi
        .getAnalysis(year, month, includeSplitParents)
        .then((res) => res.data),
  });

  const isLoading = trendQuery.isPending || viewedMonthQuery.isPending;
  const points = trendQuery.data ?? [];

  const viewedRules: TrendRuleItem[] = viewedMonthQuery.data?.rules ?? [];
  const viewedTotal = viewedRules.find((item) => isTotalBudget(item.rule));
  const hasViewedMonth = viewedMonthQuery.data !== undefined;

  const isViewedMonth = (p: { year: number; month: number }) =>
    p.year === year && p.month === month;

  const data: BudgetTrendPoint[] = points.map((p) => ({
    key: `${p.year}-${String(p.month).padStart(2, "0")}`,
    year: p.year,
    month: p.month,
    budget:
      hasViewedMonth && isViewedMonth(p) ? viewedTotal?.rule.amount || 0 : p.budget,
    actual:
      hasViewedMonth && isViewedMonth(p)
        ? Math.max(viewedTotal?.current_amount || 0, 0)
        : p.actual,
  }));

  const hasData = data.some((d) => d.budget > 0 || d.actual > 0);

  // Per-rule series, assembled from the same response the total series is
  // built from — no extra requests. Rules are keyed by NAME, not id: a month
  // with no rules of its own is auto-filled by copying the previous month's,
  // which creates fresh rows, so the same envelope has a different
  // `rule.id` in every month.
  const byRule: RuleTrendMap = {};
  // The cap each rule carried in each month, aligned the same way. Caps are
  // editable and a rule is a fresh row per month, so a sparkline drawn
  // against today's limit misreports its own history: a month that ran 1,800
  // against an 1,800 envelope reads as an overspend once the envelope is cut
  // to 1,500. A month where the rule did not exist keeps its zero, which the
  // sparkline draws as a gap rather than a floor.
  const byRuleLimit: RuleTrendMap = {};
  points.forEach((p, i) => {
    // Clamp net refunds to 0, as the total above does: a period where refunds
    // exceeded spend is not negative spending, and a negative bar would read as
    // an overspend. The backend already clamps its own values; the overlay
    // below has not been.
    const monthRules =
      hasViewedMonth && isViewedMonth(p)
        ? Object.fromEntries(
            viewedRules.map((item) => [
              item.rule.name,
              Math.max(item.current_amount || 0, 0),
            ]),
          )
        : p.rules;

    for (const [name, amount] of Object.entries(monthRules)) {
      if (!byRule[name]) byRule[name] = points.map(() => 0);
      byRule[name][i] = amount;
    }

    const monthLimits =
      hasViewedMonth && isViewedMonth(p)
        ? Object.fromEntries(
            viewedRules.map((item) => [item.rule.name, item.rule.amount || 0]),
          )
        : (p.limits ?? {});

    for (const [name, limit] of Object.entries(monthLimits)) {
      if (!byRuleLimit[name]) byRuleLimit[name] = points.map(() => 0);
      byRuleLimit[name][i] = limit;
    }
  });

  return {
    data,
    isLoading,
    isLoadingError: trendQuery.isLoadingError,
    refetch: trendQuery.refetch,
    hasData,
    byRule,
    byRuleLimit,
  };
}

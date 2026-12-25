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

/**
 * Build a budget-vs-actual series for the trailing `months` calendar months
 * ending at (and including) the given year/month.
 *
 * Served by a single `GET /budget/trend/{year}/{month}`: one analysis request
 * per month starved the page's other reads.
 *
 * `budget` and `actual` come from each month's "Total Budget" row — the same
 * single source of truth the monthly gauge uses — so the trend bars match the
 * gauge exactly. A month with no budget rules at all plots zeros.
 */
export function useBudgetTrend(year: number, month: number, months: number) {
  const qk = useQueryKeys();

  const trendQuery = useQuery({
    queryKey: qk.budget.trend(year, month, months, false),
    queryFn: () =>
      budgetApi.getTrend(year, month, months, false).then((res) => res.data),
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
    queryKey: qk.budget.analysis(year, month, false),
    queryFn: () =>
      budgetApi.getAnalysis(year, month, false).then((res) => res.data),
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

  return {
    data,
    isLoading,
    isLoadingError: trendQuery.isLoadingError,
    refetch: trendQuery.refetch,
    hasData,
  };
}

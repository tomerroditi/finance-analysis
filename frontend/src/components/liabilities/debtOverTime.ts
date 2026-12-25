import { rowsByDate, type BalancePoint } from "../../utils/seriesRows";

export interface DebtOverTimeData {
  series: Array<{ name: string; points: BalancePoint[] }>;
  total: BalancePoint[];
}

/** The row key of the line that adds every loan up. */
export const TOTAL_DEBT_KEY = "total";

/**
 * One row per date and one line per loan, on a single shared x-axis.
 *
 * Lines are keyed by position, never by the loan's name: two loans may carry
 * the same name (they drew as one line jumping between two balances), and
 * Recharts reads a dot in a key as a path, so "Loan 3.5%" drew nothing.
 */
export function debtChart(data: DebtOverTimeData | undefined): {
  lines: Array<{ key: string; name: string }>;
  rows: Array<Record<string, number | string>>;
} {
  const lines = (data?.series ?? []).map((series, i) => ({
    key: `loan${i}`,
    name: series.name,
  }));

  const rows = rowsByDate([
    ...(data?.series ?? []).map(({ points }, i) => ({ key: lines[i].key, points })),
    { key: TOTAL_DEBT_KEY, points: data?.total ?? [] },
  ]);
  return { lines, rows };
}

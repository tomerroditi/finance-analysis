interface DebtPoint {
  date: string;
  balance: number;
}

export interface DebtOverTimeData {
  series: Array<{ name: string; points: DebtPoint[] }>;
  total: DebtPoint[];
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

  const byDate = new Map<string, Record<string, number | string>>();
  const put = (key: string, points: DebtPoint[]) => {
    for (const { date, balance } of points) {
      const row = byDate.get(date) ?? { date };
      row[key] = balance;
      byDate.set(date, row);
    }
  };
  data?.series.forEach((series, i) => put(lines[i].key, series.points));
  put(TOTAL_DEBT_KEY, data?.total ?? []);

  const rows = [...byDate.values()].sort((a, b) =>
    String(a.date).localeCompare(String(b.date)),
  );
  return { lines, rows };
}

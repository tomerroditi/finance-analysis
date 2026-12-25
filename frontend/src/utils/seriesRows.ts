/** One dated balance of a line on a chart. */
export interface BalancePoint {
  date: string;
  balance: number;
}

/**
 * Merge several lines into one row per date, oldest first, so they all draw on
 * a single shared x-axis. Each line's balances sit under its own key.
 */
export function rowsByDate(
  lines: Array<{ key: string; points: BalancePoint[] }>,
): Array<Record<string, number | string>> {
  const byDate = new Map<string, Record<string, number | string>>();
  for (const { key, points } of lines) {
    for (const { date, balance } of points) {
      const row = byDate.get(date) ?? { date };
      row[key] = balance;
      byDate.set(date, row);
    }
  }
  return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

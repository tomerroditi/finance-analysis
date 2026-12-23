import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paymentRows, scheduleByYear } from "./analysisView";

const month = (date: string, expected: number, actual: number) => ({
  date,
  expected_payment: expected,
  actual_payment: actual,
  difference: actual - expected,
});

describe("scheduleByYear", () => {
  it("adds each year up and ends it on its last balance", () => {
    const entry = (n: number, date: string, balance: number) => ({
      payment_number: n,
      date,
      payment: 110,
      principal_portion: 100,
      interest_portion: 10,
      remaining_balance: balance,
    });
    const years = scheduleByYear([
      entry(1, "2025-11-01", 200),
      entry(2, "2025-12-01", 100),
      entry(3, "2026-01-01", 0),
    ]);

    expect(years.map((y) => [y.year, y.entries.length, y.payment, y.interest, y.balance])).toEqual([
      ["2025", 2, 220, 20, 100],
      ["2026", 1, 110, 10, 0],
    ]);
  });
});

describe("paymentRows", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15));
  });
  afterEach(() => vi.useRealTimers());

  it("names what happened each month, newest first", () => {
    const rows = paymentRows([
      month("2026-02-01", 100, 100.4),
      month("2026-03-01", 100, 150),
      month("2026-04-01", 100, 80),
      month("2026-05-01", 100, 0),
      month("2026-06-28", 100, 0),
    ]);
    expect(rows.map((row) => row.status)).toEqual(["due", "missing", "under", "over", "paid"]);
  });

  it("does not call the months after a loan was closed missing", () => {
    const rows = paymentRows(
      [month("2026-02-01", 100, 100), month("2026-03-01", 100, 0)],
      "2026-02-01",
    );
    expect(rows.map((row) => row.date)).toEqual(["2026-02-01"]);
  });
});

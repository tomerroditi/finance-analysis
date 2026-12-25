import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canBePayment, paymentRows, rateHistory, scheduleByYear } from "./analysisView";

const month = (date: string, expected: number, actual: number) => ({
  date,
  expected_payment: expected,
  actual_payment: actual,
  difference: actual - expected,
});

describe("canBePayment", () => {
  afterEach(() => vi.useRealTimers());

  it("takes an amount paid between the loan's start and today", () => {
    vi.useFakeTimers({ now: new Date("2026-03-10T12:00:00") });
    const fits = (date: string, amount: number) => canBePayment({ date, amount }, "2026-01-05");

    expect(fits("2026-01-05", 10)).toBe(true);
    expect(fits("2026-03-10", 10)).toBe(true);
    expect(fits("2026-01-04", 10)).toBe(false);
    expect(fits("2026-03-11", 10)).toBe(false);
    expect(fits("2026-02-05", 0)).toBe(false);
    expect(fits("", 10)).toBe(false);
  });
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
      annual_rate: 5,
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

describe("rateHistory", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15));
  });
  afterEach(() => vi.useRealTimers());

  it("lists each change up to today, newest first", () => {
    const entry = (date: string, annual_rate: number, payment: number) => ({
      payment_number: 1,
      date,
      payment,
      principal_portion: 0,
      interest_portion: 0,
      remaining_balance: 0,
      annual_rate,
    });
    expect(
      rateHistory([
        entry("2026-03-01", 5, 100),
        entry("2026-04-01", 5, 100),
        entry("2026-05-01", 4.75, 98),
        entry("2026-07-01", 4.5, 96),
      ]),
    ).toEqual([
      { date: "2026-05-01", rate: 4.75, payment: 98, change: -0.25 },
      { date: "2026-03-01", rate: 5, payment: 100, change: null },
    ]);
  });
});

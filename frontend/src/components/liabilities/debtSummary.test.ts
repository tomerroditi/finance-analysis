import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Liability } from "../../services/api";
import {
  defaultPayOffDate,
  paymentsChart,
  plannedEnd,
  summarizeOpenLoans,
  summarizePaidOffLoans,
  untrackedPayments,
  type DebtPaymentMonth,
} from "./debtSummary";

const loan = (fields: Partial<Liability>) =>
  ({
    name: "Car",
    tag: "Car Loan",
    principal_amount: 1000,
    total_interest: 200,
    remaining_balance: 700,
    monthly_payment: 100,
    total_paid: 300,
    term_months: 12,
    start_date: "2026-01-31",
    ...fields,
  }) as Liability;

describe("debtSummary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 5, 15));
  });
  afterEach(() => vi.useRealTimers());

  it("clamps the planned end to the length of its month", () => {
    expect(plannedEnd({ start_date: "2026-01-31", term_months: 1 })).toBe("2026-02-28");
  });

  it("closes a loan on its last payment, or today when there is none before it", () => {
    expect(defaultPayOffDate({ last_payment_date: "2026-04-02" })).toBe("2026-04-02");
    expect(defaultPayOffDate({ last_payment_date: "2026-06-28" })).toBe("2026-06-15");
    expect(defaultPayOffDate({ last_payment_date: null })).toBe("2026-06-15");
  });

  it("adds the open loans up and names the one that ends last", () => {
    const summary = summarizeOpenLoans([
      loan({}),
      loan({ name: "Home", term_months: 240, total_paid: 900 }),
    ]);
    expect(summary).toMatchObject({ debt: 1400, monthly: 200, paid: 1200, cost: 2400 });
    expect(summary.percentPaid).toBe(50);
    expect(summary.last).toEqual({ name: "Home", date: "2046-01-31" });
  });

  it("promises no end date once the planned one has passed", () => {
    expect(summarizeOpenLoans([loan({ start_date: "2020-01-01" })]).last).toBeNull();
  });

  it("dates the paid-off summary by the last loan closed", () => {
    expect(
      summarizePaidOffLoans([
        loan({ paid_off_date: "2025-03-01" }),
        loan({ paid_off_date: "2025-11-27" }),
        loan({ paid_off_date: undefined }),
      ]),
    ).toEqual({ count: 3, borrowed: 3000, paid: 900, lastPaidOff: "2025-11-27" });
  });

  it("keeps the months nothing was paid, and names series by their loan", () => {
    const chart = paymentsChart(
      [
        { month: "2026-01", amount: 100, tags: { "Car Loan": 100 } },
        { month: "2026-03", amount: 150, tags: { "Car Loan": 100, "Loan 3.5%": 50 } },
      ],
      [loan({})],
    );
    expect(chart.series).toEqual([
      { key: "tag0", name: "Car" },
      { key: "tag1", name: "Loan 3.5%" },
    ]);
    expect(chart.rows.map((row) => [row.month, row.tag0])).toEqual([
      ["2026-01", 100],
      ["2026-02", 0],
      ["2026-03", 100],
    ]);
    expect(chart.total).toBe(250);
  });

  it("puts open loans first, in the page's order", () => {
    const chart = paymentsChart(
      [{ month: "2026-01", amount: 60, tags: { Alpha: 10, "Car Loan": 20, Mortgage: 30 } }],
      [loan({ is_paid_off: 1 }), loan({ name: "Home", tag: "Mortgage" })],
    );
    expect(chart.series.map((s) => s.name)).toEqual(["Home", "Car", "Alpha"]);
  });

  it("counts only the 24 months it draws", () => {
    const chart = paymentsChart(
      [
        { month: "2020-01", amount: 999, tags: { Old: 999 } },
        { month: "2026-03", amount: 100, tags: { "Car Loan": 100 } },
      ],
      [],
    );
    expect(chart.rows).toHaveLength(24);
    expect(chart.series.map((s) => s.name)).toEqual(["Car Loan"]);
    expect(chart.total).toBe(100);
  });

  it("offers only free tags that carry payments, the latest first", () => {
    const months: DebtPaymentMonth[] = [
      { month: "2025-01", amount: 30, tags: { Loans: 30 } },
      { month: "2026-01", amount: 120, tags: { Mortgage: 100, "Car Loan": 20 } },
    ];
    expect(untrackedPayments(months, ["Debt", "Loans", "Mortgage"])).toEqual([
      { tag: "Mortgage", total: 100, months: 1, lastMonth: "2026-01" },
      { tag: "Loans", total: 30, months: 1, lastMonth: "2025-01" },
    ]);
  });
});

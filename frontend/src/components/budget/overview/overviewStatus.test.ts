import { describe, expect, it } from "vitest";
import type { BudgetOverview } from "../../../services/api";
import { monthStatus } from "./overviewStatus";

const base: BudgetOverview = {
  year: 2026,
  month: 11,
  is_current_month: true,
  days_in_month: 30,
  days_elapsed: 10,
  days_left: 20,
  monthly_budget: 10_000,
  monthly_spent: 4_000,
  fixed_spent: 1_000,
  fixed_charge_count: 2,
  variable_spent: 3_000,
  committed_remaining: 1_000,
  free_to_spend: 5_000,
  variable_per_day: 300,
  projected: 9_000,
  charges_due: [],
  projects_month_spent: 0,
  yearly_month_spent: 0,
  total_out: 4_000,
  long_envelopes: [],
};

describe("monthStatus", () => {
  it("leads a live month with what is free, and a per-day figure", () => {
    expect(monthStatus(base)).toMatchObject({
      kind: "free",
      amount: 5_000,
      delta: 1_000,
      spentPercent: 40,
      perDay: 250,
    });
  });

  it("drops the per-day figure on the last day, where it repeats the total", () => {
    expect(monthStatus({ ...base, days_left: 1 }).perDay).toBeNull();
  });

  it("turns to the overspend when the projection passes the budget", () => {
    expect(monthStatus({ ...base, projected: 11_500 })).toMatchObject({
      kind: "over",
      amount: 1_500,
    });
  });

  it("reports the larger shortfall when free money is already negative", () => {
    expect(
      monthStatus({ ...base, free_to_spend: -2_000, projected: 10_500 }),
    ).toMatchObject({ kind: "over", amount: 2_000 });
  });

  it("reads a settled month as closed under or over its budget", () => {
    const closed = { ...base, is_current_month: false, projected: null, days_elapsed: 30 };
    expect(monthStatus(closed)).toMatchObject({ kind: "closedUnder", amount: 6_000 });
    expect(monthStatus({ ...closed, monthly_spent: 12_000 })).toMatchObject({
      kind: "closedOver",
      amount: 2_000,
      spentPercent: 120,
    });
  });

  it("does not call a month that has not begun closed", () => {
    expect(
      monthStatus({ ...base, is_current_month: false, projected: null, days_elapsed: 0 }),
    ).toMatchObject({ kind: "notStarted", amount: 10_000 });
  });

  it("has nothing to judge against without a budget", () => {
    expect(monthStatus({ ...base, monthly_budget: 0 })).toMatchObject({
      kind: "noBudget",
      amount: 4_000,
      spentPercent: 0,
    });
  });
});

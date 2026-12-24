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
  it("leads a live month with budget minus what was spent", () => {
    expect(monthStatus(base)).toMatchObject({
      kind: "left",
      amount: 6_000,
      delta: 1_000,
    });
  });

  it("keeps a projected overspend out of the headline figure", () => {
    expect(monthStatus({ ...base, projected: 11_500 })).toMatchObject({
      kind: "headingOver",
      amount: 6_000,
      delta: -1_500,
    });
  });

  it("still shows what is left when unpaid bills exceed it", () => {
    expect(
      monthStatus({ ...base, monthly_spent: 9_500, free_to_spend: -500, projected: 10_500 }),
    ).toMatchObject({ kind: "headingOver", amount: 500 });
  });

  it("reports only the overspend that already happened", () => {
    expect(
      monthStatus({ ...base, monthly_spent: 10_400, free_to_spend: -1_400, projected: 13_000 }),
    ).toMatchObject({ kind: "over", amount: 400, delta: -3_000 });
  });

  it("reads a settled month as closed under or over its budget", () => {
    const closed = { ...base, is_current_month: false, projected: null, days_elapsed: 30 };
    expect(monthStatus(closed)).toMatchObject({ kind: "closedUnder", amount: 6_000 });
    expect(monthStatus({ ...closed, monthly_spent: 12_000 })).toMatchObject({
      kind: "closedOver",
      amount: 2_000,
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
    });
  });
});

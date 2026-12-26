import { describe, it, expect } from "vitest";
import { applyDecisions, applyPriceDecision } from "./recurringOptimistic";
import type { RecurringItem, RecurringSummary } from "../../services/api";
import { makeRecurringItem } from "../../mocks/fixtures";

/**
 * The card shows a verdict from this arithmetic before the server confirms
 * it, so anything it gets wrong is visible to the user until the refetch
 * lands. These pin it against what ``RecurringService.get_recurring`` would
 * have answered.
 */

const item = (overrides: Partial<RecurringItem> = {}) =>
  makeRecurringItem({ normalized: "netflix", ...overrides });

function summary(
  items: RecurringItem[],
  overrides: Partial<RecurringSummary> = {},
): RecurringSummary {
  return {
    items,
    total_monthly: 0,
    pending_monthly: 0,
    pending_count: items.length,
    confirmed_count: 0,
    dismissed_count: 0,
    ...overrides,
  };
}

describe("applyDecisions", () => {
  it("moves a confirmed charge's cost out of pending and into the total", () => {
    const before = summary([item(), item({ normalized: "spotify", monthly_equivalent: 20 })], {
      pending_monthly: 65,
    });

    const after = applyDecisions(
      before,
      [{ normalized: "netflix", decision: "confirmed" }],
      false,
    );

    expect(after.total_monthly).toBe(45);
    expect(after.pending_monthly).toBe(20);
    expect(after.confirmed_count).toBe(1);
    expect(after.pending_count).toBe(1);
  });

  it("leaves the summary it was given untouched", () => {
    const before = summary([item()]);

    applyDecisions(before, [{ normalized: "netflix", decision: "confirmed" }], false);

    expect(before.items[0].confirmation).toBe("pending");
    expect(before.total_monthly).toBe(0);
  });

  it("drops a dismissal from a list that does not carry dismissed items", () => {
    const before = summary([item()]);

    const after = applyDecisions(
      before,
      [{ normalized: "netflix", decision: "dismissed" }],
      false,
    );

    expect(after.items).toEqual([]);
    expect(after.dismissed_count).toBe(1);
  });

  it("keeps a dismissal listed when the summary asked for them", () => {
    const before = summary([item()]);

    const after = applyDecisions(
      before,
      [{ normalized: "netflix", decision: "dismissed" }],
      true,
    );

    expect(after.items[0].confirmation).toBe("dismissed");
    expect(after.dismissed_count).toBe(1);
  });

  it("counts a restored dismissal back down", () => {
    const before = summary([item({ confirmation: "dismissed" })], {
      dismissed_count: 1,
      pending_count: 0,
    });

    const after = applyDecisions(
      before,
      [{ normalized: "netflix", decision: "pending" }],
      true,
    );

    expect(after.dismissed_count).toBe(0);
    expect(after.pending_count).toBe(1);
  });

  it("never counts an ended charge into either total", () => {
    const before = summary([item({ status: "ended" })]);

    const after = applyDecisions(
      before,
      [{ normalized: "netflix", decision: "confirmed" }],
      false,
    );

    expect(after.total_monthly).toBe(0);
    expect(after.confirmed_count).toBe(1);
  });

  it("applies a whole batch, as 'confirm all' sends it", () => {
    const before = summary([
      item(),
      item({ normalized: "spotify", monthly_equivalent: 20 }),
      item({ normalized: "gym", monthly_equivalent: 199 }),
    ]);

    const after = applyDecisions(
      before,
      [
        { normalized: "netflix", decision: "confirmed" },
        { normalized: "spotify", decision: "confirmed" },
        { normalized: "gym", decision: "confirmed" },
      ],
      false,
    );

    expect(after.total_monthly).toBe(264);
    expect(after.pending_count).toBe(0);
  });

  it("ignores a verdict for a charge this summary never listed", () => {
    const before = summary([item()]);

    const after = applyDecisions(
      before,
      [{ normalized: "not here", decision: "confirmed" }],
      false,
    );

    expect(after.items).toHaveLength(1);
    expect(after.items[0].confirmation).toBe("pending");
    expect(after.dismissed_count).toBe(0);
  });
});

describe("paybacks", () => {
  it("count in the monthly total but not in what is waiting for review", () => {
    const rent = item({ normalized: "rent", monthly_equivalent: 100 });
    const back = item({ normalized: "mate @back", monthly_equivalent: -40, is_payback: true });
    expect(applyDecisions(summary([rent, back]), [], false).pending_monthly).toBe(100);
    const confirmed = applyDecisions(
      summary([rent, back]),
      [
        { normalized: "rent", decision: "confirmed" },
        { normalized: "mate @back", decision: "confirmed" },
      ],
      false,
    );
    expect(confirmed.total_monthly).toBe(60);
  });
});

describe("applyPriceDecision", () => {
  const repriced = item({
    confirmation: "confirmed",
    status: "price_changed",
    amount: 40,
    monthly_equivalent: 40,
    previous_amount: 40,
    last_amount: 70,
    price_change: 30,
    needs_price_answer: true,
  });
  const answer = { normalized: "netflix", charge_date: "2026-09-01", amount: 70, previous_amount: 40 };

  it("moves the charge and the total to an accepted price", () => {
    const after = applyPriceDecision(
      summary([repriced]),
      { ...answer, decision: "new_price" },
      false,
    );
    expect(after.items[0]).toMatchObject({
      amount: 70,
      status: "active",
      needs_price_answer: false,
    });
    expect(after.total_monthly).toBe(70);
  });

  it("keeps the previous price for a one-off", () => {
    const after = applyPriceDecision(
      summary([{ ...repriced, amount: 70, monthly_equivalent: 70 }]),
      { ...answer, decision: "one_off" },
      false,
    );
    expect(after.items[0].amount).toBe(40);
    expect(after.total_monthly).toBe(40);
  });
});

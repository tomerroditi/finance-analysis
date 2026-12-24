import type { BudgetOverview } from "../../../services/api";

/** How the month reads at a glance — what the hero card leads with. */
export interface MonthStatus {
  /**
   * `left` — a live month with budget left and on course to keep some;
   * `headingOver` — budget still left today, but unpaid bills or the current
   * pace will pass it; `over` — already spent past the budget; `closedUnder` / `closedOver` — a settled
   * month; `notStarted` — a month the server's calendar has not reached, which
   * has a budget and nothing to say about how it went; `noBudget` — nothing
   * to measure against.
   */
  kind: "left" | "headingOver" | "over" | "closedUnder" | "closedOver" | "notStarted" | "noBudget";
  /** The headline figure, always positive: what has happened, never a forecast. */
  amount: number;
  /** Budget minus the projected (or final) spend. Negative is an overspend. */
  delta: number;
}

/**
 * Reduce a month's overview to the one thing the page says first.
 *
 * A live month leads with where it stands today: budget minus what was actually
 * spent. Where it is heading (`delta`, unpaid bills) only picks the kind, so a
 * projected overspend is never stated as one that already happened. A settled
 * month leads with how far under or over it closed.
 */
export function monthStatus(overview: BudgetOverview): MonthStatus {
  const {
    is_current_month: isCurrent,
    monthly_budget: budget,
    monthly_spent: spent,
    free_to_spend: free,
    projected,
  } = overview;

  const delta = budget - (projected ?? spent);

  if (budget <= 0) {
    return { kind: "noBudget", amount: Math.max(spent, 0), delta };
  }
  // The server reports no elapsed days only for a month ahead of its own
  // calendar. That is not a month that "closed under budget": nothing has
  // been judged yet. It is also what the first hours of a new month look like
  // from a timezone ahead of a UTC server.
  if (!isCurrent && overview.days_elapsed === 0) {
    return { kind: "notStarted", amount: budget, delta };
  }
  if (!isCurrent) {
    return {
      kind: delta < 0 ? "closedOver" : "closedUnder",
      amount: Math.abs(delta),
      delta,
    };
  }
  const left = budget - spent;
  if (left < 0) {
    return { kind: "over", amount: -left, delta };
  }
  return {
    kind: free < 0 || delta < 0 ? "headingOver" : "left",
    amount: left,
    delta,
  };
}

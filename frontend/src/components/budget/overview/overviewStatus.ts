import type { BudgetOverview } from "../../../services/api";

/** How the month reads at a glance — what the hero card leads with. */
export interface MonthStatus {
  /**
   * `left` — a live month with budget left; `billsExceedLeft` — budget still
   * left, but less than the confirmed bills yet to be charged; `over` — already
   * spent past the budget; `closedUnder` / `closedOver` — a settled month;
   * `notStarted` — a month the server's calendar has not reached, which has a
   * budget and nothing to say about how it went; `noBudget` — nothing to
   * measure against.
   */
  kind:
    | "left"
    | "billsExceedLeft"
    | "over"
    | "closedUnder"
    | "closedOver"
    | "notStarted"
    | "noBudget";
  /** The headline figure, always positive: what has happened, never a forecast. */
  amount: number;
}

/**
 * Reduce a month's overview to the one thing the page says first: budget minus
 * what was actually spent. No month-end projection from the daily rate — a
 * month is not spent evenly, so that guess was usually far off.
 */
export function monthStatus(overview: BudgetOverview): MonthStatus {
  const {
    is_current_month: isCurrent,
    monthly_budget: budget,
    monthly_spent: spent,
    free_to_spend: free,
  } = overview;

  if (budget <= 0) {
    return { kind: "noBudget", amount: Math.max(spent, 0) };
  }
  // The server reports no elapsed days only for a month ahead of its own
  // calendar. That is not a month that "closed under budget": nothing has
  // been judged yet. It is also what the first hours of a new month look like
  // from a timezone ahead of a UTC server.
  if (!isCurrent && overview.days_elapsed === 0) {
    return { kind: "notStarted", amount: budget };
  }
  const left = budget - spent;
  if (!isCurrent) {
    return { kind: left < 0 ? "closedOver" : "closedUnder", amount: Math.abs(left) };
  }
  if (left < 0) {
    return { kind: "over", amount: -left };
  }
  return { kind: free < 0 ? "billsExceedLeft" : "left", amount: left };
}

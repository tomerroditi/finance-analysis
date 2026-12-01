import type { BudgetOverview } from "../../../services/api";

/** How the month reads at a glance — what the hero card leads with. */
export interface MonthStatus {
  /**
   * `free` — a live month with room left; `over` — a live month already past
   * its budget or heading there; `closedUnder` / `closedOver` — a settled
   * month; `notStarted` — a month the server's calendar has not reached, which
   * has a budget and nothing to say about how it went; `noBudget` — nothing
   * to measure against.
   */
  kind: "free" | "over" | "closedUnder" | "closedOver" | "notStarted" | "noBudget";
  /** The headline figure, always positive. */
  amount: number;
  /** Budget minus the projected (or final) spend. Negative is an overspend. */
  delta: number;
  /** Share of the monthly budget already spent, 0 when there is no budget. */
  spentPercent: number;
  /** What each remaining day can carry, or `null` when a per-day figure says nothing. */
  perDay: number | null;
}

/**
 * Reduce a month's overview to the one thing the page says first.
 *
 * A live month leads with what is still free after commitments — the figure
 * the user can act on — and turns to the overspend once that is gone or the
 * projection lands past the budget. A settled month leads with how far under
 * or over it closed. The per-day figure is dropped on the last days of a
 * month, where it only repeats the total.
 */
export function monthStatus(overview: BudgetOverview): MonthStatus {
  const {
    is_current_month: isCurrent,
    monthly_budget: budget,
    monthly_spent: spent,
    free_to_spend: free,
    projected,
    days_left: daysLeft,
  } = overview;

  const delta = budget - (projected ?? spent);
  const spentPercent =
    budget > 0 ? Math.round((Math.max(spent, 0) / budget) * 100) : 0;

  if (budget <= 0) {
    return { kind: "noBudget", amount: Math.max(spent, 0), delta, spentPercent, perDay: null };
  }
  // The server reports no elapsed days only for a month ahead of its own
  // calendar. That is not a month that "closed under budget": nothing has
  // been judged yet. It is also what the first hours of a new month look like
  // from a timezone ahead of a UTC server.
  if (!isCurrent && overview.days_elapsed === 0) {
    return { kind: "notStarted", amount: budget, delta, spentPercent, perDay: null };
  }
  if (!isCurrent) {
    return {
      kind: delta < 0 ? "closedOver" : "closedUnder",
      amount: Math.abs(delta),
      delta,
      spentPercent,
      perDay: null,
    };
  }
  if (free < 0 || delta < 0) {
    return {
      kind: "over",
      amount: Math.abs(Math.min(free, delta)),
      delta,
      spentPercent,
      perDay: null,
    };
  }
  return {
    kind: "free",
    amount: free,
    delta,
    spentPercent,
    perDay: daysLeft >= 2 ? free / daysLeft : null,
  };
}

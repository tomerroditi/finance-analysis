import type { RecurringItem, SavingsGoal } from "../services/api";
import type { Transaction } from "../types/transaction";

/** Whole rows for tests that only care about a field or two of them. */

export function makeGoal(overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  return {
    id: 1,
    name: "Vacation",
    target_amount: 10000,
    priority: 0,
    monthly_amount: null,
    start_month: "2026-01",
    target_date: null,
    contribution_category: null,
    contribution_tags: null,
    utilization_category: null,
    utilization_tags: null,
    status: "active",
    closed_month: null,
    notes: null,
    added: 2500,
    income: 0,
    spent: 0,
    saved: 2500,
    balance: 2500,
    available: 2500,
    owed: 0,
    remaining: 7500,
    progress_pct: 25,
    is_achieved: false,
    is_closed: false,
    months_remaining: null,
    monthly_needed: null,
    is_past_due: false,
    added_this_month: 0,
    suggested_this_month: 0,
    entries: [],
    ...overrides,
  };
}

export function makeRecurringItem(overrides: Partial<RecurringItem> = {}): RecurringItem {
  return {
    label: "NETFLIX.COM",
    normalized: "netflix com",
    amount: 45,
    last_amount: 45,
    previous_amount: 45,
    needs_price_answer: false,
    is_payback: false,
    cadence: "monthly",
    period_days: 30,
    monthly_equivalent: 45,
    occurrences: 6,
    category: "Entertainment",
    first_date: "2026-03-01",
    last_date: "2026-09-01",
    next_expected_date: "2026-10-01",
    status: "active",
    price_change: 0,
    confirmation: "pending",
    confidence: 0.9,
    amount_kind: "fixed",
    ...overrides,
  };
}

export const makeTransaction = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 1,
  unique_id: "1",
  amount: -100,
  date: "2026-01-15",
  description: "Test transaction",
  category: "Food",
  tag: "Groceries",
  provider: "Leumi",
  account_name: "Main",
  source: "bank_transactions",
  ...overrides,
});

import type { BudgetLongRule } from "../../../services/api";

/**
 * Pure helpers for yearly and project rules.
 *
 * Kept out of the component file so they can be imported without dragging a
 * component along, and so the arithmetic can be tested directly.
 */

/**
 * Bar colour by how full the rule is. Matches BudgetLedgerRow's thresholds,
 * and reads the money rather than the rounded percent: a rule a few shekels
 * over its budget is over it, whatever "100%" says.
 */
export function ruleColor(rule: BudgetLongRule): string {
  const share = shareOf(rule);
  if (share > 1) return "bg-rose-500";
  if (share > 0.9) return "bg-amber-500";
  return "bg-emerald-500";
}

/** Text colour for the same thresholds. */
export function ruleTextColor(rule: BudgetLongRule): string {
  const share = shareOf(rule);
  if (share > 1) return "text-rose-400";
  if (share > 0.9) return "text-amber-400";
  return "text-[var(--text-default)]";
}

/**
 * Share of a rule consumed.
 *
 * Spend is clamped at zero first: refunds can push a rule's net negative,
 * and a negative fill would read as a bar running backwards. A rule with no
 * budget at all is either untouched (0%) or entirely unbudgeted spend (100%) —
 * the same treatment the monthly ledger applies to a zero-budget rule.
 */
function shareOf(rule: BudgetLongRule): number {
  if (rule.budget <= 0) return rule.spent > 0 ? 1 : 0;
  return Math.max(rule.spent, 0) / rule.budget;
}

/** {@link shareOf} as the whole percent that is shown. */
export function percentOf(rule: BudgetLongRule): number {
  return Math.round(shareOf(rule) * 100);
}

/** Rules ranked by how full they are, so the ones in trouble come first. */
export function rankRules(
  rules: BudgetLongRule[],
): BudgetLongRule[] {
  return [...rules].sort((a, b) => percentOf(b) - percentOf(a));
}

/** A monthly rule at or past the attention threshold. */
export interface MonthlyAlert {
  rule_id: number | string;
  name: string;
  amount: number;
  spent: number;
  percentage: number;
}

interface MonthlyRuleEntry {
  rule: { id: number | string; name: string; category: string; amount: number };
  current_amount: number;
}

/**
 * The month's monthly rules at or past `threshold` of their budget, fullest
 * first — `MonthlyBudgetService.get_alerts`, read off the month's analysis
 * the Overview already holds instead of asking the server a second time.
 * Total Budget (a roll-up) and Other Expenses (no budget of its own) are
 * left out, as is any rule with no positive budget.
 */
export function monthlyAlerts(
  entries: readonly MonthlyRuleEntry[],
  threshold: number,
): MonthlyAlert[] {
  return entries
    .filter(
      (entry) =>
        entry.rule.category !== "Total Budget" &&
        entry.rule.category !== "Other Expenses" &&
        (entry.rule.amount ?? 0) > 0,
    )
    .map((entry) => ({
      rule_id: entry.rule.id,
      name: entry.rule.name,
      amount: entry.rule.amount,
      spent: entry.current_amount || 0,
      percentage: (entry.current_amount || 0) / entry.rule.amount,
    }))
    .filter((alert) => alert.percentage >= threshold)
    .sort((a, b) => b.percentage - a.percentage);
}

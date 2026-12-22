import { isTotalBudget } from "../../budget/monthTransactions";
import type { BudgetRule } from "./types";

export interface AnalysisEntry {
  rule: { id: number; name: string; category: string; amount: number };
  current_amount: number;
}

export interface NormalizedAnalysis {
  rules: BudgetRule[];
  totalBudget: number;
  totalSpent: number;
}

/**
 * Fold a monthly or project analysis payload into what the card renders.
 *
 * Both carry a synthetic "Total Budget" row that supplies the totals and must
 * not appear as a tile. Yearly analysis has no such row and does not use this —
 * its totals come from the server's roll-up instead.
 *
 * Matched with the Budget page's `isTotalBudget`: a monthly total by its
 * category, so one the user renamed is still the total, and a project's by its
 * name, because its category is the project's own.
 */
export function normalizeAnalysis(
  entries: AnalysisEntry[],
  spentFallback?: number,
): NormalizedAnalysis {
  const rules: BudgetRule[] = entries.map((item) => ({
    id: item.rule.id,
    name: item.rule.name,
    category: item.rule.category,
    budget_amount: item.rule.amount,
    spent_amount: item.current_amount,
  }));
  const totalRule = rules.find(isTotalBudget);
  return {
    rules: rules
      .filter((r) => !isTotalBudget(r))
      .sort((a, b) => b.spent_amount - a.spent_amount),
    totalBudget:
      totalRule?.budget_amount ?? rules.reduce((sum, r) => sum + r.budget_amount, 0),
    totalSpent:
      totalRule?.spent_amount ??
      spentFallback ??
      rules.reduce((sum, r) => sum + r.spent_amount, 0),
  };
}

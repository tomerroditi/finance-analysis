import { useState } from "react";

export type RuleSortMode = "percent" | "amount" | "name";

export const SORT_MODES: RuleSortMode[] = ["percent", "amount", "name"];
const STORAGE_KEY = "fad_budget_rule_sort";
const OTHER_EXPENSES = "Other Expenses";

interface SortableRule {
  rule: { name: string; category?: string; amount: number };
  current_amount: number;
}

function readStoredMode(): RuleSortMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return SORT_MODES.includes(stored as RuleSortMode) ? (stored as RuleSortMode) : "percent";
  } catch {
    return "percent";
  }
}

/** The monthly ledger's sort order, remembered per browser. */
export function useRuleSort(): [RuleSortMode, (mode: RuleSortMode) => void] {
  const [mode, setMode] = useState<RuleSortMode>(readStoredMode);
  const update = (next: RuleSortMode) => {
    setMode(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable (private window): the choice lasts this visit.
    }
  };
  return [mode, update];
}

/** Whether an entry is the leftover under every rule rather than a rule of its own. */
export const isOtherExpenses = (item: { rule: { category?: string } }): boolean =>
  item.rule.category === OTHER_EXPENSES;

/** Share of the limit spent; net refunds count as nothing spent. */
function usedShare(item: SortableRule): number {
  const spent = Math.max(item.current_amount || 0, 0);
  if (item.rule.amount > 0) return spent / item.rule.amount;
  return spent > 0 ? Number.POSITIVE_INFINITY : 0;
}

/**
 * Rules in the chosen order — fullest first, biggest spend first, or by name.
 * Other Expenses is the leftover under every rule, not a rule of its own, so
 * it stays at the bottom whatever the order.
 */
export function sortRules<T extends SortableRule>(items: T[], mode: RuleSortMode): T[] {
  const compare = (a: T, b: T): number => {
    if (mode === "name") return a.rule.name.localeCompare(b.rule.name);
    const diff =
      mode === "percent"
        ? usedShare(b) - usedShare(a)
        : Math.max(b.current_amount, 0) - Math.max(a.current_amount, 0);
    return diff || a.rule.name.localeCompare(b.rule.name);
  };
  return [
    ...items.filter((item) => !isOtherExpenses(item)).sort(compare),
    ...items.filter(isOtherExpenses),
  ];
}


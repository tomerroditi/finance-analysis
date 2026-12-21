import {
  useState,
  useMemo,
  useCallback,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Transaction } from "../types/transaction";
import type { TaggingRule } from "../services/api";
import { isWithoutRule } from "../utils/taggingRuleEval";

/** Which side of zero a row sits on: money out, money in, or either. */
export type AmountDirection = "all" | "expense" | "income";

export interface TransactionFilterState {
  filterText: string;
  onlyUntagged: boolean;
  onlyWithoutRule: boolean;
  selectedAccounts: string[];
  /** Expenses only, income only, or both. */
  direction: AmountDirection;
  /**
   * Bounds on the amount's *size*, whatever its sign: 200–400 matches a
   * ₪300 expense and a ₪300 refund alike. `direction` is what picks a side.
   */
  amountMin: number | null;
  amountMax: number | null;
  dateStart: string | null;
  dateEnd: string | null;
  selectedCategories: string[];
  selectedTags: string[];
}

export interface FilterOptions {
  accounts: string[];
  categories: string[];
  tags: string[];
}

export const DEFAULT_FILTERS: TransactionFilterState = {
  filterText: "",
  onlyUntagged: false,
  onlyWithoutRule: false,
  selectedAccounts: [],
  direction: "all",
  amountMin: null,
  amountMax: null,
  dateStart: null,
  dateEnd: null,
  selectedCategories: [],
  selectedTags: [],
};

const getDescription = (tx: Transaction): string => {
  return tx.description || tx.desc || "";
};

const buildAccountLabel = (tx: Transaction): string => {
  const provider = tx.provider || (tx.source?.includes("cash") ? "Cash" : "Manual");
  const account = tx.account_name || "";
  return `${provider} - ${account}`;
};

/**
 * Client-side filter state and the filtered list for a transactions table.
 *
 * `rules` feeds the "without rule" filter; until it is defined that filter
 * passes every row, since an empty list would read as "no rules at all" and
 * flag everything while the rules are still loading.
 *
 * `state` lets the caller hold the filters (`useEntryState`, so a refresh and
 * Back keep them); without it they live in this hook.
 */
export function useTransactionFilters(
  transactions: Transaction[],
  rules?: TaggingRule[],
  state?: [TransactionFilterState, Dispatch<SetStateAction<TransactionFilterState>>],
) {
  const own = useState<TransactionFilterState>(DEFAULT_FILTERS);
  const [filters, setFilters] = state ?? own;

  const options = useMemo<FilterOptions>(() => {
    const accountSet = new Set<string>();
    const categorySet = new Set<string>();
    const tagsByCategory = new Map<string, Set<string>>();

    for (const tx of transactions) {
      accountSet.add(buildAccountLabel(tx));

      if (tx.category && tx.category !== "-") {
        categorySet.add(tx.category);
      }
      if (tx.tag && tx.tag !== "-") {
        const cat = tx.category || "";
        if (!tagsByCategory.has(cat)) tagsByCategory.set(cat, new Set());
        tagsByCategory.get(cat)!.add(tx.tag);
      }
    }

    let tags: string[];
    if (filters.selectedCategories.length > 0) {
      const tagSet = new Set<string>();
      for (const cat of filters.selectedCategories) {
        tagsByCategory.get(cat)?.forEach((t) => tagSet.add(t));
      }
      tags = Array.from(tagSet).sort();
    } else {
      const allTagSet = new Set<string>();
      tagsByCategory.forEach((tagSet) => tagSet.forEach((t) => allTagSet.add(t)));
      tags = Array.from(allTagSet).sort();
    }

    return {
      accounts: Array.from(accountSet).sort(),
      categories: Array.from(categorySet).sort(),
      tags,
    };
  }, [transactions, filters.selectedCategories]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.onlyUntagged) count++;
    if (filters.onlyWithoutRule) count++;
    if (filters.selectedAccounts.length > 0) count++;
    if (filters.direction !== "all") count++;
    if (filters.amountMin !== null) count++;
    if (filters.amountMax !== null) count++;
    if (filters.dateStart !== null) count++;
    if (filters.dateEnd !== null) count++;
    if (filters.selectedCategories.length > 0) count++;
    if (filters.selectedTags.length > 0) count++;
    return count;
  }, [filters]);

  const filteredTransactions = useMemo(() => {
    let result = transactions;

    if (filters.onlyUntagged) {
      result = result.filter((tx) => !tx.tag || tx.tag === "-");
    }

    if (filters.onlyWithoutRule && rules) {
      result = result.filter((tx) => isWithoutRule(rules, tx));
    }

    if (filters.filterText.trim()) {
      const lower = filters.filterText.toLowerCase();
      result = result.filter(
        (tx) =>
          getDescription(tx).toLowerCase().includes(lower) ||
          (tx.category ?? "").toLowerCase().includes(lower) ||
          (tx.tag ?? "").toLowerCase().includes(lower) ||
          (tx.provider ?? "").toLowerCase().includes(lower) ||
          (tx.account_name ?? "").toLowerCase().includes(lower) ||
          (tx.note ?? "").toLowerCase().includes(lower),
      );
    }

    if (filters.selectedAccounts.length > 0) {
      result = result.filter((tx) =>
        filters.selectedAccounts.includes(buildAccountLabel(tx)),
      );
    }

    if (filters.direction === "expense") {
      result = result.filter((tx) => tx.amount < 0);
    } else if (filters.direction === "income") {
      result = result.filter((tx) => tx.amount > 0);
    }

    // Size, not sign: a typed minus is read as its magnitude, so "-200" and
    // "200" ask for the same thing.
    if (filters.amountMin !== null) {
      const min = Math.abs(filters.amountMin);
      result = result.filter((tx) => Math.abs(tx.amount) >= min);
    }
    if (filters.amountMax !== null) {
      const max = Math.abs(filters.amountMax);
      result = result.filter((tx) => Math.abs(tx.amount) <= max);
    }

    if (filters.dateStart) {
      result = result.filter((tx) => tx.date >= filters.dateStart!);
    }
    if (filters.dateEnd) {
      result = result.filter((tx) => tx.date <= filters.dateEnd!);
    }

    if (filters.selectedCategories.length > 0) {
      result = result.filter((tx) =>
        filters.selectedCategories.includes(tx.category || ""),
      );
    }

    if (filters.selectedTags.length > 0) {
      result = result.filter((tx) =>
        filters.selectedTags.includes(tx.tag || ""),
      );
    }

    return result;
  }, [transactions, filters, rules]);

  const updateFilters = useCallback(
    (updates: Partial<TransactionFilterState>) => {
      setFilters((prev) => {
        const next = { ...prev, ...updates };
        // Clear selected tags that are no longer valid when categories change
        if (updates.selectedCategories !== undefined && next.selectedTags.length > 0) {
          const validCategories = updates.selectedCategories;
          if (validCategories.length > 0) {
            // We'll let the tags stay - they get filtered in the options derivation
            // and the user can see they have stale selections
          }
        }
        return next;
      });
    },
    [setFilters],
  );

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
  }, [setFilters]);

  return {
    filters,
    options,
    activeFilterCount,
    filteredTransactions,
    updateFilters,
    resetFilters,
  };
}

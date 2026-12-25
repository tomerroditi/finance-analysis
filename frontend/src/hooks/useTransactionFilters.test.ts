import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTransactionFilters } from "./useTransactionFilters";
import type { Transaction } from "../types/transaction";
import type { TaggingRule } from "../services/api";

const makeTx = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 1,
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

const sampleTransactions: Transaction[] = [
  makeTx({ id: 1, description: "Supermarket", category: "Food", tag: "Groceries", amount: -200, date: "2026-01-10" }),
  makeTx({ id: 2, description: "Bus fare", category: "Transport", tag: "Public Transport", amount: -15, date: "2026-01-12" }),
  makeTx({ id: 3, description: "Salary deposit", category: "Salary", tag: "-", amount: 8000, date: "2026-01-01" }),
  makeTx({ id: 4, description: "Restaurant dinner", category: "Food", tag: "Restaurants", amount: -150, date: "2026-01-20" }),
  makeTx({ id: 5, description: "Fuel", category: "Transport", tag: "Fuel", amount: -300, date: "2026-02-01", provider: "Hapoalim", account_name: "Savings" }),
];

describe("useTransactionFilters", () => {
  describe("initial state", () => {
    it("returns all transactions unfiltered", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      expect(result.current.filteredTransactions).toHaveLength(5);
    });

    it("has zero active filters", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      expect(result.current.activeFilterCount).toBe(0);
    });

    it("derives unique accounts from transactions", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      expect(result.current.options.accounts).toContain("Leumi - Main");
      expect(result.current.options.accounts).toContain("Hapoalim - Savings");
    });

    it("derives unique categories", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      expect(result.current.options.categories).toEqual(
        expect.arrayContaining(["Food", "Transport", "Salary"]),
      );
    });

    it("derives tags from all categories", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      expect(result.current.options.tags).toEqual(
        expect.arrayContaining(["Groceries", "Restaurants", "Public Transport", "Fuel"]),
      );
    });
  });

  describe("text filter", () => {
    it("filters by description", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ filterText: "supermarket" }));
      expect(result.current.filteredTransactions).toHaveLength(1);
      expect(result.current.filteredTransactions[0].description).toBe("Supermarket");
    });

    it("filters by category text", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ filterText: "transport" }));
      expect(result.current.filteredTransactions).toHaveLength(2);
    });

    it("is case-insensitive", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ filterText: "SALARY" }));
      expect(result.current.filteredTransactions).toHaveLength(1);
    });

    it("finds a transaction by its note", () => {
      const noted = [
        ...sampleTransactions,
        { ...sampleTransactions[0], unique_id: "noted", note: "Dana's birthday gift" },
      ];
      const { result } = renderHook(() => useTransactionFilters(noted));
      act(() => result.current.updateFilters({ filterText: "birthday" }));
      expect(result.current.filteredTransactions.map((tx) => tx.unique_id)).toEqual(["noted"]);
    });
  });

  describe("onlyUntagged filter", () => {
    it("keeps the rows the sidebar counts: those with no category, tag or not", () => {
      const rows = [
        ...sampleTransactions,
        makeTx({ id: 6, category: undefined, tag: undefined }),
        makeTx({ id: 7, category: "Food", tag: undefined }),
        makeTx({ id: 8, category: undefined, tag: undefined, type: "split_parent" }),
      ];
      const { result } = renderHook(() => useTransactionFilters(rows));
      act(() => result.current.updateFilters({ onlyUntagged: true }));
      expect(result.current.filteredTransactions.map((tx) => tx.id)).toEqual([6]);
    });

    it("increments active filter count", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ onlyUntagged: true }));
      expect(result.current.activeFilterCount).toBe(1);
    });
  });

  describe("onlyWithoutRule filter", () => {
    const fuelRule = {
      id: 1,
      name: "Fuel",
      category: "Transport",
      tag: "Fuel",
      conditions: { type: "CONDITION", field: "description", operator: "contains", value: "fuel" },
    } as TaggingRule;
    const withCash = [
      ...sampleTransactions,
      makeTx({ id: 6, description: "Allowance", source: "cash_transactions" }),
    ];
    const uncategorized = makeTx({ id: 7, description: "Kiosk", category: undefined, tag: undefined });

    it("keeps bank/credit-card rows no rule matches, dropping cash rows", () => {
      const { result } = renderHook(() => useTransactionFilters(withCash, [fuelRule]));
      act(() => result.current.updateFilters({ onlyWithoutRule: true }));
      expect(result.current.filteredTransactions.map((tx) => tx.id)).toEqual([1, 2, 3, 4]);
      expect(result.current.activeFilterCount).toBe(1);
    });

    it("passes every row until the rules load", () => {
      const { result } = renderHook(() => useTransactionFilters(withCash));
      act(() => result.current.updateFilters({ onlyWithoutRule: true }));
      expect(result.current.filteredTransactions).toHaveLength(6);
    });

    it("combines with onlyUntagged", () => {
      const { result } = renderHook(() =>
        useTransactionFilters([...withCash, uncategorized], [fuelRule]),
      );
      act(() => result.current.updateFilters({ onlyWithoutRule: true, onlyUntagged: true }));
      expect(result.current.filteredTransactions.map((tx) => tx.id)).toEqual([7]);
    });
  });

  describe("account filter", () => {
    it("filters by selected accounts", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ selectedAccounts: ["Hapoalim - Savings"] }));
      expect(result.current.filteredTransactions).toHaveLength(1);
      expect(result.current.filteredTransactions[0].provider).toBe("Hapoalim");
    });
  });

  describe("amount filter", () => {
    it("matches the minimum by size, whatever the sign", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ amountMin: 200 }));
      // The 200 and 300 expenses and the 8,000 salary; not the 15 or the 150.
      expect(result.current.filteredTransactions.map((tx) => tx.amount).sort((x, y) => x - y)).toEqual([
        -300, -200, 8000,
      ]);
    });

    it("matches the maximum by size, whatever the sign", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ amountMax: 200 }));
      expect(result.current.filteredTransactions).toHaveLength(3);
      expect(result.current.filteredTransactions.every((tx) => Math.abs(tx.amount) <= 200)).toBe(true);
    });

    it("filters by a size range", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ amountMin: 100, amountMax: 200 }));
      expect(result.current.filteredTransactions).toHaveLength(2);
    });

    it("reads a typed minus as its magnitude", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ amountMin: -100, amountMax: -200 }));
      expect(result.current.filteredTransactions).toHaveLength(2);
    });
  });

  describe("direction filter", () => {
    it("keeps expenses only", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ direction: "expense" }));
      expect(result.current.filteredTransactions).toHaveLength(4);
      expect(result.current.filteredTransactions.every((tx) => tx.amount < 0)).toBe(true);
    });

    it("keeps income only", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ direction: "income" }));
      expect(result.current.filteredTransactions.map((tx) => tx.amount)).toEqual([8000]);
    });

    it("combines with a size range, and counts as one active filter", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ direction: "income", amountMin: 100 }));
      expect(result.current.filteredTransactions.map((tx) => tx.amount)).toEqual([8000]);
      expect(result.current.activeFilterCount).toBe(2);
      act(() => result.current.updateFilters({ direction: "expense" }));
      expect(result.current.filteredTransactions).toHaveLength(3);
    });
  });

  describe("date filter", () => {
    it("filters by start date", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ dateStart: "2026-01-15" }));
      expect(result.current.filteredTransactions).toHaveLength(2);
    });

    it("filters by end date", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ dateEnd: "2026-01-12" }));
      expect(result.current.filteredTransactions).toHaveLength(3);
    });
  });

  describe("category filter", () => {
    it("filters by selected categories", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ selectedCategories: ["Food"] }));
      expect(result.current.filteredTransactions).toHaveLength(2);
    });

    it("narrows tag options to selected categories", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ selectedCategories: ["Food"] }));
      expect(result.current.options.tags).toEqual(
        expect.arrayContaining(["Groceries", "Restaurants"]),
      );
      expect(result.current.options.tags).not.toContain("Fuel");
    });
  });

  describe("tag filter", () => {
    it("filters by selected tags", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() => result.current.updateFilters({ selectedTags: ["Groceries"] }));
      expect(result.current.filteredTransactions).toHaveLength(1);
    });
  });

  describe("combined filters", () => {
    it("applies multiple filters together", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() =>
        result.current.updateFilters({
          selectedCategories: ["Food"],
          amountMin: 100,
          amountMax: 200,
        }),
      );
      expect(result.current.filteredTransactions).toHaveLength(2);
    });

    it("counts all active filters", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() =>
        result.current.updateFilters({
          onlyUntagged: true,
          amountMin: 500,
          selectedAccounts: ["Leumi - Main"],
        }),
      );
      expect(result.current.activeFilterCount).toBe(3);
    });
  });

  describe("resetFilters", () => {
    it("clears all filters", () => {
      const { result } = renderHook(() => useTransactionFilters(sampleTransactions));
      act(() =>
        result.current.updateFilters({
          filterText: "test",
          onlyUntagged: true,
          amountMin: 500,
        }),
      );
      expect(result.current.activeFilterCount).toBeGreaterThan(0);

      act(() => result.current.resetFilters());
      expect(result.current.activeFilterCount).toBe(0);
      expect(result.current.filteredTransactions).toHaveLength(5);
    });
  });

  describe("empty transactions", () => {
    it("handles empty array", () => {
      const { result } = renderHook(() => useTransactionFilters([]));
      expect(result.current.filteredTransactions).toHaveLength(0);
      expect(result.current.options.accounts).toHaveLength(0);
      expect(result.current.options.categories).toHaveLength(0);
      expect(result.current.options.tags).toHaveLength(0);
    });
  });
});

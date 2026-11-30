import { describe, it, expect } from "vitest";
import { sortRules } from "./ruleSort";

const item = (name: string, spent: number, limit: number, category = name) => ({
  rule: { name, category, amount: limit },
  current_amount: spent,
});

const rules = [
  item("Groceries", 1600, 2000),
  item("Other Expenses", 900, 500),
  item("Bills", 6700, 5000),
  item("Eating Out", 1200, 1000),
  item("Refunded", -300, 400),
];

const names = (list: { rule: { name: string } }[]) => list.map((entry) => entry.rule.name);

describe("sortRules", () => {
  it("orders by share of the limit used, fullest first", () => {
    expect(names(sortRules(rules, "percent"))).toEqual([
      "Bills",
      "Eating Out",
      "Groceries",
      "Refunded",
      "Other Expenses",
    ]);
  });

  it("orders by amount spent, a net refund counting as nothing", () => {
    expect(names(sortRules(rules, "amount"))).toEqual([
      "Bills",
      "Groceries",
      "Eating Out",
      "Refunded",
      "Other Expenses",
    ]);
  });

  it("orders alphabetically", () => {
    expect(names(sortRules(rules, "name"))).toEqual([
      "Bills",
      "Eating Out",
      "Groceries",
      "Refunded",
      "Other Expenses",
    ]);
  });

  it("keeps Other Expenses last whatever it holds", () => {
    const sorted = sortRules([item("Other Expenses", 99999, 1), item("Zeta", 1, 100)], "percent");
    expect(names(sorted)).toEqual(["Zeta", "Other Expenses"]);
  });

  it("does not reorder the input array", () => {
    const input = [item("B", 1, 10), item("A", 5, 10)];
    sortRules(input, "name");
    expect(names(input)).toEqual(["B", "A"]);
  });
});

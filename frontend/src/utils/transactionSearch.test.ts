import { describe, it, expect } from "vitest";
import { matchesSearch } from "./transactionSearch";
import type { Transaction } from "../types/transaction";

const tx: Transaction = {
  amount: -100,
  date: "2026-10-01",
  description: "WOLT Tel Aviv",
  category: "Food",
  tag: "Delivery",
  provider: "max",
  account_name: "Family card",
  note: "Dinner with Dana",
};

describe("matchesSearch", () => {
  it.each(["wolt", "food", "DELIVERY", "max", "family", "dana", " wolt "])(
    "finds %j in the row's fields",
    (search) => expect(matchesSearch(tx, search)).toBe(true),
  );

  it("matches everything when blank and nothing on an unknown text", () => {
    expect(matchesSearch(tx, "  ")).toBe(true);
    expect(matchesSearch(tx, "zzz")).toBe(false);
  });

  it("copes with rows missing the optional fields", () => {
    expect(matchesSearch({ amount: 1, date: "2026-10-01" }, "wolt")).toBe(false);
  });
});

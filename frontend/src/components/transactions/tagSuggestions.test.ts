import { describe, it, expect } from "vitest";
import { merchantKey, suggestTags } from "./tagSuggestions";
import type { Transaction } from "../../types/transaction";

/**
 * The review queue suggests a category from how the same merchant was tagged
 * before — these pin what counts as "the same merchant" and the ranking.
 */

function tx(description: string, category = "", tag = "", amount = -10): Transaction {
  return { description, category, tag, amount, date: "2026-01-01" };
}

describe("merchantKey", () => {
  it("drops digits, punctuation and case so branch numbers do not split a merchant", () => {
    expect(merchantKey("AM:PM 0423 TLV")).toBe(merchantKey("am:pm 0518 tlv"));
    expect(merchantKey("  Netflix.com  ")).toBe("netflix com");
  });
});

describe("suggestTags", () => {
  it("ranks the pairs the same merchant was tagged with, most used first", () => {
    const history = [
      tx("AROMA 12", "Food", "Coffee"),
      tx("AROMA 14", "Food", "Coffee"),
      tx("AROMA 9", "Food", "Restaurants"),
      tx("PAZ", "Transportation", "Gas"),
      tx("AROMA 3"),
    ];
    expect(suggestTags(tx("Aroma 77"), history)).toEqual([
      { category: "Food", tag: "Coffee", count: 2 },
      { category: "Food", tag: "Restaurants", count: 1 },
    ]);
  });

  it("falls back to merchants sharing the first word only when there is no exact match", () => {
    const history = [tx("SHUFERSAL DEAL", "Food", "Groceries")];
    expect(suggestTags(tx("SHUFERSAL ONLINE"), history)).toEqual([
      { category: "Food", tag: "Groceries", count: 1 },
    ]);
  });

  it("ignores rows on the other side of zero and untagged history", () => {
    const history = [
      tx("ACME", "Salary", "Main", 5000),
      tx("ACME", "Uncategorized"),
    ];
    expect(suggestTags(tx("ACME", "", "", -50), history)).toEqual([]);
  });

  it("returns nothing for a blank description", () => {
    expect(suggestTags(tx(""), [tx("", "Food", "Coffee")])).toEqual([]);
  });
});

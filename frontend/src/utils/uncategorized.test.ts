import { describe, expect, it } from "vitest";
import { isUncategorized } from "./uncategorized";

describe("isUncategorized", () => {
  it.each([
    ["no category", { category: undefined }, true],
    ["an empty category", { category: "" }, true],
    ["the placeholder category", { category: "Uncategorized" }, true],
    ["a category with no tag", { category: "Food" }, false],
    ["a part with no category", { category: undefined, type: "split_child" }, true],
    ["a split parent, which its parts answer for", { category: undefined, type: "split_parent" }, false],
  ])("%s", (_name, tx, expected) => {
    expect(isUncategorized(tx)).toBe(expected);
  });
});

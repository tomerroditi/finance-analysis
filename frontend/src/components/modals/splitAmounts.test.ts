import { describe, expect, it } from "vitest";
import {
  initialHalves,
  parseSplitAmount,
  signedSplitAmount,
  splitTotal,
} from "./splitAmounts";

describe("split dialog amounts", () => {
  it("reads an expense and an income as the same size", () => {
    expect(splitTotal(-250.5)).toBe(250.5);
    expect(splitTotal(250.5)).toBe(250.5);
  });

  it("starts with two parts that add up to the total to the cent", () => {
    expect(initialHalves(100)).toEqual([50, 50]);
    const [first, second] = initialHalves(99.99);
    expect([first, second]).toEqual([50, 49.99]);
    expect(first + second).toBeCloseTo(99.99, 10);
  });

  it("drops a typed minus sign and treats junk as zero", () => {
    expect(parseSplitAmount("-40")).toBe(40);
    expect(parseSplitAmount("40.25")).toBe(40.25);
    expect(parseSplitAmount("")).toBe(0);
    expect(parseSplitAmount("-")).toBe(0);
  });

  it("gives every part the transaction's own sign", () => {
    expect(signedSplitAmount(-250, 100)).toBe(-100);
    expect(signedSplitAmount(250, 100)).toBe(100);
    expect(signedSplitAmount(-250, -100)).toBe(-100);
  });
});

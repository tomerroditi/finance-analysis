import { describe, expect, it } from "vitest";
import {
  initialHalves,
  leftoverFor,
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

  it("fills a part with what the other parts leave", () => {
    expect(leftoverFor(341.44, [100, 170.72], 1)).toBe(241.44);
    expect(leftoverFor(341.44, [100, 0, 41.44], 1)).toBe(200);
    expect(leftoverFor(100, [33.33, 33.33, 0], 2)).toBe(33.34);
  });

  it("leaves nothing to fill once the other parts cover the total", () => {
    expect(leftoverFor(100, [0, 100], 0)).toBe(0);
    expect(leftoverFor(100, [0, 130], 0)).toBe(0);
  });

  it("gives every part the transaction's own sign", () => {
    expect(signedSplitAmount(-250, 100)).toBe(-100);
    expect(signedSplitAmount(250, 100)).toBe(100);
    expect(signedSplitAmount(-250, -100)).toBe(-100);
  });
});

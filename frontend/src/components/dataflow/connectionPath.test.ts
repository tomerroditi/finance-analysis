import { describe, it, expect } from "vitest";
import { connectionPath, type CardBox } from "./connectionPath";

const card = (left: number, top = 0): CardBox => ({ left, right: left + 100, top, height: 40 });

/** The points a path starts and ends at. */
function ends(path: string) {
  const numbers = path.match(/-?[\d.]+/g)!.map(Number);
  return { start: numbers.slice(0, 2), end: numbers.slice(-2) };
}

describe("connectionPath", () => {
  it("leaves by the right edge and enters by the left one, reading left to right", () => {
    expect(ends(connectionPath(card(0), card(200, 60), false))).toEqual({
      start: [98, 20],
      end: [202, 80],
    });
  });

  it("leaves by the left edge and enters by the right one, reading right to left", () => {
    // The next column is to the left of this one.
    expect(ends(connectionPath(card(200), card(0, 60), true))).toEqual({
      start: [202, 20],
      end: [98, 80],
    });
  });

  it("bends inside the gap between the two cards", () => {
    const ltr = connectionPath(card(0), card(300), false).match(/C ([\d.]+) \d+, ([\d.]+)/)!;
    expect(Number(ltr[1])).toBeGreaterThan(98);
    expect(Number(ltr[1])).toBeLessThan(Number(ltr[2]));
    expect(Number(ltr[2])).toBeLessThan(302);
  });
});

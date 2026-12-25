import { describe, it, expect } from "vitest";
import { formatAxisNumber } from "./chartStyle";

describe("formatAxisNumber", () => {
  it("shortens to one decimal without an empty one", () => {
    expect(formatAxisNumber(1_500_000)).toBe("1.5M");
    expect(formatAxisNumber(25_000)).toBe("25K");
    expect(formatAxisNumber(-1_200)).toBe("-1.2K");
    expect(formatAxisNumber(250)).toBe("250");
  });

  it("rolls over to the next unit instead of printing 1000K", () => {
    expect(formatAxisNumber(999.6)).toBe("1K");
    expect(formatAxisNumber(999_960)).toBe("1M");
    expect(formatAxisNumber(-999_960)).toBe("-1M");
  });

  it("puts no minus on what rounds to zero", () => {
    expect(formatAxisNumber(-0.3)).toBe("0");
  });
});

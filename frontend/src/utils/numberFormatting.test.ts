import { describe, it, expect } from "vitest";
import {
  formatAmount,
  formatCurrency,
  formatCompactCurrency,
  formatChange,
  formatPercentChange,
  formatShortAmount,
  formatShortCurrency,
  parseAmountInput,
} from "./numberFormatting";

// LRI ... PDI envelope + NBSP between digits and ₪.
const LRI = "⁦";
const PDI = "⁩";
const NBSP = " ";
const wrap = (inner: string) => `${LRI}${inner}${NBSP}₪${PDI}`;
// Same envelope, no currency — what `currency: false` emits.
const bare = (inner: string) => `${LRI}${inner}${PDI}`;

describe("formatCurrency", () => {
  it("renders positives with sign-magnitude-currency wrapped in LRI/PDI", () => {
    expect(formatCurrency(1_003_211)).toBe(wrap("1,003,211"));
    expect(formatCurrency(700)).toBe(wrap("700"));
    expect(formatCurrency(322.7, 2, 2)).toBe(wrap("322.70"));
  });

  it("renders negatives with sign-magnitude-shekel", () => {
    expect(formatCurrency(-25_000)).toBe(wrap("-25,000"));
    expect(formatCurrency(-1_234_567)).toBe(wrap("-1,234,567"));
  });

  it("renders zero without a sign", () => {
    expect(formatCurrency(0)).toBe(wrap("0"));
  });

  it("puts no minus on a negative that rounds to zero", () => {
    expect(formatCurrency(-0.3)).toBe(wrap("0"));
    expect(formatCurrency(-0.004, 2, 2)).toBe(wrap("0.00"));
    expect(formatCurrency(-0.3, 1)).toBe(wrap("-0.3"));
  });

  it("respects maximumFractionDigits", () => {
    expect(formatCurrency(1234.5678, 2)).toBe(wrap("1,234.57"));
    expect(formatCurrency(-1234.5678, 2)).toBe(wrap("-1,234.57"));
  });

  it("keeps trailing zeros when a column asks for them", () => {
    expect(formatCurrency(-322.7, 2, 2)).toBe(wrap("-322.70"));
    expect(formatCurrency(150, 2, 2)).toBe(wrap("150.00"));
    expect(formatCurrency(150, 2)).toBe(wrap("150"));
  });

  it("uses non-breaking space so digits and ₪ never line-wrap apart", () => {
    expect(formatCurrency(1_000)).toContain(NBSP);
    expect(formatCurrency(1_000)).not.toContain(" ₪"); // regular space + ₪ would be wrappable
  });
});

describe("formatCompactCurrency", () => {
  it("renders positive millions with M suffix and currency after number", () => {
    expect(formatCompactCurrency(1_100_000)).toBe(wrap("1.1M"));
  });

  it("renders negative millions with sign before magnitude and currency after", () => {
    expect(formatCompactCurrency(-1_100_000)).toBe(wrap("-1.1M"));
  });

  it("renders large thousands with K suffix", () => {
    expect(formatCompactCurrency(35_000)).toBe(wrap("35K"));
  });

  it("renders negative large thousands with sign-magnitude-currency", () => {
    expect(formatCompactCurrency(-20_000)).toBe(wrap("-20K"));
  });

  it("renders small thousands with one decimal place", () => {
    expect(formatCompactCurrency(1_500)).toBe(wrap("1.5K"));
    expect(formatCompactCurrency(-1_500)).toBe(wrap("-1.5K"));
  });

  it("renders sub-thousand values with same sign-magnitude-currency layout", () => {
    expect(formatCompactCurrency(132)).toBe(wrap("132"));
    expect(formatCompactCurrency(-132)).toBe(wrap("-132"));
    expect(formatCompactCurrency(-482)).toBe(wrap("-482"));
  });

  it("renders zero without a sign", () => {
    expect(formatCompactCurrency(0)).toBe(wrap("0"));
    expect(formatCompactCurrency(-0.3)).toBe(wrap("0"));
  });

  it("rolls over to the next unit instead of printing 1000K", () => {
    expect(formatCompactCurrency(999.6)).toBe(wrap("1.0K"));
    expect(formatCompactCurrency(9_960)).toBe(wrap("10K"));
    expect(formatCompactCurrency(999_400)).toBe(wrap("999K"));
    expect(formatCompactCurrency(999_600)).toBe(wrap("1.0M"));
    expect(formatCompactCurrency(-999_600)).toBe(wrap("-1.0M"));
  });
});

describe("formatShortCurrency", () => {
  it("keeps one decimal of thousands, so a small deposit still shows", () => {
    expect(formatShortCurrency(46_000)).toBe(wrap("46K"));
    expect(formatShortCurrency(46_500)).toBe(wrap("46.5K"));
    expect(formatShortCurrency(149_600)).toBe(wrap("149.6K"));
  });

  it("drops empty decimals", () => {
    expect(formatShortCurrency(5_000)).toBe(wrap("5K"));
    expect(formatShortCurrency(1_000_000)).toBe(wrap("1M"));
  });

  it("keeps two decimals of millions", () => {
    expect(formatShortCurrency(1_254_000)).toBe(wrap("1.25M"));
  });

  it("rolls over to the next unit instead of printing 1000", () => {
    expect(formatShortCurrency(999.6)).toBe(wrap("1K"));
    expect(formatShortCurrency(999_960)).toBe(wrap("1M"));
  });

  it("renders small values in whole shekels", () => {
    expect(formatShortCurrency(300)).toBe(wrap("300"));
    expect(formatShortCurrency(0)).toBe(wrap("0"));
  });

  it("puts the minus first, and none on what rounds to zero", () => {
    expect(formatShortCurrency(-54_708)).toBe(wrap("-54.7K"));
    expect(formatShortCurrency(-0.3)).toBe(wrap("0"));
  });
});

describe("formatShortAmount", () => {
  it("is the same figure without the currency", () => {
    expect(formatShortAmount(46_500)).toBe(bare("46.5K"));
    expect(formatShortAmount(-2_000)).toBe(bare("-2K"));
  });
});

describe("formatChange", () => {
  it("always includes a leading + on non-negative values", () => {
    expect(formatChange(35_000)).toBe(wrap("+35K"));
    expect(formatChange(0)).toBe(wrap("+0"));
    expect(formatChange(-0.3)).toBe(wrap("+0"));
    expect(formatChange(-0.3, { compact: false })).toBe(wrap("+0"));
  });

  it("always includes a leading - on negative values", () => {
    expect(formatChange(-20_000)).toBe(wrap("-20K"));
    expect(formatChange(-482)).toBe(wrap("-482"));
  });

  it("uses M suffix for millions", () => {
    expect(formatChange(1_100_000)).toBe(wrap("+1.1M"));
    expect(formatChange(-603_000)).toBe(wrap("-603K"));
    expect(formatChange(999_600)).toBe(wrap("+1.0M"));
  });

  it("renders sub-thousand deltas without abbreviation but in canonical layout", () => {
    expect(formatChange(150)).toBe(wrap("+150"));
    expect(formatChange(-132)).toBe(wrap("-132"));
  });

  it("respects compact: false to disable K/M abbreviation", () => {
    expect(formatChange(35_000, { compact: false })).toBe(wrap("+35,000"));
    expect(formatChange(-1_234_567, { compact: false })).toBe(wrap("-1,234,567"));
  });

  it("drops the ₪ and its NBSP under currency: false", () => {
    expect(formatChange(10_449, { compact: false, currency: false })).toBe(bare("+10,449"));
    expect(formatChange(-9_872, { compact: false, currency: false })).toBe(bare("-9,872"));
    expect(formatChange(1_100_000, { currency: false })).toBe(bare("+1.1M"));
  });

  it("keeps the LRI/PDI envelope without the currency, so the sign cannot flip in RTL", () => {
    const out = formatChange(-482, { currency: false });
    expect(out.startsWith(LRI)).toBe(true);
    expect(out.endsWith(PDI)).toBe(true);
    expect(out).not.toContain("₪");
    expect(out).not.toContain(NBSP);
  });
});

describe("formatPercentChange", () => {
  it("always includes a leading sign", () => {
    expect(formatPercentChange(2.5)).toBe("+2.5%");
    expect(formatPercentChange(-1.6)).toBe("-1.6%");
    expect(formatPercentChange(0)).toBe("+0.0%");
    expect(formatPercentChange(-0.04)).toBe("+0.0%");
  });

  it("respects fractionDigits", () => {
    expect(formatPercentChange(614.4, 1)).toBe("+614.4%");
    expect(formatPercentChange(2.5, 2)).toBe("+2.50%");
  });
});

describe("formatAmount", () => {
  it("emits the digits alone, with no currency sign", () => {
    expect(formatAmount(1234)).toBe(`${LRI}1,234${PDI}`);
    expect(formatAmount(1234)).not.toContain("\u20aa");
  });

  it("keeps the minus with its digits inside the isolate", () => {
    expect(formatAmount(-132)).toBe(`${LRI}-132${PDI}`);
    expect(formatAmount(-0.3)).toBe(`${LRI}0${PDI}`);
  });

  it("is isolated like the currency helpers, so RTL cannot reorder it", () => {
    // Without LRI/PDI a bare "-132" beside Hebrew text renders as "132-".
    expect(formatAmount(-132).startsWith(LRI)).toBe(true);
    expect(formatAmount(-132).endsWith(PDI)).toBe(true);
  });

  it("honours fraction digits and treats a missing value as zero", () => {
    expect(formatAmount(12.345, 2)).toBe(`${LRI}12.35${PDI}`);
    expect(formatAmount(0)).toBe(`${LRI}0${PDI}`);
    expect(formatAmount(NaN)).toBe(`${LRI}0${PDI}`);
  });
});

describe("parseAmountInput", () => {
  it("parses ordinary numeric input", () => {
    expect(parseAmountInput("150")).toBe(150);
    expect(parseAmountInput("-12.5")).toBe(-12.5);
    expect(parseAmountInput("0")).toBe(0);
  });

  it("returns \"\" instead of NaN for an emptied field", () => {
    // The whole point: `parseFloat("")` is NaN, which React renders back
    // into the controlled input as "NaN" and JSON.stringify serialises as
    // null (-> backend 422).
    expect(parseAmountInput("")).toBe("");
    expect(parseAmountInput("   ")).toBe("");
  });

  it("returns \"\" for unparseable input rather than NaN", () => {
    expect(parseAmountInput("abc")).toBe("");
    expect(parseAmountInput("-")).toBe("");
    expect(Number.isNaN(parseAmountInput("abc") as number)).toBe(false);
  });
});

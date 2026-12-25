import { afterEach, describe, it, expect } from "vitest";
import i18n from "../i18n";
import { humanizeProvider, toTitleCase } from "./textFormatting";

describe("toTitleCase", () => {
  it("capitalizes first letter of each word", () => {
    expect(toTitleCase("hello world")).toBe("Hello World");
  });

  it("lowercases remaining letters", () => {
    expect(toTitleCase("HELLO WORLD")).toBe("Hello World");
  });

  it("preserves initialisms", () => {
    expect(toTitleCase("go to atm")).toBe("Go To ATM");
    expect(toTitleCase("usa trip")).toBe("USA Trip");
    expect(toTitleCase("gpt model")).toBe("GPT Model");
  });

  it("handles hyphenated words", () => {
    expect(toTitleCase("pick-up")).toBe("Pick-Up");
  });

  it("handles hyphenated words with initialisms", () => {
    expect(toTitleCase("p2p-transfer")).toBe("P2P-Transfer");
  });

  it("returns empty/whitespace strings unchanged", () => {
    expect(toTitleCase("")).toBe("");
    expect(toTitleCase("  ")).toBe("  ");
  });

  it("preserves internal whitespace", () => {
    expect(toTitleCase("hello  world")).toBe("Hello  World");
  });

  it("handles single word", () => {
    expect(toTitleCase("food")).toBe("Food");
  });
});

describe("humanizeProvider", () => {
  /** Every id in the backend's `Banks`, `CreditCards` and `Insurances`. */
  const PROVIDERS = [
    "hapoalim", "leumi", "discount", "mercantile", "mizrahi", "otsar hahayal",
    "union", "beinleumi", "massad", "yahav", "onezero", "pagi", "max",
    "visa cal", "isracard", "amex", "beyahad bishvilha", "behatsdaa",
    "hafenix", "mislaka",
  ];

  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("names every provider in Hebrew under the Hebrew interface", async () => {
    await i18n.changeLanguage("he");
    // One Zero is written in Latin letters in Hebrew too.
    const latin = PROVIDERS.filter((id) => /[a-z]/i.test(humanizeProvider(id)));
    expect(latin).toEqual(["onezero"]);
  });

  it("keeps the English names", () => {
    expect(humanizeProvider("visa cal")).toBe("Visa Cal");
    expect(humanizeProvider("beyahad bishvilha")).toBe("Beyahad Bishvilha");
  });
});

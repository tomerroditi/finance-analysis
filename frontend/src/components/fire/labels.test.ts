import { describe, expect, it } from "vitest";
import en from "../../locales/en.json";
import he from "../../locales/he.json";
import { flowLabel } from "./labels";

/** Every cash-flow series the engine books, bar the numbered rows' own numbers. */
const FLOWS = [
  "buffer", "capital_gains_tax0", "cash", "deposit_portfolio0", "entitling", "entitling_partner",
  "gemel0", "income_tax", "income_tax_partner", "keren0", "living", "loans", "national_insurance",
  "national_insurance_partner", "one_time", "portfolio0", "recognised", "recognised_partner",
  "shortfall", "state_pension", "state_pension_partner", "tax_refund", "tax_settlement",
  "unplanned", "work",
];

describe("flowLabel", () => {
  it.each([["en", en], ["he", he]])("names every series the engine books in %s", (_, locale) => {
    const flows = locale.fire.flow as Record<string, string>;
    const t = (key: string) => flows[key.replace("fire.flow.", "")] ?? key;
    for (const key of FLOWS) expect(flowLabel(key, t)).not.toMatch(/fire\.flow/);
  });

  it("numbers rows from one and prefers the row's own name", () => {
    const t = (key: string) => key;
    expect(flowLabel("portfolio0", t)).toBe("fire.flow.portfolio 1");
    expect(flowLabel("portfolio0", t, { portfolio0: "Broker" })).toBe("Broker");
  });
});

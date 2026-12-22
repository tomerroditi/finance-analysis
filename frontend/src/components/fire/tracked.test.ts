import { describe, expect, it } from "vitest";
import type { FirePlan } from "../../services/api";
import { normalizeScenario, SECTIONS } from "./schema";
import { editField, syncWithTracked } from "./tracked";

/** Every row section with one tracked account, as `GET /fire/plan` sends it. */
const tracked: FirePlan["tracked"] = {
  scalars: {},
  rows: {
    realestate: [
      {
        source: "investment:7",
        label: "Haifa apartment",
        fields: { realestateValue: "1500000" },
        seed: { realestateRise: "0.0" },
      },
    ],
  },
};

const following = {
  num_realestate_fields: "1",
  realestateValue1: "1400000",
  realestateRise1: "2",
  realestateSource1: "investment:7",
};

describe("rows that follow a tracked account", () => {
  it("name their account in a field the form keeps", () => {
    // The form sends back only the fields its schema lists. A property's
    // account was missing there, so saving a plan cut it loose from its
    // investment, and the next sync could not add it either.
    for (const section of SECTIONS) {
      if (!section.sourceField) continue;
      expect(section.fields.map((field) => field.name)).toContain(section.sourceField);
    }
    expect(normalizeScenario(following).realestateSource1).toBe("investment:7");
  });

  it("refresh a tracked property and keep what the user set on it", () => {
    const { fields } = syncWithTracked(
      { fields: normalizeScenario(following), linked: [] },
      tracked,
    );
    expect(fields.num_realestate_fields).toBe("1");
    expect(fields.realestateValue1).toBe("1500000");
    expect(fields.realestateRise1).toBe("2");
  });

  it("bring in a tracked property the plan does not hold yet", () => {
    const { fields } = syncWithTracked({ fields: normalizeScenario({}), linked: [] }, tracked);
    expect(fields.num_realestate_fields).toBe("1");
    expect(fields.realestateValue1).toBe("1500000");
    expect(fields.realestateSource1).toBe("investment:7");
  });

  it("let a property go once its value is typed over", () => {
    const { fields } = editField(
      { fields: normalizeScenario(following), linked: [] },
      tracked,
      "realestateValue1",
      "1600000",
    );
    expect(fields.realestateSource1).toBe("");
  });
});

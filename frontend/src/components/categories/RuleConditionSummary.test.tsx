import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { RuleConditionSummary } from "./RuleConditionSummary";
import type { ConditionNode, Operator } from "../../services/api";

const leaf = (field: string, operator: Operator, value: ConditionNode["value"]): ConditionNode => ({
  type: "CONDITION",
  field,
  operator,
  value,
});
const description = (value: string) => leaf("description", "contains", value);

/** The summary as plain text, without the direction marks currency carries. */
const summary = (node: ConditionNode) =>
  (render(<RuleConditionSummary node={node} />).container.textContent ?? "").replace(/[\u200e\u200f]/g, "");

describe("RuleConditionSummary", () => {
  it("lists description texts without repeating the test", () => {
    expect(
      summary({ type: "OR", subconditions: [description("SHUFERSAL"), description("RAMI LEVY")] }),
    ).toBe("SHUFERSAL or RAMI LEVY");
  });

  it("says every other test in words", () => {
    expect(
      summary({ type: "AND", subconditions: [description("GAN"), leaf("provider", "equals", "isracard")] }),
    ).toBe("GAN and provider equals isracard");
    expect(summary(leaf("amount", "between", [-25, -1]))).toMatch(/^amount between .*25.* and .*1/);
  });

  it("does not let a text borrow the test before it", () => {
    expect(
      summary({
        type: "OR",
        subconditions: [leaf("description", "starts_with", "WOLT"), description("TENBIS")],
      }),
    ).toBe("starts with WOLT or contains TENBIS");
    const exclusions = ["A", "B"].map((text) => leaf("description", "not_contains", text));
    expect(summary({ type: "AND", subconditions: exclusions })).toBe(
      "does not contain A and does not contain B",
    );
  });

  it("brackets a nested group", () => {
    expect(
      summary({
        type: "AND",
        subconditions: [
          { type: "OR", subconditions: [description("PAZ"), description("SONOL")] },
          leaf("service", "equals", "banks"),
        ],
      }),
    ).toBe("(PAZ or SONOL) and service equals banks");
  });
});

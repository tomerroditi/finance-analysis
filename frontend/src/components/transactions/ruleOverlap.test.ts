import { describe, it, expect } from "vitest";
import { canOverlap } from "./ruleOverlap";
import cases from "./ruleOverlapCases.json";
import type { ConditionNode } from "../../services/api";

/**
 * The filter-only overlap test, checked against the same cases as its backend
 * twin (`tests/backend/unit/services/test_tagging_rule_overlap.py`), so the
 * dialog and the server can never disagree about which rules are apart.
 */
describe("canOverlap", () => {
  for (const testCase of cases as { name: string; a: ConditionNode; b: ConditionNode; overlap: boolean }[]) {
    it(testCase.name, () => {
      expect(canOverlap(testCase.a, testCase.b)).toBe(testCase.overlap);
      expect(canOverlap(testCase.b, testCase.a)).toBe(testCase.overlap);
    });
  }
});

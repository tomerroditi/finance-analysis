import { describe, it, expect } from "vitest";
import {
  addBranch,
  descriptionContains,
  findConflicts,
  findLikelyOverlaps,
  findPossibleOverlaps,
  suggestResolutions,
  type ConflictResolution,
} from "./ruleConflicts";
import { canOverlap } from "./ruleOverlap";
import { evalConditionTree } from "../../utils/taggingRuleEval";
import type { TaggingRule } from "../../services/api";
import type { Transaction } from "../../types/transaction";

/**
 * The review queue's rule can be trimmed to a text broad enough to overlap
 * another rule. These pin how that is detected and what is offered instead:
 * only fixes that leave the rules apart on their filters, not just on today's
 * transactions.
 */

let nextId = 1;
function tx(description: string, amount: number, account = "Card A", extra: Partial<Transaction> = {}): Transaction {
  return {
    unique_id: String(nextId++),
    source: "credit_card_transactions",
    description,
    amount,
    account_name: account,
    date: "2026-01-01",
    ...extra,
  };
}

const amazon: TaggingRule = {
  id: 1,
  name: "Shopping - Online",
  category: "Shopping",
  tag: "Online",
  conditions: { type: "OR", subconditions: [descriptionContains("AMAZON")] },
};

describe("findConflicts", () => {
  const history = [tx("AMAZON MKTP", -120), tx("AMAZON PRIME", -30), tx("AM PM TLV", -15), tx("PAZ", -200)];

  it("names the rule a broader text overlaps, with the transactions both match", () => {
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].rule.id).toBe(1);
    expect(conflicts[0].overlap.map((t) => t.description)).toEqual(["AMAZON MKTP", "AMAZON PRIME"]);
  });

  it("finds none for a text no other rule's transactions contain", () => {
    expect(findConflicts([amazon], history, descriptionContains("AM PM"))).toEqual([]);
  });

  it("ignores a rule assigning the very pair being saved", () => {
    expect(
      findConflicts([amazon], history, descriptionContains("AM"), { category: "Shopping", tag: "Online" }),
    ).toEqual([]);
  });

  it("ignores cash rows, which no rule can reach", () => {
    const cash = [tx("AMAZON", -50, "Wallet", { source: "cash_transactions" })];
    expect(findConflicts([amazon], cash, descriptionContains("AM"))).toEqual([]);
  });
});

describe("findPossibleOverlaps", () => {
  it("lists a rule the filters cannot tell apart, even with no transaction in common", () => {
    // Nothing on file contains both texts, but "PAZ AMAZON" one day could.
    expect(findConflicts([amazon], [tx("PAZ", -200)], descriptionContains("PAZ"))).toEqual([]);
    expect(findPossibleOverlaps([amazon], descriptionContains("PAZ")).map((r) => r.id)).toEqual([1]);
  });

  it("leaves out a rule the filters prove apart, and one assigning the same pair", () => {
    const apart = {
      type: "AND" as const,
      subconditions: [
        descriptionContains("AM"),
        { type: "CONDITION" as const, field: "description", operator: "not_contains" as const, value: "AMAZON" },
      ],
    };
    expect(findPossibleOverlaps([amazon], apart)).toEqual([]);
    expect(
      findPossibleOverlaps([amazon], descriptionContains("PAZ"), { category: "Shopping", tag: "Online" }),
    ).toEqual([]);
  });
});

describe("findLikelyOverlaps", () => {
  const amountOnly: TaggingRule = {
    id: 2,
    name: "Other - Small",
    category: "Other",
    tag: "Small",
    conditions: { type: "CONDITION", field: "amount", operator: "gt", value: -10 },
  };

  it("stays quiet about an unrelated merchant, though the filters could overlap", () => {
    expect(findPossibleOverlaps([amazon], descriptionContains("PAZ"))).toHaveLength(1);
    expect(findLikelyOverlaps([amazon], descriptionContains("PAZ"))).toEqual([]);
  });

  it("names a rule whose text contains, or shares a word with, the new one", () => {
    expect(findLikelyOverlaps([amazon], descriptionContains("AM")).map((r) => r.id)).toEqual([1]);
    expect(findLikelyOverlaps([amazon], descriptionContains("amazon prime")).map((r) => r.id)).toEqual([1]);
    const superPharm: TaggingRule = { ...amazon, id: 3, conditions: descriptionContains("SUPER PHARM") };
    expect(findLikelyOverlaps([superPharm], descriptionContains("SUPER YUDA")).map((r) => r.id)).toEqual([3]);
  });

  it("names a rule that reaches every merchant, and ignores an alternative still being typed", () => {
    expect(findLikelyOverlaps([amountOnly], descriptionContains("PAZ")).map((r) => r.id)).toEqual([2]);
    const halfTyped = { type: "OR" as const, subconditions: [descriptionContains("PAZ"), descriptionContains("")] };
    expect(findLikelyOverlaps([amazon], halfTyped)).toEqual([]);
  });
});

describe("suggestResolutions", () => {
  /** After a resolution, no conflicting rule can overlap the new one — on the filters. */
  function expectApart(resolution: ConflictResolution, rules: TaggingRule[]) {
    for (const rule of rules) {
      const after = resolution.others.find((other) => other.rule.id === rule.id);
      expect(canOverlap(resolution.mine, after ? after.conditions : rule.conditions)).toBe(false);
    }
  }

  it("excludes the other rule's text first, leaving that rule untouched", () => {
    const current = tx("AM PM TLV", -100, "Card A");
    const history = [tx("AMAZON MKTP", -120, "Card A"), tx("AMAZON PRIME", -90, "Card A"), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    const resolutions = suggestResolutions(current, "AM", conflicts, history);

    // Same account, amount inside the overlap's range: only the exclusion holds.
    expect(resolutions.map((r) => r.kind)).toEqual(["exclude"]);
    const [exclude] = resolutions;
    if (exclude.kind !== "exclude") return;
    expect(exclude.excluded).toEqual(["AMAZON"]);
    expect(exclude.others).toEqual([]);
    expect(evalConditionTree(exclude.mine, current)).toBe(true);
    expect(evalConditionTree(exclude.mine, history[0])).toBe(false);
    // A charge that does not exist yet cannot match both either.
    expect(evalConditionTree(exclude.mine, tx("AMAZON AM", -1))).toBe(false);
    expectApart(exclude, [amazon]);
  });

  it("splits by amount on both rules when the charge is outside the overlap's range", () => {
    const current = tx("AM PM TLV", -15);
    const history = [tx("AMAZON MKTP", -120), tx("AMAZON PRIME", -90), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    const resolutions = suggestResolutions(current, "AM", conflicts, history);
    expect(resolutions.map((r) => r.kind)).toEqual(["exclude", "amount"]);
    const byAmount = resolutions[1];
    if (byAmount.kind !== "amount") return;

    expect(byAmount.side).toBe("above");
    expect(byAmount.threshold).toBeGreaterThan(-90);
    expect(byAmount.threshold).toBeLessThan(-15);
    expect(evalConditionTree(byAmount.mine, current)).toBe(true);
    // The other rule is narrowed to the far side, and keeps all it matched.
    expect(byAmount.others).toHaveLength(1);
    for (const row of history.filter((row) => evalConditionTree(amazon.conditions, row))) {
      expect(evalConditionTree(byAmount.others[0].conditions, row)).toBe(true);
    }
    expectApart(byAmount, [amazon]);
  });

  it("does not offer a split that would take charges away from the other rule", () => {
    const current = tx("AM PM TLV", -15);
    // The other rule also covers eBay, and a small eBay charge sits on the
    // new rule's side of the threshold. Restricting only the new rule would
    // leave the two sharing every small charge, so there is no amount split.
    const marketplaces: TaggingRule = {
      ...amazon,
      conditions: { type: "OR", subconditions: [descriptionContains("AMAZON"), descriptionContains("EBAY")] },
    };
    const history = [tx("AMAZON MKTP", -120), tx("EBAY", -5), current];
    const conflicts = findConflicts([marketplaces], history, descriptionContains("AM"));
    const resolutions = suggestResolutions(current, "AM", conflicts, history);

    expect(resolutions.map((r) => r.kind)).toEqual(["exclude"]);
    if (resolutions[0].kind !== "exclude") return;
    expect(resolutions[0].excluded).toEqual(["AMAZON", "EBAY"]);
    expectApart(resolutions[0], [marketplaces]);
  });

  it("splits by account on both rules when none of the overlap is on this account", () => {
    const current = tx("AM PM TLV", -100, "Card B");
    const history = [tx("AMAZON MKTP", -120, "Card A"), tx("AMAZON PRIME", -90, "Card A"), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    const resolutions = suggestResolutions(current, "AM", conflicts, history);

    // -100 is inside the overlap's amount range, so no amount split.
    expect(resolutions.map((r) => r.kind)).toEqual(["exclude", "account"]);
    const byAccount = resolutions[1];
    if (byAccount.kind !== "account") return;
    expect(byAccount.account).toBe("Card B");
    expect(evalConditionTree(byAccount.mine, current)).toBe(true);
    expect(evalConditionTree(byAccount.mine, history[0])).toBe(false);
    expect(evalConditionTree(byAccount.others[0].conditions, history[0])).toBe(true);
    expect(evalConditionTree(byAccount.others[0].conditions, { ...history[0], account_name: "Card B" })).toBe(false);
    expectApart(byAccount, [amazon]);
  });

  it("offers nothing when no filter can tell the charge apart", () => {
    // The charge itself contains the other rule's text, sits on its account
    // and inside its amount range.
    const current = tx("AMAZON AM STORE", -100, "Card A");
    const other = tx("AMAZON MKTP", -120, "Card A");
    const history = [other, tx("AMAZON PRIME", -90, "Card A"), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    expect(suggestResolutions(current, "AM", conflicts, history)).toEqual([]);
  });
});

describe("addBranch", () => {
  it("joins an OR root, and wraps anything else so it keeps matching", () => {
    const branch = descriptionContains("X");
    expect(addBranch(amazon.conditions, branch).subconditions).toHaveLength(2);
    const and = { type: "AND" as const, subconditions: [descriptionContains("A")] };
    expect(addBranch(and, branch)).toEqual({ type: "OR", subconditions: [branch, and] });
  });
});

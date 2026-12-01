import { describe, it, expect } from "vitest";
import {
  addBranch,
  descriptionContains,
  findConflicts,
  suggestResolutions,
} from "./ruleConflicts";
import { evalConditionTree } from "../../utils/taggingRuleEval";
import type { TaggingRule } from "../../services/api";
import type { Transaction } from "../../types/transaction";

/**
 * The review queue's rule can be trimmed to a text broad enough to overlap
 * another rule. These pin how that is detected and what is offered instead.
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

describe("suggestResolutions", () => {
  it("splits by amount when the charge is outside the overlap's range, narrowing the other rule to the far side", () => {
    const current = tx("AM PM TLV", -15);
    const history = [tx("AMAZON MKTP", -120), tx("AMAZON PRIME", -90), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    const [byAmount] = suggestResolutions(current, "AM", conflicts, history);

    expect(byAmount.kind).toBe("amount");
    if (byAmount.kind !== "amount") return;
    expect(byAmount.side).toBe("above");
    expect(byAmount.threshold).toBeGreaterThan(-90);
    expect(byAmount.threshold).toBeLessThan(-15);
    // The new branch takes this charge and none of the overlap…
    expect(evalConditionTree(byAmount.mine, current)).toBe(true);
    expect(history.filter((t) => t !== current).some((t) => evalConditionTree(byAmount.mine, t))).toBe(false);
    // …and the other rule, narrowed, still matches everything it did.
    expect(byAmount.others).toHaveLength(1);
    for (const t of history.filter((t) => evalConditionTree(amazon.conditions, t))) {
      expect(evalConditionTree(byAmount.others[0].conditions, t)).toBe(true);
    }
  });

  it("leaves the other rule alone when narrowing it would drop something it matches", () => {
    const current = tx("AM PM TLV", -15);
    // The other rule also covers eBay, and a small eBay charge sits on the
    // new rule's side of the threshold: narrowing the rule would lose it.
    const marketplaces: TaggingRule = {
      ...amazon,
      conditions: { type: "OR", subconditions: [descriptionContains("AMAZON"), descriptionContains("EBAY")] },
    };
    const history = [tx("AMAZON MKTP", -120), tx("EBAY", -5), current];
    const conflicts = findConflicts([marketplaces], history, descriptionContains("AM"));
    const byAmount = suggestResolutions(current, "AM", conflicts, history).find((r) => r.kind === "amount");

    expect(byAmount).toBeDefined();
    // The new rule's own restriction still resolves the conflict…
    expect(evalConditionTree(byAmount!.mine, current)).toBe(true);
    expect(evalConditionTree(byAmount!.mine, history[0])).toBe(false);
    // …but the other rule is not touched.
    expect(byAmount!.others).toEqual([]);
  });

  it("splits by account when none of the overlap is on this transaction's account", () => {
    const current = tx("AM PM TLV", -100, "Card B");
    const history = [tx("AMAZON MKTP", -120, "Card A"), tx("AMAZON PRIME", -90, "Card A"), current];
    const conflicts = findConflicts([amazon], history, descriptionContains("AM"));
    const resolutions = suggestResolutions(current, "AM", conflicts, history);

    // -100 is inside the overlap's amount range, so only the account works.
    expect(resolutions.map((r) => r.kind)).toEqual(["account"]);
    const [byAccount] = resolutions;
    if (byAccount.kind !== "account") return;
    expect(byAccount.account).toBe("Card B");
    expect(evalConditionTree(byAccount.mine, current)).toBe(true);
    expect(evalConditionTree(byAccount.mine, history[0])).toBe(false);
    expect(evalConditionTree(byAccount.others[0].conditions, history[0])).toBe(true);
    expect(evalConditionTree(byAccount.others[0].conditions, { ...history[0], account_name: "Card B" })).toBe(false);
  });

  it("offers nothing when neither amount nor account separates the charge", () => {
    const current = tx("AM PM TLV", -100, "Card A");
    const history = [tx("AMAZON MKTP", -120, "Card A"), tx("AMAZON PRIME", -90, "Card A"), current];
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

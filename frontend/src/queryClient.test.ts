import { describe, expect, it } from "vitest";
import type { Query } from "@tanstack/react-query";

import { PERSIST_BUSTER, shouldDehydrateQuery } from "./queryClient";
import { makeQueryKeys } from "./services/queryKeys";

/** Minimal stand-in for a settled query — only the two fields the predicate reads. */
function query(queryKey: readonly unknown[], status = "success"): Query {
  return { queryKey, state: { status } } as unknown as Query;
}

const qk = makeQueryKeys(false);

describe("shouldDehydrateQuery", () => {
  it("persists ordinary, non-sensitive server data", () => {
    expect(shouldDehydrateQuery(query(qk.analytics.overview()))).toBe(true);
    expect(shouldDehydrateQuery(query(qk.transactions.list("all", false)))).toBe(
      true,
    );
    expect(shouldDehydrateQuery(query(qk.fire.planProjectionSummary()))).toBe(true);
  });

  it("keeps the bulky reads out of the snapshot, all but the ones a page opens on", () => {
    const now = new Date();
    const [year, month] = [now.getFullYear(), now.getMonth() + 1];
    expect(shouldDehydrateQuery(query(qk.transactions.list(undefined, false)))).toBe(true);
    expect(shouldDehydrateQuery(query(qk.transactions.list(undefined, true)))).toBe(false);
    expect(shouldDehydrateQuery(query(qk.transactions.list("insurances", false)))).toBe(false);
    expect(shouldDehydrateQuery(query(qk.budget.analysis(year, month, false)))).toBe(true);
    expect(shouldDehydrateQuery(query(qk.budget.analysis(year - 1, month, false)))).toBe(false);
    expect(shouldDehydrateQuery(query(qk.fire.planProjection()))).toBe(false);
  });

  it("never persists a query that has not settled successfully", () => {
    expect(shouldDehydrateQuery(query(qk.analytics.overview(), "pending"))).toBe(
      false,
    );
    expect(shouldDehydrateQuery(query(qk.analytics.overview(), "error"))).toBe(
      false,
    );
  });

  it.each([
    ["scraping state", qk.scraping.lastScrapes()],
    ["credential metadata", qk.credentials.accounts()],
    ["credential providers", qk.credentials.providers()],
    ["backup listing", qk.backups.list()],
    ["read-only rule preview", qk.tagging.rulePreview({ field: "desc" })],
  ])("excludes %s from the on-disk cache", (_label, key) => {
    expect(shouldDehydrateQuery(query(key))).toBe(false);
  });

  it("excludes the literal-key queries that live outside the factory", () => {
    for (const key of [["onboardingStatus"], ["updateCheck"], ["versionInfo"]]) {
      expect(shouldDehydrateQuery(query(key))).toBe(false);
    }
  });
});

describe("PERSIST_BUSTER", () => {
  // `PendingRefund` (links / total_refunded / remaining) and `Liability`
  // (current_rate / rate_spread / new loan_type values) changed shape after
  // the v3 bump, per-client Demo Mode invalidated everything cached before v5
  // (a demo response could be cached under a real-mode query key pre-bump),
  // and every insight card gained the `key` its dismiss button posts after
  // that, then `/budget/trend` gained the per-month `limits` the budget
  // sparkline draws its reference from, then investment analysis traded
  // `monthly_transactions` for per-date `flows`, and then the Income &
  // Expenses card re-keyed its two remaining queries and started reporting a
  // category left in credit as a negative, and then savings goals became
  // manual and every goal payload changed shape, and then the yearly read
  // turned from savings into net worth growth. Bump this string whenever a
  // cached response shape changes.
  it("is past v10, the last shape-incompatible cache generation", () => {
    expect(PERSIST_BUSTER).not.toBe("v10");
    expect(PERSIST_BUSTER).toBe("v11");
  });
});

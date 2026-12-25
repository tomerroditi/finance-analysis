import { describe, expect, it } from "vitest";
import { monthMayStillChange } from "./useBudgetFreshness";

const today = new Date(2026, 11, 1, 12);
const synced = (iso: string | null) => ({ oldestSyncDate: iso, hasScrapableAccounts: true });

describe("monthMayStillChange", () => {
  it("is true for the current month", () => {
    expect(monthMayStillChange(synced(new Date(2026, 11, 1).toISOString()), 2026, 12, today)).toBe(true);
  });

  it("is true for a past month a sync has not covered to its last day", () => {
    expect(monthMayStillChange(synced(new Date(2026, 10, 28).toISOString()), 2026, 11, today)).toBe(true);
  });

  it("is false for a past month every account synced past", () => {
    expect(monthMayStillChange(synced(new Date(2026, 10, 28).toISOString()), 2026, 10, today)).toBe(false);
  });

  it("is false for a future month", () => {
    expect(monthMayStillChange(synced(null), 2027, 1, today)).toBe(false);
  });

  it("is false with no scrapable accounts, whatever the month", () => {
    const none = { oldestSyncDate: null, hasScrapableAccounts: false };
    expect(monthMayStillChange(none, 2026, 12, today)).toBe(false);
    expect(monthMayStillChange(none, 2026, 11, today)).toBe(false);
  });
});

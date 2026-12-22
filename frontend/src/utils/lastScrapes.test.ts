import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isScrapedToday } from "./lastScrapes";

describe("isScrapedToday", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 15, 0, 30));
  });
  afterEach(() => vi.useRealTimers());

  const scrape = (last_scrape_date: string | null) => [
    { provider: "hapoalim", account_name: "Main", last_scrape_date },
  ];

  it("is about the calendar day, not the last 24 hours", () => {
    expect(isScrapedToday(scrape("2026-03-15T00:10:00"), "hapoalim", "Main")).toBe(true);
    expect(isScrapedToday(scrape("2026-03-14T23:50:00"), "hapoalim", "Main")).toBe(false);
  });

  it("is false for an account that never synced, is not listed, or is still loading", () => {
    expect(isScrapedToday(scrape(null), "hapoalim", "Main")).toBe(false);
    expect(isScrapedToday(scrape("2026-03-15T00:10:00"), "hapoalim", "Other")).toBe(false);
    expect(isScrapedToday(undefined, "hapoalim", "Main")).toBe(false);
  });
});

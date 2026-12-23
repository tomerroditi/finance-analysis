import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isScrapedToday, isStaleScrape } from "./lastScrapes";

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

describe("isStaleScrape", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 15, 12, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("is true past a week, and for an account that never synced", () => {
    expect(isStaleScrape("2026-03-08T11:00:00")).toBe(true);
    expect(isStaleScrape(null)).toBe(true);
  });

  it("is false within the week", () => {
    expect(isStaleScrape("2026-03-08T13:00:00")).toBe(false);
  });
});

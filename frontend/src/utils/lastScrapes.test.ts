import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isScrapedToday, isStaleScrape, overdueDetailKey } from "./lastScrapes";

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

  const bank = (last_scrape_date: string | null) => ({ service: "banks", last_scrape_date });
  const pension = (last_scrape_date: string | null) => ({
    service: "insurances",
    last_scrape_date,
  });

  it("is true past a week, and for an account that never synced", () => {
    expect(isStaleScrape(bank("2026-03-08T11:00:00"))).toBe(true);
    expect(isStaleScrape(bank(null))).toBe(true);
  });

  it("is false within the week", () => {
    expect(isStaleScrape(bank("2026-03-08T13:00:00"))).toBe(false);
  });

  it("gives pension savings a month", () => {
    expect(isStaleScrape(pension("2026-02-13T12:00:00"))).toBe(false);
    expect(isStaleScrape(pension("2026-02-10T12:00:00"))).toBe(true);
    expect(isStaleScrape(pension(null))).toBe(true);
  });

  it("waits for the account's own schedule when that is longer", () => {
    const monthly = (last_scrape_date: string) => ({
      ...bank(last_scrape_date),
      sync_interval_days: 30,
    });
    expect(isStaleScrape(monthly("2026-02-20T12:00:00"))).toBe(false);
    expect(isStaleScrape(monthly("2026-02-10T12:00:00"))).toBe(true);
    // Off, or more often than the limit, changes nothing.
    expect(isStaleScrape({ ...bank("2026-03-08T11:00:00"), sync_interval_days: 0 })).toBe(true);
    expect(isStaleScrape({ ...bank("2026-03-10T11:00:00"), sync_interval_days: 1 })).toBe(false);
  });

  it("says a month only when every overdue account is pension savings", () => {
    expect(overdueDetailKey([pension(null)])).toBe("dataSources.staleNoticeDetailPension");
    expect(overdueDetailKey([pension(null), bank(null)])).toBe("dataSources.staleNoticeDetail");
  });
});

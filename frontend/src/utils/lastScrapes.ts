import { isToday } from "date-fns/isToday";

const STALE_AFTER_DAYS = 7;
// Pension funds report monthly, so a week without a sync misses nothing.
const PENSION_STALE_AFTER_DAYS = 31;
const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * Whether an account is due a sync: its last successful one is over a week
 * old (a month for pension savings), or there never was one. An account whose
 * automatic sync runs less often than that is due only once it missed its
 * turn. The navigation badge, the dashboard's "Needs you" list and the marks
 * on the Data Sources page all judge by this.
 */
export function isStaleScrape(scrape: {
  service: string;
  last_scrape_date: string | null;
  /** Absent from a response cached before the field existed. */
  sync_interval_days?: number;
}): boolean {
  if (!scrape.last_scrape_date) return true;
  const age = Date.now() - new Date(scrape.last_scrape_date).getTime();
  const base = scrape.service === "insurances" ? PENSION_STALE_AFTER_DAYS : STALE_AFTER_DAYS;
  const interval = scrape.sync_interval_days ?? 0;
  const limit = interval >= base ? interval + 1 : base;
  return age / DAY_MS > limit;
}

/** Whether every account given is pension savings. */
export function isPensionOnly(accounts: { service: string }[]): boolean {
  return accounts.every((a) => a.service === "insurances");
}

/** The sentence saying how long overdue accounts have gone without a sync. */
export function overdueDetailKey(overdue: { service: string }[]): string {
  return isPensionOnly(overdue)
    ? "dataSources.staleNoticeDetailPension"
    : "dataSources.staleNoticeDetail";
}

interface LastScrape {
  provider: string;
  account_name: string;
  last_scrape_date: string | null;
}

/** Whether an account's last successful sync was today, in local time. */
export function isScrapedToday(
  lastScrapes: LastScrape[] | undefined,
  provider: string,
  accountName: string,
): boolean {
  const last = lastScrapes?.find(
    (scrape) => scrape.provider === provider && scrape.account_name === accountName,
  )?.last_scrape_date;
  return !!last && isToday(new Date(last));
}

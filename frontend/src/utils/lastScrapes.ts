import { isToday } from "date-fns/isToday";

const STALE_AFTER_DAYS = 7;
const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * Whether an account is due a sync: its last successful one is over a week
 * old, or there never was one. The navigation badge, the dashboard's "Needs
 * you" list and the marks on the Data Sources page all judge by this.
 */
export function isStaleScrape(lastScrapeDate: string | null): boolean {
  if (!lastScrapeDate) return true;
  const age = Date.now() - new Date(lastScrapeDate).getTime();
  return age / DAY_MS > STALE_AFTER_DAYS;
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

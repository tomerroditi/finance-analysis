import { isToday } from "date-fns";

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

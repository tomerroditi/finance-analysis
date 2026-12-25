import { differenceInCalendarDays } from "date-fns/differenceInCalendarDays";
import { format } from "date-fns/format";
import { subMonths } from "date-fns/subMonths";
import { he } from "date-fns/locale/he";
import i18n from "../i18n";

/**
 * Standard date format used across the application: dd/MM/yyyy
 * Example: 30/01/2026
 */
export const DATE_FORMAT = "dd/MM/yyyy";

function getLocale() {
  return i18n.language === "he" ? { locale: he } : undefined;
}

/**
 * Format a date string or Date object to the standard display format (dd/MM/yyyy)
 * @param date - Date string (ISO format) or Date object
 * @returns Formatted date string in dd/MM/yyyy format
 */
export function formatDate(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return format(dateObj, DATE_FORMAT, getLocale());
}

/**
 * Format a date for display with short month name (e.g., "30 Jan")
 * @param date - Date string (ISO format) or Date object
 * @returns Formatted date string
 */
export function formatShortDate(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return format(dateObj, "d MMM", getLocale());
}

/**
 * A short date that names its year only when it is not this one: "30 Jan"
 * for a date this year, the full dd/MM/yyyy otherwise — so an old row in a
 * list of recent ones cannot be mistaken for last week's.
 * @param date - Date string (ISO format) or Date object
 * @returns Formatted date string
 */
export function formatRecentDate(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return dateObj.getFullYear() === new Date().getFullYear()
    ? formatShortDate(dateObj)
    : formatDate(dateObj);
}

/**
 * Format a date with month and year (e.g., "January 2026")
 * @param date - Date string (ISO format) or Date object
 * @returns Formatted date string with full month name and year
 */
export function formatMonthYear(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return format(dateObj, "MMMM yyyy", getLocale());
}

/**
 * Format a date with short month name and year (e.g., "Nov 2027")
 * @param date - Date string (ISO format) or Date object
 * @returns Formatted date string with abbreviated month name and year
 */
export function formatMonthYearShort(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return format(dateObj, "MMM yyyy", getLocale());
}

/**
 * Format a "YYYY-MM" month key (or Date) compactly as numeric month + 2-digit
 * year (e.g., "06.26"). Parses the month key in local time to avoid the
 * UTC-midnight off-by-one that `new Date("2026-06")` produces in negative
 * offsets.
 * @param month - Month key string ("YYYY-MM") or Date object
 * @returns Compact "MM.yy" label
 */
export function formatMonthCompact(month: string | Date): string {
  let dateObj: Date;
  if (typeof month === "string") {
    const [year, monthNum] = month.split("-").map(Number);
    dateObj = new Date(year, monthNum - 1, 1);
  } else {
    dateObj = month;
  }
  return format(dateObj, "MM.yy", getLocale());
}

/**
 * Format a "YYYY-MM" month key (or Date) as a short month + apostrophe-year
 * label (e.g., "Jun '26"). Localizes the month abbreviation (Hebrew under
 * `he`). Parses the month key in local time to avoid the UTC-midnight
 * off-by-one that `new Date("2026-06")` produces in negative offsets.
 * @param month - Month key string ("YYYY-MM") or Date object
 * @returns Short "MMM 'yy" label
 */
export function formatMonthShort(month: string | Date): string {
  let dateObj: Date;
  if (typeof month === "string") {
    const [year, monthNum] = month.split("-").map(Number);
    dateObj = new Date(year, monthNum - 1, 1);
  } else {
    dateObj = month;
  }
  return format(dateObj, "MMM ''yy", getLocale());
}

/**
 * Today's date as an ISO calendar date string ("YYYY-MM-DD"), in the user's
 * LOCAL calendar. Shared default for date inputs and "as of today" API
 * payloads.
 *
 * Deliberately not `toISOString()`: that serialises the UTC instant, so in
 * any positive-offset zone (Israel is UTC+2/+3) every moment between local
 * midnight and 02:00/03:00 yields *yesterday's* date — which silently
 * back-dated close-investment, balance-snapshot and pay-off-liability forms
 * for anyone using the app late at night.
 * @returns Today's local date in ISO YYYY-MM-DD format
 */
export function todayISO(): string {
  return format(new Date(), "yyyy-MM-dd");
}

/**
 * The "YYYY-MM" key of the month `count` months before this one, in the
 * user's LOCAL calendar — the same reason as {@link todayISO}: read as UTC,
 * the first hours of a month still belong to the one before. Counted with
 * `subMonths`, which stays in the target month where `setMonth` on the 31st
 * spills into the next.
 */
export function monthsAgoKey(count: number): string {
  return format(subMonths(new Date(), count), "yyyy-MM");
}

/**
 * Calendar days between `date` and today, in local time: something from
 * 23:00 last night is one day ago at 01:00, not zero.
 * @param date - Date string (ISO format) or Date object
 * @returns Number of days since the given date (0 = today)
 */
export function daysSince(date: string | Date): number {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return differenceInCalendarDays(new Date(), dateObj);
}

/**
 * Human, localized relative date: "Today", "Yesterday", "3 d ago",
 * "2 w ago", or an absolute short date once older than a month.
 * Shared by the Data Sources sync badges and the budget freshness badge.
 * @param date - Date string (ISO format) or Date object
 * @returns Localized relative-time label
 */
export function formatRelativeDate(date: string | Date): string {
  const diffDays = daysSince(date);
  if (diffDays <= 0) return i18n.t("common.today");
  if (diffDays === 1) return i18n.t("common.yesterday");
  if (diffDays < 7) return i18n.t("common.daysAgo", { count: diffDays });
  if (diffDays < 30) return i18n.t("common.weeksAgo", { count: Math.floor(diffDays / 7) });
  return formatShortDate(date);
}

function formatDayRange(start: Date, end: Date): string {
  if (start.getTime() === end.getTime()) {
    return format(end, "d MMM", getLocale());
  }
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  if (sameMonth) {
    return `${format(start, "d", getLocale())}–${format(end, "d MMM", getLocale())}`;
  }
  if (sameYear) {
    return `${format(start, "d MMM", getLocale())} – ${format(end, "d MMM", getLocale())}`;
  }
  return `${format(start, "d MMM yyyy", getLocale())} – ${format(end, "d MMM yyyy", getLocale())}`;
}

/**
 * The un-scraped date window for a *specific* month: the gap from the day
 * after the last successful scrape through today, clamped to that month's
 * boundaries. Viewing May never bleeds into June. Renders compactly —
 * "24–31 May" within a month, "24 May – 6 Jun" across months (current view),
 * with the year added across years. Returns `null` when the month is fully
 * covered (last scrape lands on/after the month's end). Always LTR content;
 * wrap output in `dir="ltr"` when embedding in translated text.
 *
 * @param lastScrapeDate - Last successful scrape date (ISO string or Date)
 * @param year - Viewed year
 * @param month - Viewed month (1-based)
 * @returns Localized missing-range label, or null if nothing is missing
 */
export function formatMissingRange(
  lastScrapeDate: string | Date,
  year: number,
  month: number,
): string | null {
  const monthStart = new Date(year, month - 1, 1);
  monthStart.setHours(0, 0, 0, 0);
  const monthEnd = new Date(year, month, 0); // day 0 of next month = last day
  monthEnd.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const firstMissing =
    typeof lastScrapeDate === "string"
      ? new Date(lastScrapeDate)
      : new Date(lastScrapeDate.getTime());
  firstMissing.setHours(0, 0, 0, 0);
  firstMissing.setDate(firstMissing.getDate() + 1); // scrape date itself is covered

  const start = firstMissing > monthStart ? firstMissing : monthStart;
  const end = today < monthEnd ? today : monthEnd;
  if (start.getTime() > end.getTime()) return null;
  return formatDayRange(start, end);
}

/**
 * A weekday, day, month and time — "Tue 22 Dec, 09:00" — for something
 * scheduled within the next few weeks.
 * @param date - Date string (local ISO) or Date object
 * @returns Formatted date and time
 */
export function formatDayAndTime(date: string | Date): string {
  const dateObj = typeof date === "string" ? new Date(date) : date;
  return format(dateObj, "EEE d MMM, HH:mm", getLocale());
}

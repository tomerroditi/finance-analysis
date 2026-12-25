import type { TFunction } from "i18next";
import type { SyncSchedule } from "../../services/api";
import { formatDayAndTime } from "../../utils/dateFormatting";

/** The frequencies offered, in days (0 = off). */
export const SYNC_INTERVALS = [0, 1, 2, 3, 7, 14, 30] as const;

/** "Weekly", "Every 3 days", "Off"… for an interval in days. */
export function syncIntervalLabel(t: TFunction, days: number): string {
  if (days === 0) return t("dataSources.autoSync.off");
  if (days === 1) return t("dataSources.autoSync.daily");
  if (days === 7) return t("dataSources.autoSync.weekly");
  if (days === 14) return t("dataSources.autoSync.biweekly");
  if (days === 30) return t("dataSources.autoSync.monthly");
  return t("dataSources.autoSync.everyDays", { count: days });
}

/** "09:00" for an hour of the day. */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** What the account card says about its next automatic sync. */
export function nextRunLabel(t: TFunction, schedule: SyncSchedule): string {
  if (schedule.interval_days === 0) return t("dataSources.autoSync.offLong");
  if (schedule.needs_reentry) return t("dataSources.autoSync.needsReentry");
  if (!schedule.next_run) return t("dataSources.autoSync.afterFirstSync");
  if (new Date(schedule.next_run) <= new Date()) return t("dataSources.autoSync.dueNow");
  return t("dataSources.autoSync.next", { when: formatDayAndTime(schedule.next_run) });
}

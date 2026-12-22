import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import i18n from "../i18n";
import {
  daysSince,
  formatDate,
  formatRelativeDate,
  formatShortDate,
  monthsAgoKey,
  todayISO,
  DATE_FORMAT,
} from "./dateFormatting";

describe("formatDate", () => {
  it("formats a Date object to dd/MM/yyyy", () => {
    const date = new Date(2026, 0, 30); // Jan 30, 2026
    expect(formatDate(date)).toBe("30/01/2026");
  });

  it("formats an ISO date string", () => {
    expect(formatDate("2026-01-30T00:00:00.000Z")).toBe("30/01/2026");
  });

  it("formats a date-only string", () => {
    // Note: date-only strings are parsed as UTC
    expect(formatDate("2026-12-25")).toMatch(/25\/12\/2026/);
  });
});

describe("formatShortDate", () => {
  it("formats a Date object to short format", () => {
    const date = new Date(2026, 0, 30);
    expect(formatShortDate(date)).toBe("30 Jan");
  });

  it("formats an ISO string to short format", () => {
    expect(formatShortDate("2026-07-05T12:00:00.000Z")).toBe("5 Jul");
  });

  it("single-digit day has no leading zero", () => {
    const date = new Date(2026, 2, 3);
    expect(formatShortDate(date)).toBe("3 Mar");
  });
});

describe("relative dates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 15, 1, 0));
  });
  afterEach(async () => {
    vi.useRealTimers();
    await i18n.changeLanguage("en");
  });

  it("counts calendar days, not 24-hour blocks", () => {
    // Two hours ago, but yesterday: the badge used to say "Today" for a sync
    // from the evening before.
    expect(daysSince(new Date(2026, 2, 14, 23, 0))).toBe(1);
    expect(formatRelativeDate(new Date(2026, 2, 14, 23, 0))).toBe("Yesterday");
    expect(formatRelativeDate(new Date(2026, 2, 15, 0, 5))).toBe("Today");
  });

  it("reads naturally in English and Hebrew", async () => {
    const threeDays = new Date(2026, 2, 12, 9, 0);
    const twoWeeks = new Date(2026, 2, 1, 9, 0);
    expect(formatRelativeDate(threeDays)).toBe("3 d ago");
    expect(formatRelativeDate(twoWeeks)).toBe("2 w ago");

    await i18n.changeLanguage("he");
    expect(formatRelativeDate(threeDays)).toBe("לפני 3 ימים");
    expect(formatRelativeDate(new Date(2026, 2, 13, 9, 0))).toBe("לפני יומיים");
    expect(formatRelativeDate(twoWeeks)).toBe("לפני שבועיים");
    expect(formatRelativeDate(new Date(2026, 2, 8, 9, 0))).toBe("לפני שבוע");
  });
});

describe("local calendar keys", () => {
  // `process` isn't in the app tsconfig's lib (no @types/node), but the
  // vitest run is a Node process and re-reading TZ is the only way to make
  // this assertion timezone-independent.
  const nodeEnv = (
    globalThis as unknown as { process: { env: Record<string, string | undefined> } }
  ).process.env;
  const originalTz = nodeEnv.TZ;

  afterEach(() => {
    vi.useRealTimers();
    nodeEnv.TZ = originalTz;
  });

  // Israel (UTC+2/+3) is the app's home timezone and the one the bug bit:
  // `toISOString()` serialises the UTC instant, so every moment between
  // local midnight and 02:00/03:00 reported YESTERDAY. New York covers the
  // mirror-image case for negative offsets (late evening reported TOMORROW),
  // so this pair fails against the old implementation whatever CI's TZ is.
  it.each(["Asia/Jerusalem", "America/New_York"])(
    "returns the LOCAL calendar date at both ends of the day (%s)",
    (tz) => {
      nodeEnv.TZ = tz;
      vi.useFakeTimers();

      vi.setSystemTime(new Date(2026, 2, 15, 0, 30));
      expect(todayISO()).toBe("2026-03-15");

      vi.setSystemTime(new Date(2026, 2, 15, 23, 30));
      expect(todayISO()).toBe("2026-03-15");
    },
  );

  it("counts months back from the LOCAL month in the first hours of one", () => {
    nodeEnv.TZ = "Asia/Jerusalem";
    vi.useFakeTimers();

    // 1 March 01:00 in Israel is still February in UTC.
    vi.setSystemTime(new Date(2026, 2, 1, 1, 0));
    expect(monthsAgoKey(0)).toBe("2026-03");
    expect(monthsAgoKey(1)).toBe("2026-02");
    expect(monthsAgoKey(12)).toBe("2025-03");
  });

  it("lands in the month asked for from a day that month does not have", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 31, 12, 0));
    expect(monthsAgoKey(1)).toBe("2026-04");
    expect(monthsAgoKey(3)).toBe("2026-02");
  });

  it("zero-pads single-digit months and days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 3, 12, 0));
    expect(todayISO()).toBe("2026-01-03");
  });
});

describe("DATE_FORMAT", () => {
  it("is dd/MM/yyyy", () => {
    expect(DATE_FORMAT).toBe("dd/MM/yyyy");
  });
});

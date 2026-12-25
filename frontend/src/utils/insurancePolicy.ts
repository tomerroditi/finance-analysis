/**
 * Readers for the JSON and text a pension provider's scrape stores on a policy
 * and its deposits: investment tracks, insurance covers and deposit memos.
 */
import type { InsuranceAccount } from "../services/api";

/** A deposit (or withdrawal) row of a pension policy. */
export interface InsuranceTransaction {
  unique_id: number;
  date: string;
  description: string;
  amount: number;
  account_number: string;
  memo: string | null;
}

export interface Track {
  name: string;
  yield_pct: number | null;
  allocation_pct: number | null;
  sum: number | null;
}

interface Cover {
  title: string;
  desc: string;
  sum: number | { value: number; currency: string } | null;
}

export interface DepositBreakdown {
  employee: number | null;
  employer: number | null;
  compensation: number | null;
}

/** Money held in one investment track across every fund. */
export interface TrackShare {
  name: string;
  amount: number;
  /** Share of all track money, 0..1. */
  share: number;
}

/** A JSON list stored in a text column; empty when absent or unreadable. */
export function parseList<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The investment tracks a policy's money sits in. */
export function parseTracks(json: string | null): Track[] {
  return parseList<Track>(json);
}

/** The policy's insurance covers, each amount unwrapped to a plain number. */
export function parseCovers(json: string | null): { title: string; desc: string; amount: number }[] {
  return parseList<Cover>(json).map(({ title, desc, sum }) => ({
    title,
    desc,
    amount: (sum !== null && typeof sum === "object" ? sum.value : sum) ?? 0,
  }));
}

/** Who paid what part of a pension deposit, read off the provider's memo. */
export function parseDepositMemo(memo: string | null): DepositBreakdown {
  const result: DepositBreakdown = { employee: null, employer: null, compensation: null };
  for (const part of (memo ?? "").split("/")) {
    const match = part.trim().match(/^(.+?):\s*([\d.]+)$/);
    if (!match) continue;
    const amount = parseFloat(match[2]);
    if (match[1].includes("עובד")) result.employee = amount;
    else if (match[1].includes("מעסיק")) result.employer = amount;
    else if (match[1].includes("פיצויים")) result.compensation = amount;
  }
  return result;
}

/** Where the household's pension money is invested, largest track first. */
export function trackShares(accounts: InsuranceAccount[]): TrackShare[] {
  const totals = new Map<string, number>();
  for (const track of accounts.flatMap((a) => parseTracks(a.investment_tracks))) {
    if ((track.sum ?? 0) > 0) {
      totals.set(track.name, (totals.get(track.name) ?? 0) + (track.sum ?? 0));
    }
  }
  const total = [...totals.values()].reduce((s, v) => s + v, 0);
  return [...totals]
    .map(([name, amount]) => ({ name, amount, share: amount / total }))
    .sort((a, b) => b.amount - a.amount);
}

import { describe, expect, it } from "vitest";
import type { InsuranceAccount } from "../services/api";
import { parseCovers, parseDepositMemo, parseTracks, trackShares } from "./insurancePolicy";

const fund = (tracks: unknown) =>
  ({ investment_tracks: JSON.stringify(tracks) }) as InsuranceAccount;

describe("insurancePolicy", () => {
  it("reads unreadable or missing JSON as nothing", () => {
    expect(parseTracks(null)).toEqual([]);
    expect(parseTracks("{not json")).toEqual([]);
    expect(parseCovers('{"a":1}')).toEqual([]);
  });

  it("unwraps a cover's amount whichever shape the provider used", () => {
    const covers = parseCovers(
      JSON.stringify([
        { title: "a", desc: "", sum: 5 },
        { title: "b", desc: "", sum: { value: 7, currency: "ILS" } },
        { title: "c", desc: "", sum: null },
      ]),
    );
    expect(covers.map((c) => c.amount)).toEqual([5, 7, 0]);
  });

  it("splits a deposit memo into who paid it", () => {
    expect(parseDepositMemo("עובד: 100 / מעסיק: 120.5 / פיצויים: 80")).toEqual({
      employee: 100,
      employer: 120.5,
      compensation: 80,
    });
    expect(parseDepositMemo(null).employee).toBeNull();
  });

  it("adds up one track held in several funds and orders by size", () => {
    const shares = trackShares([
      fund([{ name: "Bonds", sum: 100 }, { name: "S&P 500", sum: 150 }]),
      fund([{ name: "S&P 500", sum: 150 }, { name: "Empty", sum: 0 }]),
    ]);
    expect(shares).toEqual([
      { name: "S&P 500", amount: 300, share: 0.75 },
      { name: "Bonds", amount: 100, share: 0.25 },
    ]);
  });
});

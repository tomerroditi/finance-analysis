import { describe, it, expect } from "vitest";
import { debtChart, TOTAL_DEBT_KEY } from "./debtOverTime";

describe("debtChart", () => {
  it("keeps two loans that share a name on lines of their own", () => {
    const { lines, rows } = debtChart({
      series: [
        { name: "Car Loan", points: [{ date: "2026-01-01", balance: 50000 }] },
        { name: "Car Loan", points: [{ date: "2026-01-01", balance: 8000 }] },
      ],
      total: [{ date: "2026-01-01", balance: 58000 }],
    });

    expect(lines.map((l) => l.name)).toEqual(["Car Loan", "Car Loan"]);
    expect(lines[0].key).not.toBe(lines[1].key);
    expect(rows).toEqual([
      {
        date: "2026-01-01",
        [lines[0].key]: 50000,
        [lines[1].key]: 8000,
        [TOTAL_DEBT_KEY]: 58000,
      },
    ]);
  });

  it("never puts a loan's name in a key, where Recharts would read its dots as a path", () => {
    const { lines } = debtChart({
      series: [{ name: "Prime + 0.5%", points: [] }],
      total: [],
    });

    expect(lines[0].key).not.toContain(".");
  });

  it("merges the loans' dates into one sorted axis", () => {
    const { rows } = debtChart({
      series: [
        { name: "A", points: [{ date: "2026-03-01", balance: 1 }] },
        { name: "B", points: [{ date: "2026-01-01", balance: 2 }] },
      ],
      total: [],
    });

    expect(rows.map((r) => r.date)).toEqual(["2026-01-01", "2026-03-01"]);
  });

  it("has nothing to draw before the answer arrives", () => {
    expect(debtChart(undefined)).toEqual({ lines: [], rows: [] });
  });
});

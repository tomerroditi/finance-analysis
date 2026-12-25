import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { MonthTrendStrip, type MonthTrendPoint } from "./MonthTrendStrip";

const point = (month: number, actual: number, budget = 10_000): MonthTrendPoint => ({
  year: 2026,
  month,
  budget,
  actual,
});

function columns(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
}

function barOf(column: HTMLElement) {
  return column.querySelector<HTMLElement>("span.relative > span:first-child")!;
}

function markOf(column: HTMLElement) {
  return column.querySelector<HTMLElement>('[data-testid="month-budget-mark"]');
}

describe("MonthTrendStrip", () => {
  it("draws one column per month and marks the viewed one", () => {
    const { container } = render(
      <MonthTrendStrip
        points={[point(9, 8000), point(10, 9000), point(11, 7000)]}
        year={2026}
        month={10}
        onSelect={() => {}}
      />,
    );
    const cols = columns(container);
    expect(cols).toHaveLength(3);
    expect(cols[1].getAttribute("aria-current")).toBe("date");
    expect(cols[0].getAttribute("aria-current")).toBeNull();
  });

  it("opens the month a column is for", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <MonthTrendStrip points={[point(9, 1), point(10, 1)]} year={2026} month={10} onSelect={onSelect} />,
    );
    fireEvent.click(columns(container)[0]);
    expect(onSelect).toHaveBeenCalledWith(2026, 9);
  });

  it("caps an anomalous month and hatches its tip instead of flattening the rest", () => {
    const { container } = render(
      <MonthTrendStrip
        points={[point(7, 8000), point(8, 9000), point(9, 8500), point(10, 90_000)]}
        year={2026}
        month={10}
        onSelect={() => {}}
      />,
    );
    const cols = columns(container);
    const anomaly = barOf(cols[3]);
    expect(anomaly.dataset.capped).toBe("true");
    expect(anomaly.style.background).toContain("repeating-linear-gradient");
    expect(anomaly.style.borderTop).toContain("dashed");
    // An ordinary month keeps most of the height rather than ~10% of it.
    expect(parseFloat(barOf(cols[0]).style.height)).toBeGreaterThan(20);
    expect(barOf(cols[0]).dataset.capped).toBeUndefined();
  });

  it("never clips the budget mark, however far budgets sit above spending", () => {
    const { container } = render(
      <MonthTrendStrip
        points={[point(9, 1000, 28_000), point(10, 1200, 30_000)]}
        year={2026}
        month={10}
        onSelect={() => {}}
      />,
    );
    const [low, high] = columns(container).map((col) => parseFloat(markOf(col)!.style.bottom));
    expect(low).toBeLessThan(high);
  });

  it("colours a month over its budget apart from one within it", () => {
    const { container } = render(
      <MonthTrendStrip points={[point(9, 12_000), point(10, 8000)]} year={2026} month={10} onSelect={() => {}} />,
    );
    const cols = columns(container);
    expect(cols[0].dataset.over).toBe("true");
    expect(cols[1].dataset.over).toBeUndefined();
  });

  it("renders nothing without months", () => {
    const { container } = render(
      <MonthTrendStrip points={[]} year={2026} month={10} onSelect={() => {}} />,
    );
    expect(container.innerHTML).toBe("");
  });
});

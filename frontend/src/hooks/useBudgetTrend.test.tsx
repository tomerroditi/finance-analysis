import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { budgetApi } from "../services/api";
import { useBudgetTrend } from "./useBudgetTrend";
import { DemoModeProvider } from "../context/DemoModeContext";

vi.mock("../services/api", () => ({
  budgetApi: { getAnalysis: vi.fn(), getTrend: vi.fn() },
  testingApi: {
    getDemoModeStatus: vi
      .fn()
      .mockResolvedValue({ data: { demo_mode: false, forced: false } }),
  },
}));

const getAnalysis = budgetApi.getAnalysis as Mock;
const getTrend = budgetApi.getTrend as Mock;

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <DemoModeProvider>{children}</DemoModeProvider>
    </QueryClientProvider>
  );
}

/** The hook is always rendered for 2026-06, the last point of every series. */
function renderTrend(months = 1) {
  return renderHook(() => useBudgetTrend(2026, 6, months), {
    wrapper: createWrapper(),
  });
}

/** One `/budget/trend` point, as the backend returns it. */
function trendPoint(
  year: number,
  month: number,
  budget: number,
  actual: number,
) {
  return { year, month, budget, actual, rules: {}, limits: {} };
}

describe("useBudgetTrend", () => {
  beforeEach(() => {
    getAnalysis.mockReset();
    getTrend.mockReset();
    getAnalysis.mockResolvedValue({ data: { rules: [] } });
    getTrend.mockResolvedValue({ data: [] });
  });

  it("asks the backend once for the whole series", async () => {
    // The series used to be one analysis request per month — twelve for the
    // budget page's sparkline, all re-fired by the global invalidation after
    // every mutation, which is what starved `/budget/overview`.
    getTrend.mockResolvedValue({
      data: [
        trendPoint(2026, 4, 10000, 4000),
        trendPoint(2026, 5, 10000, 4500),
        trendPoint(2026, 6, 10000, 5000),
      ],
    });

    const { result } = renderTrend(3);

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(getTrend).toHaveBeenCalledTimes(1);
    expect(getTrend).toHaveBeenCalledWith(2026, 6, 3, false);
    expect(result.current.data).toHaveLength(3);
  });

  it("uses the Total Budget row's amount as the budget, not the sum of the per-category rules", async () => {
    // Total Budget cap (10000) is deliberately larger than the sum of the
    // per-category rule amounts (Food 2000 + Transport 1000 = 3000): the
    // headroom is unallocated. Summing the category rules would report 3000;
    // the budget bar must read the 10000 cap instead.
    getAnalysis.mockResolvedValue({
      data: {
        rules: [
          { rule: { name: "Total Budget", amount: 10000 }, current_amount: 5000 },
          { rule: { name: "Food", amount: 2000 }, current_amount: 1500 },
          { rule: { name: "Transport", amount: 1000 }, current_amount: 800 },
          { rule: { name: "Other Expenses", amount: 7000 }, current_amount: 2700 },
        ],
      },
    });
    getTrend.mockResolvedValue({ data: [trendPoint(2026, 6, 10000, 5000)] });

    const { result } = renderTrend();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const point = result.current.data.at(-1)!;
    expect(point.budget).toBe(10000);
    // Actual is the month's total spend from the Total Budget row (5000),
    // not the sum of the per-category rows (1500 + 800 = 2300), which would
    // drop the "Other Expenses" spend.
    expect(point.actual).toBe(5000);
  });

  it("still finds the total once the user has renamed it", async () => {
    getAnalysis.mockResolvedValue({
      data: {
        rules: [
          {
            rule: { name: "Household", category: "Total Budget", amount: 10000 },
            current_amount: 5000,
          },
          { rule: { name: "Food", category: "Food", amount: 2000 }, current_amount: 1500 },
        ],
      },
    });
    getTrend.mockResolvedValue({ data: [trendPoint(2026, 6, 0, 0)] });

    const { result } = renderTrend();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data.at(-1)).toMatchObject({ budget: 10000, actual: 5000 });
  });

  it("plots nothing spent, not its opposite, when refunds outweighed the spending", async () => {
    getAnalysis.mockResolvedValue({
      data: {
        rules: [
          { rule: { name: "Total Budget", amount: 10000 }, current_amount: -700 },
        ],
      },
    });
    getTrend.mockResolvedValue({ data: [trendPoint(2026, 6, 10000, 0)] });

    const { result } = renderTrend();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data.at(-1)).toMatchObject({ budget: 10000, actual: 0 });
  });

  it("plots zeros for a month with no budget rules at all", async () => {
    getTrend.mockResolvedValue({ data: [trendPoint(2026, 6, 0, 0)] });

    const { result } = renderTrend();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const point = result.current.data.at(-1)!;
    expect(point.budget).toBe(0);
    expect(point.actual).toBe(0);
  });

  it("prefers the analysis figures for the month being viewed", async () => {
    // `/budget/trend` is read-only; `/budget/analysis` auto-fills an empty
    // current or future month by copying the previous month's rules. Without
    // this overlay the first visit to a brand-new month would plot a zero bar
    // for it, and keep plotting one until something else invalidated the
    // trend.
    getTrend.mockResolvedValue({
      data: [trendPoint(2026, 5, 10000, 4500), trendPoint(2026, 6, 0, 0)],
    });
    getAnalysis.mockResolvedValue({
      data: {
        rules: [
          { rule: { name: "Total Budget", amount: 10000 }, current_amount: 5000 },
        ],
      },
    });

    const { result } = renderTrend(2);

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // The earlier month keeps the trend's own numbers…
    expect(result.current.data[0]).toMatchObject({ budget: 10000, actual: 4500 });
    // …while the viewed month takes the auto-filled ones.
    expect(result.current.data[1]).toMatchObject({ budget: 10000, actual: 5000 });
  });

  it("reports no data when every month is empty", async () => {
    getTrend.mockResolvedValue({
      data: [trendPoint(2026, 5, 0, 0), trendPoint(2026, 6, 0, 0)],
    });

    const { result } = renderTrend(2);

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.hasData).toBe(false);
  });
});

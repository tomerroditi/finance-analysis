import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NetWorthGrowthSection } from "./NetWorthGrowthSection";
import {
  savingsGoalsApi,
  testingApi,
  type YearlyGrowth,
  type YearlyGrowthYear,
} from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";

/**
 * The head of the goals card: how much net worth grew this year against its
 * target, how much of that the goals still hold, the years before it, and the
 * inline editor that sets the target.
 */

function makeYear(overrides: Partial<YearlyGrowthYear> = {}): YearlyGrowthYear {
  return {
    year: 2026,
    growth: 90000,
    put_aside: 70000,
    investment_growth: 20000,
    target: 120000,
    is_current: true,
    ...overrides,
  };
}

function makeGrowth(
  thisYear: Partial<YearlyGrowthYear> = {},
  overrides: Partial<YearlyGrowth> = {},
): YearlyGrowth {
  return {
    current_year: 2026,
    years: [
      makeYear({ year: 2024, growth: -12000, target: null, is_current: false }),
      makeYear({ year: 2025, growth: 45000, target: 100000, is_current: false }),
      makeYear(thisYear),
    ],
    in_goals: 0,
    left_after_goals: 90000,
    pace: { expected_by_today: 80000, ahead_by: 10000, needed_per_month: 10000, months_left: 3 },
    ...overrides,
  };
}

async function renderSection(data: YearlyGrowth) {
  vi.spyOn(savingsGoalsApi, "getYearly").mockResolvedValue({
    data,
  } as Awaited<ReturnType<typeof savingsGoalsApi.getYearly>>);
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <NetWorthGrowthSection />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
  return screen.findByTestId("yearly-growth");
}

/** The width of one part of the bar, as a percentage. */
function widthOf(section: HTMLElement, testId: string): number {
  return parseFloat(within(section).getByTestId(testId).style.width);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("NetWorthGrowthSection", () => {
  describe("growth against the target", () => {
    it("shows the growth, its target, what is left and where it came from", async () => {
      const section = await renderSection(makeGrowth());

      expect(within(section).getByText("Net worth growth in 2026")).toBeInTheDocument();
      expect(within(section).getByTestId("yearly-growth-amount").textContent).toMatch(/\+90,000/);
      expect(section.textContent).toMatch(/of a .*120,000.* target/);
      expect(section.textContent).toMatch(/30,000.* to go/);
      // The split waits behind the title's info button.
      const split = within(within(section).getByTestId("growth-split"));
      const panel = split.getByTestId("info-tooltip-panel");
      expect(panel.className).toMatch(/(^| )hidden( |$)/);
      fireEvent.click(split.getByRole("button"));
      expect(panel.className).not.toMatch(/(^| )hidden( |$)/);
      expect(panel.textContent).toMatch(/70K.*put aside.*20K.*investment growth/);
      expect(widthOf(section, "growth-bar-free")).toBeCloseTo(75);
    });

    it("says what each month needs when the year is behind", async () => {
      const section = await renderSection(
        makeGrowth(
          {},
          {
            pace: {
              expected_by_today: 100000,
              ahead_by: -10000,
              needed_per_month: 10000,
              months_left: 3,
            },
          },
        ),
      );

      expect(section.textContent).toMatch(/Behind pace.*10,000.*\/mo/);
    });

    it("says only what is left in the year's last month", async () => {
      const section = await renderSection(
        makeGrowth(
          {},
          {
            pace: {
              expected_by_today: 119000,
              ahead_by: -29000,
              needed_per_month: 30000,
              months_left: 1,
            },
          },
        ),
      );

      expect(section.textContent).toMatch(/30,000.* to go/);
      expect(section.textContent).not.toContain("Behind pace");
    });

    it("celebrates a target that was passed", async () => {
      const section = await renderSection(
        makeGrowth({ growth: 130000 }, { left_after_goals: 130000 }),
      );

      expect(section.textContent).toContain("Target reached");
      expect(widthOf(section, "growth-bar-free")).toBe(100);
    });

    it("shows a year that lost money in red, with an empty bar", async () => {
      const section = await renderSection(
        makeGrowth(
          { growth: -4000 },
          {
            left_after_goals: -4000,
            pace: {
              expected_by_today: 92000,
              ahead_by: -96000,
              needed_per_month: 41333,
              months_left: 3,
            },
          },
        ),
      );

      const amount = within(section).getByTestId("yearly-growth-amount");
      expect(amount.textContent).toMatch(/-4,000/);
      expect(amount.className).toContain("text-red-400");
      expect(within(section).queryByTestId("growth-bar-free")).toBeNull();
    });

    it("leaves out the split when investments did not move", async () => {
      const section = await renderSection(makeGrowth({ investment_growth: 0, put_aside: 90000 }));

      expect(within(section).queryByTestId("growth-split")).toBeNull();
    });
  });

  describe("the part the goals hold", () => {
    it("ends the bar with it and says what is left after the goals", async () => {
      const section = await renderSection(
        makeGrowth({}, { in_goals: 30000, left_after_goals: 60000 }),
      );

      expect(widthOf(section, "growth-bar-free")).toBeCloseTo(50);
      expect(widthOf(section, "growth-bar-goals")).toBeCloseTo(25);
      expect(within(section).getByTestId("growth-left-after-goals").textContent).toMatch(
        /Left after goals.*60,000/,
      );
      expect(within(section).getByTestId("growth-in-goals").textContent).toMatch(/30,000/);
    });

    it("splits the growth itself when there is no target", async () => {
      const section = await renderSection(
        makeGrowth({ target: null }, { in_goals: 30000, left_after_goals: 60000, pace: null }),
      );

      expect(widthOf(section, "growth-bar-free")).toBeCloseTo(66.67, 1);
      expect(widthOf(section, "growth-bar-goals")).toBeCloseTo(33.33, 1);
    });

    it("goes red when the goals hold more than the year grew", async () => {
      const section = await renderSection(
        makeGrowth({ growth: 20000 }, { in_goals: 30000, left_after_goals: -10000 }),
      );

      const left = within(section).getByTestId("growth-left-after-goals");
      expect(left.querySelector(".text-red-400")?.textContent).toMatch(/-10,000/);
      // The bar has no green part, so its legend names none.
      expect(left.querySelector(".bg-emerald-500")).toBeNull();
      expect(within(section).queryByTestId("growth-bar-free")).toBeNull();
      expect(widthOf(section, "growth-bar-goals")).toBeCloseTo(16.67, 1);
    });

    it("says nothing about goals while they hold none of it", async () => {
      const section = await renderSection(makeGrowth());

      expect(within(section).queryByTestId("growth-bar-goals")).toBeNull();
      expect(within(section).queryByTestId("growth-left-after-goals")).toBeNull();
    });
  });

  describe("the years before", () => {
    it("labels each year's bar with its growth, a losing year in red", async () => {
      const section = await renderSection(makeGrowth());

      const years = within(section).getByTestId("growth-years");
      expect(years.textContent).toMatch(/-12K.*2024.*\+45K.*2025.*\+90K.*2026/);
      expect(years.querySelector(".text-red-400")?.textContent).toMatch(/-12K/);
    });

    it("compares nothing in the first year on record", async () => {
      const section = await renderSection(
        makeGrowth({}, { years: [makeYear(), makeYear({ year: 2025, growth: 0, is_current: false })].reverse() }),
      );

      expect(within(section).queryByTestId("growth-years")).toBeNull();
    });
  });

  describe("the target editor", () => {
    function stubSave() {
      return vi.spyOn(savingsGoalsApi, "setYearlyTarget").mockResolvedValue({
        data: makeGrowth(),
      } as Awaited<ReturnType<typeof savingsGoalsApi.setYearlyTarget>>);
    }

    it("offers to set a target when the year has none", async () => {
      const section = await renderSection(makeGrowth({ target: null }, { pace: null }));

      expect(within(section).getByRole("button", { name: /set target/i })).toBeInTheDocument();
      expect(section.textContent).not.toMatch(/to go|Behind pace/);
    });

    it("saves the target typed into it", async () => {
      const section = await renderSection(makeGrowth());
      const update = stubSave();

      fireEvent.click(within(section).getByRole("button", { name: /edit target/i }));
      fireEvent.change(within(section).getByLabelText(/growth target for 2026/i), {
        target: { value: "150000" },
      });
      fireEvent.click(within(section).getByRole("button", { name: /save/i }));

      await waitFor(() => expect(update).toHaveBeenCalledWith(2026, 150000));
    });

    it("clears the target when it is left empty", async () => {
      const section = await renderSection(makeGrowth());
      const update = stubSave();

      fireEvent.click(within(section).getByRole("button", { name: /edit target/i }));
      fireEvent.change(within(section).getByLabelText(/growth target for 2026/i), {
        target: { value: "" },
      });
      fireEvent.click(within(section).getByRole("button", { name: /save/i }));

      await waitFor(() => expect(update).toHaveBeenCalledWith(2026, null));
    });
  });
});

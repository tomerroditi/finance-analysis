import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { GoalsSection } from "./GoalsSection";
import {
  savingsGoalsApi,
  taggingApi,
  testingApi,
  type SavingsGoal,
  type SavingsGoalEntry,
  type SavingsGoalFreeCash,
  type SavingsGoalTimeline,
  type YearlyGrowth,
} from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";
import type { ConfirmOptions } from "../../context/DialogContext";

/**
 * GoalsSection lists goals the user funds by hand. A row shows its progress and
 * this month's suggested funding; tapping it opens the rest — money in and out
 * as dated entries, each with an undo, and a menu of occasional actions.
 * Finished goals fold into one line. Above the goals, bank and cash split into
 * what they hold and what is free, which goes red when more is set aside than
 * there is, with a confirmed "Cover it" plan.
 *
 * The `is_closed` / `is_achieved` flags arrive from SQLite as 0/1 integers, so
 * the row markup must guard them with `!!` — a bare `{0 && <Icon/>}` renders
 * the literal string "0" beside the goal name.
 */

const { confirmMock, notifyError } = vi.hoisted(() => ({
  confirmMock: vi.fn(async (_options: ConfirmOptions) => true),
  notifyError: vi.fn(),
}));

vi.mock("../../context/DialogContext", () => ({
  useConfirm: () => confirmMock,
  useNotify: () => ({ error: notifyError, info: vi.fn() }),
}));

function makeGoal(overrides: Partial<SavingsGoal> = {}): SavingsGoal {
  return {
    id: 1,
    name: "Vacation",
    target_amount: 10000,
    priority: 0,
    monthly_amount: null,
    start_month: "2026-01",
    target_date: null,
    contribution_category: null,
    contribution_tags: null,
    utilization_category: null,
    utilization_tags: null,
    status: "active",
    closed_month: null,
    notes: null,
    added: 2500,
    income: 0,
    spent: 0,
    saved: 2500,
    balance: 2500,
    available: 2500,
    owed: 0,
    remaining: 7500,
    progress_pct: 25,
    is_achieved: false,
    is_closed: false,
    months_remaining: null,
    monthly_needed: null,
    is_past_due: false,
    added_this_month: 0,
    suggested_this_month: 0,
    entries: [],
    ...overrides,
  };
}

function makeEntry(overrides: Partial<SavingsGoalEntry> = {}): SavingsGoalEntry {
  return {
    id: 100,
    goal_id: 1,
    date: "2026-09-01",
    amount: 500,
    source: "manual",
    note: null,
    ...overrides,
  };
}

/** A resolved axios-shaped answer carrying the whole goal list. */
function listAnswer(goals: SavingsGoal[] = []) {
  return { data: goals } as Awaited<ReturnType<typeof savingsGoalsApi.addEntry>>;
}

async function renderGoals(
  goals: SavingsGoal[],
  pool: Partial<SavingsGoalFreeCash> = {},
  timeline: Partial<SavingsGoalTimeline> = {},
) {
  vi.spyOn(savingsGoalsApi, "getAll").mockResolvedValue({
    data: goals,
  } as Awaited<ReturnType<typeof savingsGoalsApi.getAll>>);

  // The history panel fetches as soon as it is expanded, so the timeline is
  // stubbed here rather than per test — an unmocked call would hit the network.
  vi.spyOn(savingsGoalsApi, "getTimeline").mockResolvedValue({
    data: {
      has_goals: true,
      total_months: 0,
      months: [],
      goals: [],
      ...timeline,
    },
  } as Awaited<ReturnType<typeof savingsGoalsApi.getTimeline>>);

  vi.spyOn(savingsGoalsApi, "getFreeCash").mockResolvedValue({
    data: {
      free_cash: 0,
      earmarked: 0,
      liquid: 0,
      has_goals: false,
      shortfall: 0,
      cover_plan: [],
      ...pool,
    },
  } as Awaited<ReturnType<typeof savingsGoalsApi.getFreeCash>>);

  // The net worth growth section heads the card; its own tests cover it.
  const yearly: YearlyGrowth = {
    current_year: 2026,
    years: [
      {
        year: 2026,
        growth: 0,
        put_aside: 0,
        investment_growth: 0,
        target: null,
        is_current: true,
      },
    ],
    in_goals: 0,
    left_after_goals: 0,
    pace: null,
  };
  vi.spyOn(savingsGoalsApi, "getYearly").mockResolvedValue({
    data: yearly,
  } as Awaited<ReturnType<typeof savingsGoalsApi.getYearly>>);

  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <MemoryRouter>
          <GoalsSection />
        </MemoryRouter>
      </DemoModeProvider>
    </QueryClientProvider>,
  );
  await screen.findByTestId("goals-list");
  return result;
}

/** Expand the collapsed-by-default month-by-month panel. */
function expandHistory() {
  fireEvent.click(screen.getByRole("button", { name: /month by month/i }));
}

/** The row container for a goal, found by walking up from its name. */
function rowFor(name: string): HTMLElement {
  const label = within(screen.getByTestId("goals-list")).getByText(name);
  return label.closest("div.group") as HTMLElement;
}

/** The goals' names, top to bottom, as the list shows them. */
function shownOrder(): (string | null | undefined)[] {
  return Array.from(screen.getByTestId("goals-list").querySelectorAll("div.group")).map(
    (row) => row.querySelector("button")?.textContent,
  );
}

/** Tap a goal's row, which opens it — or closes it again. */
function toggleRow(name: string) {
  fireEvent.click(within(rowFor(name)).getByRole("button", { name }));
}

/** The open "More actions" menu, which is portaled out of the card. */
function menu() {
  return within(screen.getByTestId("row-actions-menu"));
}

/** Open a goal's row and its menu. */
function openMenu(name: string) {
  toggleRow(name);
  fireEvent.click(within(rowFor(name)).getByRole("button", { name: /more actions/i }));
}

/** Pick one action from a goal's menu. */
function choose(name: string, action: RegExp) {
  openMenu(name);
  fireEvent.click(menu().getByRole("menuitem", { name: action }));
}

/** Unfold the finished goals. */
function showFinished() {
  fireEvent.click(screen.getByTestId("goals-finished-toggle"));
}

beforeEach(() => {
  vi.restoreAllMocks();
  confirmMock.mockReset();
  confirmMock.mockImplementation(async () => true);
  notifyError.mockClear();
});

describe("GoalsSection", () => {
  describe("the list", () => {
    it("offers no move past either end", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "First", priority: 0 }),
        makeGoal({ id: 2, name: "Second", priority: 1 }),
      ]);

      openMenu("First");
      expect(menu().queryByRole("menuitem", { name: /move up/i })).toBeNull();
      expect(menu().getByRole("menuitem", { name: /move down/i })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      openMenu("Second");
      expect(menu().getByRole("menuitem", { name: /move up/i })).toBeInTheDocument();
      expect(menu().queryByRole("menuitem", { name: /move down/i })).toBeNull();
    });

    it("moves the row at once and persists the new order", async () => {
      const reorder = vi
        .spyOn(savingsGoalsApi, "reorder")
        .mockReturnValue(new Promise(() => {}));
      await renderGoals([
        makeGoal({ id: 7, name: "First", priority: 0 }),
        makeGoal({ id: 9, name: "Second", priority: 1 }),
      ]);
      expect(shownOrder()).toEqual(["First", "Second"]);

      choose("Second", /move up/i);

      await waitFor(() => expect(reorder).toHaveBeenCalledWith([9, 7]));
      // The order is the user's answer, not the server's: it lands first.
      await waitFor(() => expect(shownOrder()).toEqual(["Second", "First"]));
    });

    it("moves past a finished goal the list does not show", async () => {
      const reorder = vi
        .spyOn(savingsGoalsApi, "reorder")
        .mockReturnValue(new Promise(() => {}));
      await renderGoals([
        makeGoal({ id: 1, name: "First", priority: 0 }),
        makeGoal({ id: 2, name: "Done", priority: 1, is_closed: true, status: "closed" }),
        makeGoal({ id: 3, name: "Second", priority: 2 }),
      ]);

      choose("Second", /move up/i);

      await waitFor(() => expect(reorder).toHaveBeenCalledWith([3, 2, 1]));
    });

    it("opens one goal at a time, and closes it on a second tap", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "First" }),
        makeGoal({ id: 2, name: "Second" }),
      ]);
      expect(screen.queryByTestId("goal-details")).toBeNull();

      toggleRow("First");
      expect(within(rowFor("First")).getByTestId("goal-details")).toBeInTheDocument();
      toggleRow("Second");
      expect(within(rowFor("First")).queryByTestId("goal-details")).toBeNull();
      expect(within(rowFor("Second")).getByTestId("goal-details")).toBeInTheDocument();
      toggleRow("Second");
      expect(screen.queryByTestId("goal-details")).toBeNull();
    });
  });

  describe("finished goals", () => {
    it("fold into one line: closed ones, and filled ones with nothing left in them", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "Running" }),
        makeGoal({ id: 2, name: "Closed", is_closed: true, status: "closed" }),
        makeGoal({ id: 3, name: "Spent", is_achieved: true, saved: 10000, spent: 10000, available: 0 }),
        makeGoal({ id: 4, name: "Filled", is_achieved: true, saved: 10000, available: 10000 }),
      ]);

      expect(shownOrder()).toEqual(["Running", "Filled"]);
      const fold = screen.getByTestId("goals-finished-toggle");
      expect(fold.textContent).toContain("2 finished goals");
      expect(fold).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(fold);

      expect(fold).toHaveAttribute("aria-expanded", "true");
      expect(shownOrder()).toEqual(["Running", "Filled", "Closed", "Spent"]);
    });

    it("are not mentioned while there are none", async () => {
      await renderGoals([makeGoal({ name: "Running" })]);

      expect(screen.queryByTestId("goals-finished-toggle")).toBeNull();
    });
  });

  describe("status line precedence", () => {
    it("shows the remaining amount for a plain in-progress goal", async () => {
      await renderGoals([makeGoal({ name: "Plain" })]);
      expect(rowFor("Plain").textContent).toContain("to go");
    });

    it("prefers the monthly schedule when the goal has a target date", async () => {
      await renderGoals([
        makeGoal({
          name: "Dated",
          target_date: "2027-11-15",
          months_remaining: 5,
          monthly_needed: 1500,
        }),
      ]);
      const text = rowFor("Dated").textContent ?? "";
      expect(text).toMatch(/Needs .*1\.5K.*\/mo by Nov 2027/);
      expect(text).not.toContain("to go");
    });

    it("says a goal past its target date is short instead of asking for 0 months", async () => {
      await renderGoals([
        makeGoal({
          name: "Late",
          target_date: "2026-01-31",
          months_remaining: 0,
          monthly_needed: 5307,
          remaining: 5307,
          is_past_due: true,
        }),
      ]);
      const text = rowFor("Late").textContent ?? "";
      expect(text).toContain("target date passed");
      expect(text).not.toContain("/mo");
    });

    it("asks for what is left this month when the target date is this month", async () => {
      await renderGoals([
        makeGoal({
          name: "Soon",
          target_date: "2026-12-31",
          months_remaining: 0,
          monthly_needed: 900,
        }),
      ]);
      const text = rowFor("Soon").textContent ?? "";
      expect(text).toContain("still needed this month");
      expect(text).not.toContain("/mo");
    });

    it("prefers achieved over the schedule", async () => {
      await renderGoals([
        makeGoal({
          name: "Done",
          is_achieved: true,
          target_date: "2027-11-15",
          months_remaining: 5,
          monthly_needed: 1500,
        }),
      ]);
      const text = rowFor("Done").textContent ?? "";
      expect(text).toContain("Achieved");
      expect(text).not.toContain("/mo");
    });

    it("says achieved on the line of the figures, not on one of its own", async () => {
      await renderGoals([makeGoal({ name: "Done", is_achieved: true })]);

      const row = within(rowFor("Done"));
      expect(row.getByText(/Achieved/).parentElement).toBe(
        row.getByTestId("goal-balance").parentElement,
      );
      expect(row.getByTestId("goal-figures").querySelectorAll("p")).toHaveLength(1);
    });

    it("prefers closed over achieved", async () => {
      await renderGoals([
        makeGoal({ name: "Spent", is_achieved: true, is_closed: true, status: "closed" }),
      ]);
      showFinished();
      const text = rowFor("Spent").textContent ?? "";
      expect(text).toContain("Closed");
      expect(text).not.toContain("Achieved");
    });
  });

  describe("SQLite boolean rendering", () => {
    it("never leaks a literal 0 next to the goal name", async () => {
      await renderGoals([
        makeGoal({
          name: "Vacation",
          is_achieved: 0 as unknown as boolean,
          is_closed: 0 as unknown as boolean,
        }),
      ]);

      const header = within(screen.getByTestId("goals-list")).getByText("Vacation")
        .parentElement as HTMLElement;
      expect(header.textContent).toBe("Vacation");
    });

    it("shows the check icon only once a goal is achieved", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "Open", is_achieved: false }),
        makeGoal({ id: 2, name: "Filled", is_achieved: true }),
      ]);

      expect(rowFor("Filled").querySelectorAll("svg.lucide-check")).toHaveLength(1);
      expect(rowFor("Open").querySelectorAll("svg.lucide-check")).toHaveLength(0);
    });
  });

  describe("figures", () => {
    it("shows what the goal holds against its target", async () => {
      await renderGoals([makeGoal({ name: "Trip", available: 2500, target_amount: 10000 })]);

      const balance = within(rowFor("Trip")).getByTestId("goal-balance");
      expect(balance.textContent).toMatch(/2\.5K.*10K/);
      // Opening the row gives the figures to the shekel.
      toggleRow("Trip");
      expect(balance.textContent).toMatch(/2,500.*10,000/);
    });

    it("shows what was saved, what is left to spend, and the spent part of the bar", async () => {
      await renderGoals([
        makeGoal({
          name: "Wedding",
          saved: 9000,
          spent: 4000,
          available: 5000,
          target_amount: 10000,
          progress_pct: 90,
        }),
      ]);

      const row = within(rowFor("Wedding"));
      expect(row.getByTestId("goal-balance").textContent).toMatch(/9K.*10K/);
      expect(row.getByTestId("goal-left-to-spend").textContent).toMatch(/5K.*left to spend/);
      expect(row.getByTestId("goal-bar-spent").style.width).toBe("40%");

      toggleRow("Wedding");
      expect(row.getByTestId("goal-details").textContent).toMatch(/4,000.*spent/);
    });

    it("rounds the spent and the held part where they meet, a hair apart", async () => {
      await renderGoals([
        makeGoal({
          name: "Wedding",
          saved: 9000,
          spent: 4000,
          available: 5000,
          target_amount: 10000,
          progress_pct: 90,
        }),
      ]);

      const spent = within(rowFor("Wedding")).getByTestId("goal-bar-spent");
      const held = within(rowFor("Wedding")).getByTestId("goal-bar-held");
      expect(held.style.width).toBe("50%");
      expect(spent.className).toContain("rounded-full");
      expect(held.className).toContain("rounded-full");
      expect(spent.parentElement?.className).toContain("gap-0.5");
    });

    it("draws only the spent part once everything saved is spent", async () => {
      await renderGoals([
        makeGoal({
          name: "Wedding",
          saved: 6000,
          spent: 6000,
          available: 0,
          target_amount: 10000,
          progress_pct: 60,
        }),
      ]);

      const row = within(rowFor("Wedding"));
      expect(row.getByTestId("goal-bar-spent").style.width).toBe("60%");
      expect(row.queryByTestId("goal-bar-held")).toBeNull();
    });

    it("draws no spent part while the goal has spent nothing", async () => {
      await renderGoals([makeGoal({ name: "Trip", available: 2500, target_amount: 10000 })]);

      expect(within(rowFor("Trip")).queryByTestId("goal-bar-spent")).toBeNull();
      expect(within(rowFor("Trip")).queryByTestId("goal-left-to-spend")).toBeNull();
    });

    it("says what was added this month, and nothing when nothing was", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "Busy", added_this_month: 400 }),
        makeGoal({ id: 2, name: "Quiet", added_this_month: 0 }),
      ]);

      toggleRow("Busy");
      expect(rowFor("Busy").textContent).toContain("added this month");
      toggleRow("Quiet");
      expect(rowFor("Quiet").textContent).not.toContain("added this month");
    });

    it("names what a goal spent ahead of its income", async () => {
      await renderGoals([
        makeGoal({
          name: "Wedding",
          contribution_category: "Other Income",
          balance: -5307,
          available: 0,
          owed: 5307,
          spent: 198878,
        }),
      ]);

      expect(
        within(rowFor("Wedding")).getByText(/spent ahead of its income/i).textContent,
      ).toMatch(/5\.3K/);
      // Nothing is left to spend, so the line does not say "0 left".
      expect(within(rowFor("Wedding")).queryByTestId("goal-left-to-spend")).toBeNull();
    });

    it("says nothing about owing when what it owes rounds to 0 ₪", async () => {
      await renderGoals([makeGoal({ name: "Wedding", owed: 0.35 })]);

      expect(within(rowFor("Wedding")).queryByText(/ahead of its income/i)).toBeNull();
    });

    it("keeps the progress bar inside 0–100%", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "Short", progress_pct: -33.4 }),
        makeGoal({ id: 2, name: "Over", progress_pct: 140 }),
      ]);

      const width = (name: string) =>
        within(rowFor(name)).getByTestId("goal-bar-held").style.width;
      expect(width("Short")).toBe("0%");
      expect(width("Over")).toBe("100%");
    });
  });

  describe("adding and taking out money", () => {
    /** Open a goal's row and its "Add money" / "Take out" form. */
    function openForm(name: string, action: RegExp) {
      toggleRow(name);
      fireEvent.click(within(rowFor(name)).getByRole("button", { name: action }));
    }

    it("adds money as a dated entry with an optional note", async () => {
      const addEntry = vi.spyOn(savingsGoalsApi, "addEntry").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ id: 3, name: "Trip" })]);

      openForm("Trip", /add money/i);
      fireEvent.change(screen.getByLabelText("Amount to add to Trip"), {
        target: { value: "500" },
      });
      fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Bonus" } });
      fireEvent.click(within(rowFor("Trip")).getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(addEntry).toHaveBeenCalledWith(3, 500, "Bonus"));
      // Saved, so the form closes.
      await waitFor(() =>
        expect(screen.queryByTestId("goal-entry-form")).not.toBeInTheDocument(),
      );
    });

    it("frees the row once the write lands, without waiting on a refetch", async () => {
      const goal = makeGoal({ id: 3, name: "Trip", suggested_this_month: 750 });
      vi.spyOn(savingsGoalsApi, "addEntry").mockResolvedValue(
        listAnswer([{ ...goal, added: 3000 }]),
      );
      await renderGoals([goal]);
      // Whatever refetches after the write never answers.
      vi.mocked(savingsGoalsApi.getFreeCash).mockReturnValue(new Promise(() => {}));
      vi.mocked(savingsGoalsApi.getYearly).mockReturnValue(new Promise(() => {}));

      openForm("Trip", /add money/i);
      fireEvent.change(screen.getByLabelText("Amount to add to Trip"), {
        target: { value: "500" },
      });
      fireEvent.click(within(rowFor("Trip")).getByRole("button", { name: /^save$/i }));

      await waitFor(() =>
        expect(screen.queryByTestId("goal-entry-form")).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(within(rowFor("Trip")).getByRole("button", { name: /^fund /i })).toBeEnabled(),
      );
      expect(savingsGoalsApi.getFreeCash).toHaveBeenCalledTimes(1);
    });

    it("takes money out as a negative entry", async () => {
      const addEntry = vi.spyOn(savingsGoalsApi, "addEntry").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ id: 3, name: "Trip", available: 2500 })]);

      openForm("Trip", /take out/i);
      fireEvent.change(screen.getByLabelText("Amount to take out of Trip"), {
        target: { value: "300" },
      });
      fireEvent.click(within(rowFor("Trip")).getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(addEntry).toHaveBeenCalledWith(3, -300, null));
    });

    it("won't take out more than the goal holds", async () => {
      const addEntry = vi.spyOn(savingsGoalsApi, "addEntry");
      await renderGoals([makeGoal({ id: 3, name: "Trip", available: 2500 })]);

      openForm("Trip", /take out/i);
      fireEvent.change(screen.getByLabelText("Amount to take out of Trip"), {
        target: { value: "3000" },
      });

      expect(within(rowFor("Trip")).getByRole("button", { name: /^save$/i })).toBeDisabled();
      expect(rowFor("Trip").textContent).toMatch(/2,500.*available to take out/);
      expect(addEntry).not.toHaveBeenCalled();
    });

    it("offers no take-out on an empty goal", async () => {
      await renderGoals([makeGoal({ name: "Empty", available: 0, balance: 0 })]);

      toggleRow("Empty");
      expect(within(rowFor("Empty")).getByRole("button", { name: /take out/i })).toBeDisabled();
    });

    it("says so when the server refuses the entry", async () => {
      vi.spyOn(savingsGoalsApi, "addEntry").mockRejectedValue(new Error("400"));
      await renderGoals([makeGoal({ id: 3, name: "Trip" })]);

      openForm("Trip", /add money/i);
      fireEvent.change(screen.getByLabelText("Amount to add to Trip"), {
        target: { value: "50" },
      });
      fireEvent.click(within(rowFor("Trip")).getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(notifyError).toHaveBeenCalled());
    });
  });

  describe("suggested funding", () => {
    it("offers this month's suggestion on the closed row and funds just that goal", async () => {
      const fund = vi.spyOn(savingsGoalsApi, "fund").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ id: 5, name: "Car", suggested_this_month: 750 })]);

      const button = within(rowFor("Car")).getByRole("button", { name: /^fund /i });
      expect(button.textContent).toMatch(/750/);
      fireEvent.click(button);

      await waitFor(() => expect(fund).toHaveBeenCalledWith([5]));
      // Funding is not a tap on the row.
      expect(screen.queryByTestId("goal-details")).toBeNull();
    });

    it("funds every suggestion from the header", async () => {
      const fund = vi.spyOn(savingsGoalsApi, "fund").mockResolvedValue(listAnswer());
      await renderGoals([
        makeGoal({ id: 1, name: "Car", suggested_this_month: 750 }),
        makeGoal({ id: 2, name: "Trip", suggested_this_month: 200 }),
      ]);

      fireEvent.click(screen.getByRole("button", { name: /fund all/i }));

      await waitFor(() => expect(fund).toHaveBeenCalledWith(null));
    });

    it("leaves a single suggestion to its own row", async () => {
      await renderGoals([
        makeGoal({ id: 1, name: "Car", suggested_this_month: 750 }),
        makeGoal({ id: 2, name: "Trip", suggested_this_month: 0 }),
      ]);

      expect(screen.queryByRole("button", { name: /fund all/i })).not.toBeInTheDocument();
      expect(within(rowFor("Trip")).queryByRole("button", { name: /^fund /i })).toBeNull();
    });
  });

  describe("entries", () => {
    const entries = [
      makeEntry({ id: 11, amount: -200, note: "Flights deposit" }),
      makeEntry({ id: 10, amount: 2700, note: null }),
      makeEntry({ id: 9, amount: -100, source: "close" }),
    ];

    it("list newest first once the row is open, with an undo each", async () => {
      const deleteEntry = vi
        .spyOn(savingsGoalsApi, "deleteEntry")
        .mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ name: "Trip", entries })]);

      expect(screen.queryByTestId("goal-entries")).not.toBeInTheDocument();
      toggleRow("Trip");

      const rows = within(screen.getByTestId("goal-entries")).getAllByTestId("goal-entry");
      expect(rows[0].textContent).toContain("Flights deposit");
      expect(rows[1].textContent).toContain("Added");

      fireEvent.click(within(rows[0]).getByRole("button", { name: /undo/i }));
      await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith(11));
    });

    it("leave a closing entry to reopening rather than undo", async () => {
      await renderGoals([makeGoal({ name: "Trip", entries })]);
      toggleRow("Trip");

      const closing = within(screen.getByTestId("goal-entries")).getAllByTestId("goal-entry")[2];
      expect(within(closing).queryByRole("button", { name: /undo/i })).toBeNull();
    });

    it("show five at first and the rest on request", async () => {
      const many = Array.from({ length: 8 }, (_, index) =>
        makeEntry({ id: 50 + index, note: `Entry ${index}` }),
      );
      await renderGoals([makeGoal({ name: "Trip", entries: many })]);
      toggleRow("Trip");

      expect(screen.getAllByTestId("goal-entry")).toHaveLength(5);
      fireEvent.click(screen.getByRole("button", { name: /show all 8/i }));
      expect(screen.getAllByTestId("goal-entry")).toHaveLength(8);
    });
  });

  describe("closing, reopening and deleting", () => {
    it("closes a goal after saying where its money goes", async () => {
      const close = vi.spyOn(savingsGoalsApi, "close").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ id: 4, name: "Trip", available: 1200 })]);

      choose("Trip", /close goal/i);

      await waitFor(() => expect(close).toHaveBeenCalledWith(4));
      expect(confirmMock.mock.calls[0][0].message).toMatch(/1,200.*free cash/);
    });

    it("leaves the goal open when the confirmation is declined", async () => {
      confirmMock.mockImplementation(async () => false);
      const close = vi.spyOn(savingsGoalsApi, "close");
      await renderGoals([makeGoal({ id: 4, name: "Trip" })]);

      choose("Trip", /close goal/i);

      await waitFor(() => expect(confirmMock).toHaveBeenCalled());
      expect(close).not.toHaveBeenCalled();
    });

    it("reopens a closed goal, which takes no money until it is open", async () => {
      const reopen = vi.spyOn(savingsGoalsApi, "reopen").mockResolvedValue(listAnswer());
      await renderGoals([
        makeGoal({ id: 4, name: "Trip", is_closed: true, status: "closed", suggested_this_month: 500 }),
      ]);
      showFinished();
      toggleRow("Trip");

      expect(within(rowFor("Trip")).queryByRole("button", { name: /add money/i })).toBeNull();
      expect(within(rowFor("Trip")).queryByRole("button", { name: /^fund /i })).toBeNull();

      toggleRow("Trip");
      choose("Trip", /reopen goal/i);

      await waitFor(() => expect(reopen).toHaveBeenCalledWith(4));
    });

    it("spins in place of the menu while a delete is out", async () => {
      vi.spyOn(savingsGoalsApi, "delete").mockReturnValue(new Promise(() => {}));
      await renderGoals([makeGoal({ id: 4, name: "Trip" })]);

      choose("Trip", /^delete$/i);

      await waitFor(() =>
        expect(rowFor("Trip").querySelector("[aria-busy='true']")).not.toBeNull(),
      );
      expect(within(rowFor("Trip")).queryByRole("button", { name: /more actions/i })).toBeNull();
    });
  });

  describe("free cash", () => {
    const width = (testId: string) => parseFloat(screen.getByTestId(testId).style.width);

    it("splits bank and cash into what the goals hold and what is free", async () => {
      await renderGoals([makeGoal({ name: "Vacation" })], {
        free_cash: 7500,
        earmarked: 2500,
        liquid: 10000,
        has_goals: true,
      });

      const split = await screen.findByTestId("goals-free-cash");
      expect(within(split).getByTestId("goals-earmarked-amount").textContent).toMatch(/2\.5K/);
      const free = within(split).getByTestId("goals-free-cash-amount");
      expect(free.textContent).toMatch(/7\.5K/);
      expect(free.title).toMatch(/7,500/);
      expect(free.className).not.toContain("text-red-400");
      expect(width("cash-bar-goals")).toBe(25);
      expect(width("cash-bar-free")).toBe(75);
      expect(within(split).queryByTestId("cash-bar-short")).toBeNull();
      expect(within(split).queryByRole("button", { name: /cover it/i })).toBeNull();
    });

    it("goes red below zero, says by how much, and covers it only once confirmed", async () => {
      const cover = vi.spyOn(savingsGoalsApi, "cover").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ name: "Vacation" })], {
        free_cash: -2000,
        earmarked: 8000,
        liquid: 6000,
        has_goals: true,
        shortfall: 2000,
        cover_plan: [
          { goal_id: 2, name: "New Car", amount: 1500 },
          { goal_id: 1, name: "Vacation", amount: 500 },
        ],
      });

      const split = await screen.findByTestId("goals-free-cash");
      const amount = within(split).getByTestId("goals-free-cash-amount");
      expect(amount.textContent).toContain("-");
      expect(amount.className).toContain("text-red-400");
      expect(split.textContent).toMatch(/set aside .*2K.* more than you have/);
      expect(width("cash-bar-goals")).toBe(75);
      expect(width("cash-bar-short")).toBe(25);
      expect(within(split).queryByTestId("cash-bar-free")).toBeNull();

      fireEvent.click(within(split).getByRole("button", { name: /cover it/i }));

      await waitFor(() => expect(cover).toHaveBeenCalledTimes(1));
      const message = confirmMock.mock.calls[0][0].message;
      expect(message).toMatch(/New Car: .*1,500/);
      expect(message).toMatch(/Vacation: .*500/);
    });

    it("moves nothing when the cover plan is declined", async () => {
      confirmMock.mockImplementation(async () => false);
      const cover = vi.spyOn(savingsGoalsApi, "cover");
      await renderGoals([makeGoal({ name: "Vacation" })], {
        free_cash: -100,
        earmarked: 2500,
        liquid: 2400,
        has_goals: true,
        shortfall: 100,
        cover_plan: [{ goal_id: 1, name: "Vacation", amount: 100 }],
      });

      fireEvent.click(await screen.findByRole("button", { name: /cover it/i }));

      await waitFor(() => expect(confirmMock).toHaveBeenCalled());
      expect(cover).not.toHaveBeenCalled();
    });

    it("blames no goal for an overdrawn account when they hold nothing", async () => {
      await renderGoals([makeGoal({ name: "Vacation", available: 0 })], {
        free_cash: -800,
        earmarked: 0,
        liquid: -800,
        has_goals: true,
        shortfall: 800,
        cover_plan: [],
      });

      const split = await screen.findByTestId("goals-free-cash");
      expect(within(split).getByTestId("goals-free-cash-amount").className).toContain(
        "text-red-400",
      );
      expect(split.textContent).not.toMatch(/more than you have/);
    });

    it("stays hidden while the user keeps no goals", async () => {
      await renderGoals([makeGoal({ name: "Vacation" })], { has_goals: false });

      expect(screen.queryByTestId("goals-free-cash")).not.toBeInTheDocument();
    });
  });

  describe("card height", () => {
    /**
     * jsdom lays nothing out, so every height it reports is 0. Stand in a
     * content height for the one measurement the cap is decided on.
     */
    function withContentHeight(height: number) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
        configurable: true,
        get: () => height,
      });
      return () => {
        if (original) Object.defineProperty(HTMLElement.prototype, "scrollHeight", original);
        // Inherited from Element, so there is normally nothing of its own to put back.
        else Reflect.deleteProperty(HTMLElement.prototype, "scrollHeight");
      };
    }

    const manyGoals = [
      makeGoal({ id: 1, name: "One", priority: 0 }),
      makeGoal({ id: 2, name: "Two", priority: 1 }),
      makeGoal({ id: 3, name: "Three", priority: 2 }),
      makeGoal({ id: 4, name: "Four", priority: 3 }),
    ];

    it("puts the measured height back after itself", () => {
      const before = document.createElement("div").scrollHeight;
      withContentHeight(900)();
      expect(document.createElement("div").scrollHeight).toBe(before);
    });

    it("scrolls the list in place once a cap would hide a row", async () => {
      const restore = withContentHeight(900);
      try {
        await renderGoals(manyGoals);

        const list = screen.getByTestId("goals-list");
        expect(list.className).toMatch(/max-h-\[26rem\]/);
        expect(list.className).toMatch(/overflow-y-auto/);
      } finally {
        restore();
      }
    });

    it("leaves a list that would barely scroll as a plain block", async () => {
      const restore = withContentHeight(436);
      try {
        await renderGoals(manyGoals);

        const list = screen.getByTestId("goals-list");
        expect(list.className).not.toMatch(/max-h-/);
        expect(list.className).not.toMatch(/overflow-y-auto/);
      } finally {
        restore();
      }
    });
  });

  describe("month-by-month history", () => {
    /** A timeline whose single month moved `goalId`. */
    function timelineWith(goalId: number, name: string, totalMonths = 3) {
      return {
        has_goals: true,
        total_months: totalMonths,
        months: [
          {
            month: "2026-08",
            free_cash: 600,
            goals: [{ goal_id: goalId, balance: 2400, change: 900 }],
          },
        ],
        goals: [{ id: goalId, name, priority: 0, status: "active", is_closed: false }],
      };
    }

    it("stays collapsed until asked, and fetches nothing until it is", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip"));

      expect(screen.queryByTestId("goals-history-chart")).not.toBeInTheDocument();
      const toggle = screen.getByRole("button", { name: /month by month/i });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(savingsGoalsApi.getTimeline).not.toHaveBeenCalled();

      fireEvent.click(toggle);

      expect(await screen.findByTestId("goals-history-chart")).toBeInTheDocument();
      expect(toggle).toHaveAttribute("aria-expanded", "true");
    });

    it("collapses again on a second click", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip"));
      expandHistory();
      await screen.findByTestId("goals-history-chart");

      expandHistory();

      expect(screen.queryByTestId("goals-history-chart")).not.toBeInTheDocument();
    });

    it("asks for the last 12 months by default", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip"));
      expandHistory();

      await waitFor(() => expect(savingsGoalsApi.getTimeline).toHaveBeenCalledWith(12));
      expect(await screen.findByTestId("goals-history-chart")).toBeInTheDocument();
    });

    it("reads the cumulative view off the same window, with no fetch of the whole history", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip", 18));
      expandHistory();
      await screen.findByTestId("goals-history-chart");

      fireEvent.click(screen.getByRole("button", { name: "Cumulative" }));

      expect(screen.getByRole("button", { name: "Cumulative" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(await screen.findByText(/held at the end of each month/i)).toBeInTheDocument();
      expect(savingsGoalsApi.getTimeline).not.toHaveBeenCalledWith(0);
    });

    it("refetches the window when another range is picked", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip"));
      expandHistory();
      await screen.findByTestId("goals-history-chart");

      fireEvent.click(screen.getByRole("button", { name: "6M" }));

      await waitFor(() => expect(savingsGoalsApi.getTimeline).toHaveBeenCalledWith(6));
    });

    it("offers all-time only once there is more history than the widest window", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip", 3));
      expandHistory();
      await screen.findByTestId("goals-history-chart");

      expect(screen.getByRole("button", { name: /^all$/i })).toBeDisabled();
    });

    it("enables all-time once the history outgrows the fixed windows", async () => {
      await renderGoals([makeGoal({ id: 4, name: "Trip" })], {}, timelineWith(4, "Trip", 18));
      expandHistory();
      await screen.findByTestId("goals-history-chart");

      fireEvent.click(screen.getByRole("button", { name: /^all$/i }));

      await waitFor(() => expect(savingsGoalsApi.getTimeline).toHaveBeenCalledWith(0));
    });

    it("says so plainly when nothing has moved yet", async () => {
      await renderGoals([makeGoal({ name: "New" })]);
      expandHistory();

      expect(await screen.findByText(/nothing has moved yet/i)).toBeInTheDocument();
      expect(screen.queryByTestId("goals-history-chart")).not.toBeInTheDocument();
    });
  });

  describe("goal editor", () => {
    function stubCategories(categories: Record<string, string[]> = {}) {
      vi.spyOn(taggingApi, "getCategories").mockResolvedValue({
        data: categories,
      } as Awaited<ReturnType<typeof taggingApi.getCategories>>);
    }

    it("picks the start on the same calendar as the target date, keeping the month", async () => {
      stubCategories();
      const update = vi.spyOn(savingsGoalsApi, "update").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ name: "Trip", start_month: "2025-01" })]);

      choose("Trip", /^edit$/i);
      const start = await screen.findByLabelText(/start from/i);
      expect(start).toHaveAttribute("type", "date");
      expect(start).toHaveValue("2025-01-01");

      fireEvent.change(start, { target: { value: "2026-03-17" } });
      fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][1]).toMatchObject({ start_month: "2026-03" });
    });

    it("creates a goal with a monthly amount and a starting amount", async () => {
      stubCategories();
      const create = vi.spyOn(savingsGoalsApi, "create").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ name: "Trip" })]);

      fireEvent.click(screen.getByRole("button", { name: /add goal/i }));
      fireEvent.change(await screen.findByLabelText(/goal name/i), {
        target: { value: "Bike" },
      });
      fireEvent.change(screen.getByLabelText(/target amount/i), { target: { value: "4000" } });
      fireEvent.change(screen.getByLabelText(/monthly amount/i), { target: { value: "250" } });
      fireEvent.change(screen.getByLabelText(/starting amount/i), { target: { value: "600" } });
      fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(create).toHaveBeenCalled());
      expect(create.mock.calls[0][0]).toMatchObject({
        name: "Bike",
        target_amount: 4000,
        monthly_amount: 250,
        initial_amount: 600,
      });
    });

    it("offers a starting amount only on a new goal, and no opening balance at all", async () => {
      stubCategories();
      const update = vi.spyOn(savingsGoalsApi, "update").mockResolvedValue(listAnswer());
      await renderGoals([makeGoal({ name: "Trip", monthly_amount: 300 })]);

      choose("Trip", /^edit$/i);
      expect(await screen.findByLabelText(/monthly amount/i)).toHaveValue(300);
      expect(screen.queryByLabelText(/starting amount/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/already saved/i)).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/monthly cap/i)).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/monthly amount/i), { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][1]).toMatchObject({ monthly_amount: null });
      expect(update.mock.calls[0][1]).not.toHaveProperty("initial_amount");
    });
  });
});

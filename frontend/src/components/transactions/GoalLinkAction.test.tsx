import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GoalLinkAction } from "./GoalLinkAction";
import {
  savingsGoalsApi,
  testingApi,
  type SavingsGoal,
  type SavingsGoalLink,
} from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";
import { makeQueryKeys } from "../../services/queryKeys";
import type { Transaction } from "../../types/transaction";

/**
 * Only incoming money can be saved into a goal: setting money aside is the
 * goal's own "Add money", so the backend refuses a contribution link on
 * spending and the action never offers one.
 *
 * The goal list is the full computed savings-goals read, so a row fetches
 * it only once its popover opens — a table of rows used to fetch it up
 * front, and again after every retag.
 */

const goal = { id: 1, name: "Trip", is_closed: false } as SavingsGoal;

const whole = {
  unique_id: "7",
  source: "bank_transactions",
  date: "2026-09-01",
} as Transaction;

/** Part 7 of the split of transaction 40 — not transaction 7. */
const part = {
  ...whole,
  unique_id: "split_7",
  split_id: 7,
  type: "split_child",
  parent_unique_id: 40,
} as Transaction;

const linkOn = (
  id: number,
  source_type: SavingsGoalLink["source_type"],
  source_id: number,
): SavingsGoalLink => ({
  id,
  goal_id: 1,
  source_type,
  source_id,
  source_table: "bank_transactions",
  link_type: "utilization",
});

function mount(
  amount: number,
  cachedGoals?: SavingsGoal[],
  row: Transaction = whole,
  links: SavingsGoalLink[] = [],
) {
  vi.spyOn(savingsGoalsApi, "getAll").mockResolvedValue({
    data: [goal],
  } as Awaited<ReturnType<typeof savingsGoalsApi.getAll>>);
  vi.spyOn(savingsGoalsApi, "getLinks").mockResolvedValue({
    data: links,
  } as Awaited<ReturnType<typeof savingsGoalsApi.getLinks>>);
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cachedGoals) client.setQueryData(makeQueryKeys(false).savingsGoals.all(), cachedGoals);
  const transaction = { ...row, amount };
  return render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <GoalLinkAction transaction={transaction} />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
}

async function renderAction(amount: number) {
  mount(amount);
  fireEvent.click(await screen.findByRole("button", { name: /link to a savings goal/i }));
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("GoalLinkAction", () => {
  it("offers spending only to be paid from a goal", async () => {
    await renderAction(-250);

    expect(await screen.findByRole("button", { name: "Paid from" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Saved into" })).not.toBeInTheDocument();
  });

  it("offers incoming money both roles", async () => {
    await renderAction(1200);

    expect(await screen.findByRole("button", { name: "Saved into" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paid from" })).toBeInTheDocument();
  });

  it("fetches the goals only once the popover opens", async () => {
    mount(-250);
    const button = await screen.findByRole("button", { name: /link to a savings goal/i });
    await waitFor(() => expect(savingsGoalsApi.getLinks).toHaveBeenCalled());
    expect(savingsGoalsApi.getAll).not.toHaveBeenCalled();

    fireEvent.click(button);

    await waitFor(() => expect(savingsGoalsApi.getAll).toHaveBeenCalledTimes(1));
  });

  it("hides itself when the cached goal list holds no open goal", async () => {
    mount(-250, [{ ...goal, is_closed: true }]);
    await waitFor(() => expect(savingsGoalsApi.getLinks).toHaveBeenCalled());

    expect(screen.queryByRole("button", { name: /link to a savings goal/i })).toBeNull();
    expect(savingsGoalsApi.getAll).not.toHaveBeenCalled();
  });

  it("says so when the goals it fetched on open hold no open goal", async () => {
    mount(-250);
    vi.mocked(savingsGoalsApi.getAll).mockResolvedValue({
      data: [],
    } as unknown as Awaited<ReturnType<typeof savingsGoalsApi.getAll>>);
    fireEvent.click(await screen.findByRole("button", { name: /link to a savings goal/i }));

    expect(await screen.findByTestId("goal-link-no-goals")).toBeInTheDocument();
  });

  it("links a whole transaction by its own id", async () => {
    const link = vi.spyOn(savingsGoalsApi, "link").mockResolvedValue({
      data: [goal],
    } as Awaited<ReturnType<typeof savingsGoalsApi.link>>);
    await renderAction(-250);

    fireEvent.click(await screen.findByRole("button", { name: "Paid from" }));

    await waitFor(() =>
      expect(link).toHaveBeenCalledWith(1, {
        source_type: "transaction",
        source_id: 7,
        source_table: "bank_transactions",
        link_type: "utilization",
      }),
    );
  });

  it("links a split part by its split id, not by its parent or as a transaction", async () => {
    const link = vi.spyOn(savingsGoalsApi, "link").mockResolvedValue({
      data: [goal],
    } as Awaited<ReturnType<typeof savingsGoalsApi.link>>);
    mount(-250, [goal], part);
    fireEvent.click(await screen.findByRole("button", { name: /link to a savings goal/i }));

    fireEvent.click(await screen.findByRole("button", { name: "Paid from" }));

    await waitFor(() =>
      expect(link).toHaveBeenCalledWith(1, {
        source_type: "split",
        source_id: 7,
        source_table: "bank_transactions",
        link_type: "utilization",
      }),
    );
  });

  it("shows a part without a link of its own the link on the whole transaction", async () => {
    const unlink = vi.spyOn(savingsGoalsApi, "unlink").mockResolvedValue({
      data: [goal],
    } as Awaited<ReturnType<typeof savingsGoalsApi.unlink>>);
    mount(-250, [goal], part, [linkOn(11, "transaction", 40)]);

    fireEvent.click(await screen.findByTitle("Linked to Trip"));
    expect(await screen.findByTestId("goal-link-inherited")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(unlink).toHaveBeenCalledWith(11));
  });

  it("shows a part's own link ahead of the whole transaction's", async () => {
    const unlink = vi.spyOn(savingsGoalsApi, "unlink").mockResolvedValue({
      data: [goal],
    } as Awaited<ReturnType<typeof savingsGoalsApi.unlink>>);
    mount(-250, [goal], part, [
      linkOn(11, "transaction", 40),
      linkOn(12, "split", 7),
    ]);

    fireEvent.click(await screen.findByTitle("Linked to Trip"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove link" }));

    await waitFor(() => expect(unlink).toHaveBeenCalledWith(12));
    expect(screen.queryByTestId("goal-link-inherited")).not.toBeInTheDocument();
  });

  it("does not take the link of a transaction that shares the part's number", async () => {
    mount(-250, [goal], part, [linkOn(11, "transaction", 7)]);
    await waitFor(() => expect(savingsGoalsApi.getLinks).toHaveBeenCalled());

    expect(screen.queryByTitle("Linked to Trip")).not.toBeInTheDocument();
  });
});

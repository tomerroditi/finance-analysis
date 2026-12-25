import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils";
import { BudgetNoticeLine } from "./BudgetNoticeLine";
import { useRulesCopiedToast } from "./useRulesCopiedToast";
import type * as ApiModule from "../../services/api";

const getCategoryConflicts = vi.fn();

vi.mock("../../services/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    budgetApi: {
      ...actual.budgetApi,
      getCategoryConflicts: () => getCategoryConflicts(),
    },
  };
});

function CopiedProbe({ monthKey, from }: { monthKey: string; from: string | null }) {
  useRulesCopiedToast(monthKey, from);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  getCategoryConflicts.mockResolvedValue({
    data: { conflicts: [{ category: "Food" }] },
  });
});

describe("BudgetNoticeLine", () => {
  it("shows the conflict sentence with a dismiss button, no expanding needed", async () => {
    /** The warning is readable and dismissible as rendered, and stays dismissed. */
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<BudgetNoticeLine />);

    expect(await screen.findByText(/Food/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByTestId("budget-notice-line")).not.toBeInTheDocument();

    unmount();
    renderWithProviders(<BudgetNoticeLine />);
    await waitFor(() => expect(getCategoryConflicts).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("budget-notice-line")).not.toBeInTheDocument();
  });

  it("shows again when the set of conflicting categories changes", async () => {
    /** A dismissal covers the conflicts it was made for, not later ones. */
    localStorage.setItem("fad_budget_conflicts_dismissed", "Food");
    getCategoryConflicts.mockResolvedValue({
      data: { conflicts: [{ category: "Food" }, { category: "Travel" }] },
    });
    renderWithProviders(<BudgetNoticeLine />);
    expect(await screen.findByTestId("budget-notice-line")).toBeInTheDocument();
  });
});

describe("useRulesCopiedToast", () => {
  it("announces an auto-filled month once, as a toast", async () => {
    /** The copy notice is a one-time toast, not a banner that repeats. */
    const { unmount } = renderWithProviders(
      <CopiedProbe monthKey="2026-12" from="November 2026" />,
    );
    expect(await screen.findByText(/copied them from November 2026/)).toBeInTheDocument();
    unmount();

    renderWithProviders(<CopiedProbe monthKey="2026-12" from="November 2026" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/copied them from November 2026/)).not.toBeInTheDocument();
  });

  it("says nothing for a month that was not auto-filled", async () => {
    /** No `copied_from`, no toast. */
    renderWithProviders(<CopiedProbe monthKey="2026-12" from={null} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/copied them from/)).not.toBeInTheDocument();
  });
});

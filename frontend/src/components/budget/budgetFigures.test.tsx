import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { BudgetLongRule, BudgetOverview } from "../../services/api";
import { AttentionList, type AttentionItem } from "./overview/AttentionList";
import { CommitmentBar } from "./overview/CommitmentBar";
import { LongRules } from "./overview/LongRules";
import { ProjectBudgetView } from "./ProjectBudgetView";
import { ProjectsThisMonthSummary } from "./ProjectsThisMonthSummary";

const noop = () => {};

function closedMonth(overrides: Partial<BudgetOverview>): BudgetOverview {
  return {
    is_current_month: false,
    fixed_charge_count: 1,
    committed_remaining: 0,
    free_to_spend: 0,
    variable_per_day: 0,
    days_left: 0,
    days_elapsed: 30,
    charges_due: [],
    ...overrides,
  } as BudgetOverview;
}

const grow = (key: string) =>
  Number(screen.getByTestId(`commitment-segment-${key}`).style.flexGrow);

describe("the commitment bar of a closed month over its budget", () => {
  it("draws the overspill inside what was spent, so the marker sits at the budget", () => {
    render(
      <CommitmentBar
        overview={closedMonth({
          monthly_budget: 10_000,
          monthly_spent: 12_000,
          fixed_spent: 4_000,
          variable_spent: 8_000,
        })}
      />,
    );

    expect(grow("fixed") + grow("variable")).toBe(10_000);
    expect(grow("over")).toBe(2_000);
    // The legend still names what each part really came to.
    expect(screen.getByTestId("budget-commitment-bar")).toHaveTextContent("8,000");
  });

  it("takes the rest of the overspill off the fixed charges once day-to-day runs out", () => {
    render(
      <CommitmentBar
        overview={closedMonth({
          monthly_budget: 5_000,
          monthly_spent: 9_000,
          fixed_spent: 8_000,
          variable_spent: 1_000,
        })}
      />,
    );

    expect(grow("variable")).toBe(0);
    expect(grow("fixed")).toBe(5_000);
    expect(grow("over")).toBe(4_000);
  });
});

describe("a rule just over its limit", () => {
  const item: AttentionItem = {
    key: "monthly-1",
    name: "Groceries",
    kind: "monthly",
    percent: 100,
    remaining: -8,
    onOpen: noop,
  };

  it("counts as over, not as close, though its percent rounds to 100", () => {
    render(<AttentionList items={[item]} isPast={false} monthLabel="March" />);

    expect(screen.getByTestId("overview-attention-summary")).toHaveTextContent("1 over");
    expect(screen.getByText("100%")).toHaveClass("text-rose-400");
  });

  it("has a red figure among the yearly and project rules", () => {
    const rule: BudgetLongRule = {
      name: "Wedding",
      kind: "project",
      category: "Wedding",
      month_contribution: 0,
      spent: 1004,
      budget: 1000,
    };
    render(<LongRules rules={[rule]} monthLabel="March" isPast={false} onOpen={noop} />);

    for (const percent of screen.getAllByText("100%")) {
      expect(percent).toHaveClass("text-rose-400");
    }
  });
});

describe("projects this month", () => {
  it("shows a month of refunds as money back, not as spending", () => {
    renderWithProviders(
      <ProjectsThisMonthSummary
        projects={[
          { category: "Wedding", spent: 1000 },
          { category: "Renovation", spent: -300 },
        ]}
        onViewAll={noop}
      />,
    );

    const refunded = screen.getByRole("button", { name: /Renovation/ });
    expect(refunded).toHaveTextContent(/-\s*300|300.*-/);
    expect(screen.getByText(/700/)).toBeInTheDocument();
    expect(screen.queryByText(/1,300/)).not.toBeInTheDocument();
  });
});

describe("showing split parents in a project", () => {
  it("keeps the project on screen while the other view of it loads", async () => {
    let release = noop;
    const asked = vi.fn();
    const details = {
      name: "Wedding",
      total_spent: 100,
      rules: [
        {
          rule: { id: 1, name: "Total Budget", category: "Wedding", tags: "all_tags", amount: 1000 },
          current_amount: 100,
          data: [],
        },
        {
          rule: { id: 2, name: "Venue", category: "Wedding", tags: "Venue", amount: 500 },
          current_amount: 100,
          data: [
            {
              unique_id: 1,
              source: "bank_transactions",
              description: "Hall deposit",
              amount: -100,
              date: "2026-03-01",
              category: "Wedding",
              tag: "Venue",
            },
          ],
        },
      ],
    };
    server.use(
      http.get("/api/budget/projects/status", () =>
        HttpResponse.json([{ name: "Wedding", closed: false }]),
      ),
      http.get("/api/budget/projects/Wedding", async ({ request }) => {
        const parents = new URL(request.url).searchParams.get("include_split_parents") === "true";
        asked(parents);
        if (parents) await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json(details);
      }),
    );
    renderWithProviders(<ProjectBudgetView tabs={null} initialProject="Wedding" />);
    const venue = await screen.findByRole("button", { name: /Venue/ });
    fireEvent.click(venue);

    fireEvent.click(await screen.findByRole("button", { name: "Show Split Parents" }));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(true));

    expect(screen.getByRole("button", { name: /Venue/ })).toBeInTheDocument();
    expect(screen.queryByTestId("loading-spinner")).not.toBeInTheDocument();
    release();
  });

  it("never shows one project's figures under another's name", async () => {
    server.use(
      http.get("/api/budget/projects/status", () =>
        HttpResponse.json([
          { name: "Wedding", closed: false },
          { name: "Renovation", closed: false },
        ]),
      ),
      http.get("/api/budget/projects/Wedding", () =>
        HttpResponse.json({
          name: "Wedding",
          total_spent: 0,
          rules: [
            {
              rule: { id: 2, name: "Venue", category: "Wedding", tags: "Venue", amount: 500 },
              current_amount: 0,
              data: [],
            },
          ],
        }),
      ),
      http.get("/api/budget/projects/Renovation", () => new Promise<never>(noop)),
    );
    renderWithProviders(<ProjectBudgetView tabs={null} initialProject="Wedding" />);
    await screen.findByRole("button", { name: /Venue/ });

    fireEvent.click(within(screen.getByTestId("project-picker")).getByRole("button"));
    fireEvent.click(await screen.findByText("Renovation"));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Venue/ })).not.toBeInTheDocument(),
    );
  });
});

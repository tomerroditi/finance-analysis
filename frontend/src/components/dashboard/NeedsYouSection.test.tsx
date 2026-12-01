import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { NeedsYouSection } from "./NeedsYouSection";
import {
  analyticsApi,
  budgetApi,
  pendingRefundsApi,
  scrapingApi,
  testingApi,
  transactionsApi,
  type PendingRefund,
} from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";

/**
 * The dashboard's inbox: one row per kind of decision that is waiting, each
 * leading to where it gets made, and no section at all when nothing is.
 */

interface Waiting {
  uncategorized?: number;
  pendingRecurring?: number;
  refunds?: Partial<PendingRefund>[];
  alerts?: { rule_id: number; name: string; percentage: number }[];
  lastScrapes?: (string | null)[];
}

function resolved<T>(data: T) {
  return { data } as never;
}

function renderSection(waiting: Waiting) {
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue(
    resolved({ demo_mode: false, forced: false }),
  );
  vi.spyOn(transactionsApi, "getUncategorizedCount").mockResolvedValue(
    resolved({ count: waiting.uncategorized ?? 0 }),
  );
  vi.spyOn(analyticsApi, "getRecurring").mockResolvedValue(
    resolved({
      items: [],
      total_monthly: 0,
      pending_monthly: 420,
      pending_count: waiting.pendingRecurring ?? 0,
      confirmed_count: 0,
      dismissed_count: 0,
    }),
  );
  vi.spyOn(pendingRefundsApi, "getAll").mockResolvedValue(resolved(waiting.refunds ?? []));
  vi.spyOn(budgetApi, "getCurrentAlerts").mockResolvedValue(
    resolved({ year: 2026, month: 12, alerts: waiting.alerts ?? [] }),
  );
  vi.spyOn(scrapingApi, "getLastScrapes").mockResolvedValue(
    resolved(
      (waiting.lastScrapes ?? []).map((last_scrape_date, i) => ({
        service: "banks",
        provider: "p",
        account_name: `a${i}`,
        last_scrape_date,
      })),
    ),
  );

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <MemoryRouter>
          <NeedsYouSection />
        </MemoryRouter>
      </DemoModeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("NeedsYouSection", () => {
  it("lists each kind of waiting decision with its count and destination", async () => {
    renderSection({
      uncategorized: 7,
      pendingRecurring: 3,
      refunds: [
        { id: 1, status: "pending", expected_amount: 100, remaining: 100 },
        { id: 2, status: "partial", expected_amount: 200, remaining: 50 },
        { id: 3, status: "resolved", expected_amount: 999, remaining: 0 },
      ],
      alerts: [
        { rule_id: 1, name: "Food", percentage: 120 },
        { rule_id: 2, name: "Kids", percentage: 85 },
      ],
      lastScrapes: [null, new Date().toISOString()],
    });

    const uncategorized = await screen.findByTestId("needs-you-uncategorized");
    expect(within(uncategorized).getByText("7")).toBeInTheDocument();
    expect(within(uncategorized).getByRole("link")).toHaveAttribute(
      "href",
      "/transactions?untagged=1&review=1",
    );

    const recurring = await screen.findByTestId("needs-you-recurring");
    expect(within(recurring).getByText("3")).toBeInTheDocument();
    expect(within(recurring).getByRole("link")).toHaveAttribute("href", "/?card=recurring");

    // Only refunds still open count, and by what is still owed.
    const refunds = await screen.findByTestId("needs-you-refunds");
    expect(within(refunds).getByText("2")).toBeInTheDocument();
    expect(refunds).toHaveTextContent("150");

    // The budgets row names the rule furthest over.
    const budgets = await screen.findByTestId("needs-you-budgets");
    expect(within(budgets).getByText("2")).toBeInTheDocument();
    expect(budgets).toHaveTextContent("Food");
    expect(budgets).toHaveTextContent("120%");

    // A never-synced account is out of date; one synced today is not.
    const sources = await screen.findByTestId("needs-you-sources");
    expect(within(sources).getByText("1")).toBeInTheDocument();
  });

  it("renders nothing when nothing is waiting", async () => {
    const spy = vi.spyOn(pendingRefundsApi, "getAll");
    const { container } = renderSection({});
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector("[data-testid='needs-you']")).toBeNull());
  });
});

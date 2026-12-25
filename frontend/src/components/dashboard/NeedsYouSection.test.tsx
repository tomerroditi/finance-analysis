import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { NeedsYouSection } from "./NeedsYouSection";
import {
  analyticsApi,
  budgetApi,
  pendingRefundsApi,
  scrapingApi,
  taggingApi,
  testingApi,
  transactionsApi,
  type PendingRefund,
} from "../../services/api";
import { DialogProvider } from "../../context/DialogContext";
import { DemoModeProvider } from "../../context/DemoModeContext";

/**
 * The dashboard's inbox: one row per kind of decision that is waiting, each
 * handled over the dashboard itself, and no section at all when nothing is.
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
  const view = render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <DialogProvider>
          <MemoryRouter>
            <NeedsYouSection />
          </MemoryRouter>
        </DialogProvider>
      </DemoModeProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("NeedsYouSection", () => {
  it("lists each kind of waiting decision with its count", async () => {
    renderSection({
      uncategorized: 7,
      pendingRecurring: 3,
      refunds: [
        { id: 1, status: "pending", expected_amount: 100, remaining: 100 },
        { id: 2, status: "partial", expected_amount: 200, remaining: 50 },
        { id: 3, status: "resolved", expected_amount: 999, remaining: 0 },
      ],
      alerts: [
        { rule_id: 1, name: "Food", percentage: 1.2 },
        { rule_id: 2, name: "Kids", percentage: 0.85 },
      ],
      lastScrapes: [null, new Date().toISOString()],
    });

    const uncategorized = await screen.findByTestId("needs-you-uncategorized");
    expect(within(uncategorized).getByText("7")).toBeInTheDocument();
    expect(within(uncategorized).queryByRole("link")).toBeNull();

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

  it("opens a dialog over the dashboard, which outlives its row", async () => {
    vi.spyOn(taggingApi, "getIcons").mockResolvedValue(resolved({}));
    vi.spyOn(taggingApi, "getCategories").mockResolvedValue(resolved({}));
    vi.spyOn(taggingApi, "getRules").mockResolvedValue(resolved([]));
    vi.spyOn(transactionsApi, "getAll").mockResolvedValue(
      resolved([
        { unique_id: "1", source: "banks", date: "2026-12-01", description: "COFFEE", amount: -12 },
      ]),
    );
    const { client } = renderSection({ uncategorized: 1 });

    const row = await screen.findByTestId("needs-you-uncategorized");
    fireEvent.click(within(row).getByRole("button"));
    expect(await screen.findByTestId("tag-review-current")).toHaveTextContent("COFFEE");

    // The last transaction got tagged: the row goes, the queue stays.
    vi.spyOn(transactionsApi, "getUncategorizedCount").mockResolvedValue(resolved({ count: 0 }));
    await client.invalidateQueries();
    await waitFor(() => expect(screen.queryByTestId("needs-you")).toBeNull());
    expect(screen.getByTestId("tag-review-queue")).toBeInTheDocument();
  });

  it("lists the overdue accounts and starts their sync in place", async () => {
    const start = vi.spyOn(scrapingApi, "start").mockResolvedValue(resolved(1));
    renderSection({ lastScrapes: [null, null] });

    const row = await screen.findByTestId("needs-you-sources");
    fireEvent.click(within(row).getByRole("button"));
    const accounts = await screen.findAllByTestId("stale-source");
    expect(accounts).toHaveLength(2);
    fireEvent.click(within(accounts[1]).getByRole("button"));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith({ service: "banks", provider: "p", account: "a1" }),
    );
    await waitFor(() => expect(within(accounts[1]).getByRole("button")).toBeDisabled());
    expect(within(accounts[0]).getByRole("button")).toBeEnabled();
  });

  it("renders nothing when nothing is waiting", async () => {
    const spy = vi.spyOn(pendingRefundsApi, "getAll");
    const { container } = renderSection({});
    await waitFor(() => expect(spy).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector("[data-testid='needs-you']")).toBeNull());
  });
});

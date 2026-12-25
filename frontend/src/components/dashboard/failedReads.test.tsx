import { describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import { Dashboard } from "../../pages/Dashboard";
import { CashFlowForecastSection } from "./CashFlowForecastCard";
import { EarlyRetirementCard } from "./EarlyRetirementCard";
import { GoalsHistoryPanel } from "./GoalsHistoryPanel";
import { GoalsSection } from "./GoalsSection";
import { IncomeExpensesCard } from "./IncomeExpensesCard";
import { NetWorthCard } from "./NetWorthCard";
import { RecurringSection } from "./RecurringSection";
import { RefundsCard } from "./RefundsCard";
import { NetWorthGrowthSection } from "./NetWorthGrowthSection";

/**
 * A card whose read failed says so and can be asked again. Each of these used
 * to show something else instead: an empty state telling the user they have no
 * goals or refunds, the "set up your plan" pitch, or a placeholder that never
 * went away.
 */
const CARDS: { name: string; path: string; card: ReactElement; insteadOf?: RegExp }[] = [
  {
    name: "savings goals",
    path: "/api/savings-goals/",
    card: <GoalsSection />,
    insteadOf: /No savings goals yet/,
  },
  { name: "net worth growth", path: "/api/savings-goals/yearly", card: <NetWorthGrowthSection /> },
  {
    name: "refunds",
    path: "/api/pending-refunds/",
    card: <RefundsCard />,
    insteadOf: /Mark expenses as pending refund/,
  },
  { name: "early retirement", path: "/api/fire/plan/projection", card: <EarlyRetirementCard /> },
  {
    name: "net worth",
    path: "/api/analytics/net-worth-over-time",
    card: <NetWorthCard />,
    insteadOf: /No net worth data/,
  },
  {
    name: "cash flow forecast",
    path: "/api/analytics/cash-flow-forecast",
    card: <CashFlowForecastSection />,
  },
  {
    name: "recurring charges",
    path: "/api/analytics/recurring",
    card: <RecurringSection />,
    insteadOf: /No recurring charges/,
  },
  {
    name: "income and expenses",
    path: "/api/analytics/expenses-by-category-over-time",
    card: <IncomeExpensesCard />,
    insteadOf: /No data/,
  },
];

describe("dashboard cards whose read failed", () => {
  it.each(CARDS)("$name says so, and recovers on Try Again", async ({ path, card, insteadOf }) => {
    let failing = true;
    server.use(
      http.get(path, () => (failing ? new HttpResponse(null, { status: 500 }) : undefined)),
    );
    renderWithProviders(card);

    expect(await screen.findByTestId("load-error")).toHaveTextContent("Couldn't load this.");
    if (insteadOf) expect(screen.queryByText(insteadOf)).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

    await waitFor(() => expect(screen.queryByTestId("load-error")).not.toBeInTheDocument());
  });

  it("the goals' month by month says so when opened", async () => {
    server.use(
      http.get("/api/savings-goals/timeline", () => new HttpResponse(null, { status: 500 })),
    );
    renderWithProviders(<GoalsHistoryPanel />);
    fireEvent.click(screen.getByRole("button", { expanded: false }));

    expect(await screen.findByTestId("load-error")).toBeInTheDocument();
    expect(screen.queryByText(/nothing/i)).not.toBeInTheDocument();
  });

  it("blanks the figures an unread half of income and expenses feeds", async () => {
    server.use(
      http.get(
        "/api/analytics/expenses-by-category-over-time",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderWithProviders(<IncomeExpensesCard />);
    await screen.findByTestId("load-error");

    const figure = (kind: string) =>
      within(screen.getByTestId(`kpi-${kind}`)).getByTestId("kpi-primary");
    expect(figure("income")).toHaveTextContent("₪");
    expect(figure("expense")).toHaveTextContent("—");
    expect(figure("net")).toHaveTextContent("—");

    fireEvent.click(screen.getByRole("button", { name: "Income Breakdown" }));
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expenses Breakdown" }));
    expect(screen.getByTestId("load-error")).toBeInTheDocument();
  });

  it("names the outstanding debt that did not load beside the payments that did", async () => {
    server.use(
      http.get(
        "/api/liabilities/debt-over-time",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderWithProviders(<NetWorthCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Debt Payments" }));

    const failure = await screen.findByTestId("load-error");
    expect(failure.parentElement).toHaveTextContent("Outstanding Debt");
  });

  it("shows no cash figure, rather than zero, when the balances did not load", async () => {
    server.use(
      http.get("/api/cash-balances/", () => new HttpResponse(null, { status: 500 })),
    );
    renderWithProviders(<Dashboard />);

    const kpis = await screen.findByTestId("health-kpis");
    const cash = within(kpis).getAllByTestId("kpi-card")[3];
    expect(cash).toHaveTextContent("Cash");
    expect(cash).toHaveTextContent("--");
    expect(cash).not.toHaveTextContent("₪");
  });

  it("does not show an empty feed when the transactions did not load", async () => {
    server.use(http.get("/api/transactions/", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<Dashboard />);

    const title = await screen.findByText("Recent Transactions");
    const card = title.closest("[data-card-id]") as HTMLElement;
    expect(await within(card).findByTestId("load-error")).toBeInTheDocument();
  });

  it("does not call unread refund money zero", async () => {
    server.use(
      http.get("/api/pending-refunds/", () =>
        HttpResponse.json([
          {
            id: 1,
            source_type: "transaction",
            source_id: 1,
            source_table: "banks",
            expected_amount: 200,
            total_refunded: 50,
            remaining: 150,
            status: "partial",
          },
        ]),
      ),
      http.get(
        "/api/pending-refunds/refund-sources",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderWithProviders(<RefundsCard />);

    const label = await screen.findByText("Unallocated");
    expect(label.parentElement).toHaveTextContent("—");
    expect(label.parentElement).not.toHaveTextContent("₪");
  });
});

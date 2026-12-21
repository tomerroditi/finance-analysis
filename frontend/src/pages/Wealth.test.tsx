import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { renderWithProviders } from "../test-utils";
import { Wealth } from "./Wealth";
import { analyticsApi, insuranceAccountsApi, liabilitiesApi } from "../services/api";

/**
 * The Wealth overview: four figures side by side, each a way into its page,
 * and never summed into a total no other page shows.
 */

vi.mock("../components/dashboard/NetWorthCard", () => ({
  NetWorthCard: () => <div data-testid="net-worth-card" />,
}));

function resolved<T>(data: T) {
  return { data } as never;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(analyticsApi, "getNetWorthOverTime").mockResolvedValue(
    resolved([
      { month: "2026-10", bank_balance: 900, investment_value: 300, cash: 0, net_worth: 1200 },
      { month: "2026-11", bank_balance: 1000, investment_value: 400, cash: 100, net_worth: 1500 },
    ]),
  );
  vi.spyOn(insuranceAccountsApi, "getAll").mockResolvedValue(
    resolved([{ balance: 700 }, { balance: null }, { balance: 300 }]),
  );
  vi.spyOn(liabilitiesApi, "getAll").mockResolvedValue(
    resolved([
      { is_paid_off: 0, remaining_balance: 250 },
      { is_paid_off: 1, remaining_balance: 999 },
    ]),
  );
});

describe("Wealth", () => {
  it("shows net worth with its change, and investments, pension and debt as links", async () => {
    renderWithProviders(<Wealth />);

    const netWorth = await screen.findByTestId("wealth-net-worth");
    expect(await within(netWorth).findByText(/1,500/)).toBeInTheDocument();
    expect(netWorth).toHaveTextContent("+300");

    const investments = screen.getByTestId("wealth-investments");
    expect(await within(investments).findByText(/400/)).toBeInTheDocument();
    expect(investments).toHaveAttribute("href", "/investments");

    // A policy with no balance yet counts as nothing, not as an error.
    const pension = screen.getByTestId("wealth-pension");
    expect(await within(pension).findByText(/1,000/)).toBeInTheDocument();
    expect(pension).toHaveTextContent("3 policies");
    expect(pension).toHaveAttribute("href", "/insurances");

    // Paid-off loans are not debt.
    const debt = screen.getByTestId("wealth-debt");
    expect(await within(debt).findByText(/250/)).toBeInTheDocument();
    expect(debt).toHaveTextContent("1 open loan");
    expect(debt).toHaveAttribute("href", "/liabilities");

    expect(screen.getByTestId("net-worth-card")).toBeInTheDocument();
    expect(screen.getByTestId("wealth-retirement")).toHaveAttribute("href", "/early-retirement");
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("shows a dash, not zero, for a figure that could not be read, and asks again", async () => {
    vi.mocked(insuranceAccountsApi.getAll).mockRejectedValueOnce(new Error("offline"));
    renderWithProviders(<Wealth />);

    const pension = await screen.findByTestId("wealth-pension");
    expect(await within(pension).findByText("—")).toBeInTheDocument();
    expect(pension).toHaveTextContent("Couldn't load this.");
    expect(pension).not.toHaveTextContent("policies");
    expect(await within(screen.getByTestId("wealth-debt")).findByText(/250/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));

    expect(await within(pension).findByText(/1,000/)).toBeInTheDocument();
    expect(screen.queryByTestId("load-error")).not.toBeInTheDocument();
  });
});

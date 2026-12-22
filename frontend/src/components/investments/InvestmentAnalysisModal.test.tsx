import { describe, it, expect, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { InvestmentAnalysis, InvestmentMetrics } from "../../services/api";
import { InvestmentAnalysisModal } from "./InvestmentAnalysisModal";

function analysis(metrics: Partial<InvestmentMetrics> = {}): InvestmentAnalysis {
  return {
    metrics: {
      total_deposits: 20000,
      total_withdrawals: 0,
      opening_balance: 0,
      net_invested: 20000,
      current_balance: 25000,
      absolute_profit_loss: 5000,
      roi_percentage: 25,
      total_years: 2,
      cagr_percentage: 11.8,
      first_transaction_date: "2024-03-01",
      ...metrics,
    },
    history: [
      { date: "2026-02-01", balance: 24000 },
      { date: "2026-03-01", balance: 25000 },
    ],
    flows: [],
  };
}

function openDialog(onClose: () => void = () => {}) {
  renderWithProviders(
    <InvestmentAnalysisModal
      investmentId={1}
      investment={{ id: 1, name: "S&P 500 ETF" }}
      onClose={onClose}
    />,
  );
  return screen.getByRole("dialog", { name: "Investment Analysis" });
}

const answerWith = (body: InvestmentAnalysis) =>
  server.use(http.get("/api/investments/:id/analysis", () => HttpResponse.json(body)));

const kpi = async (title: string) =>
  (await screen.findByText(title)).closest<HTMLElement>('[data-testid="investment-kpi"]')!;

describe("InvestmentAnalysisModal", () => {
  it("shows the yearly return of a holding that has one", async () => {
    answerWith(analysis());
    openDialog();
    expect(await kpi("CAGR")).toHaveTextContent("+11.80%");
  });

  it("shows a dash when the holding is too young for a yearly return", async () => {
    answerWith(analysis({ cagr_percentage: null, total_years: 0.4 }));
    openDialog();
    expect(await kpi("CAGR")).toHaveTextContent("—");
    expect(await kpi("CAGR")).not.toHaveTextContent("%");
    expect(await kpi("ROI")).toHaveTextContent("+25.00%");
  });

  it("says so when the analysis can't be read, and asks again on request", async () => {
    server.use(
      http.get("/api/investments/:id/analysis", () => new HttpResponse(null, { status: 500 })),
    );
    const dialog = openDialog();
    expect(await within(dialog).findByText("Couldn't load this.")).toBeInTheDocument();

    answerWith(analysis());
    fireEvent.click(within(dialog).getByRole("button", { name: "Try Again" }));

    expect(await kpi("CAGR")).toHaveTextContent("+11.80%");
    expect(within(dialog).queryByTestId("load-error")).not.toBeInTheDocument();
  });

  it("gives up a snapshot edit on the first Escape and closes on the next", async () => {
    answerWith(analysis());
    const onClose = vi.fn();
    const dialog = openDialog(onClose);
    fireEvent.click(await within(dialog).findByTitle("Edit"));
    expect(within(dialog).getByDisplayValue("25000")).toBeInTheDocument();

    fireEvent.keyDown(within(dialog).getByDisplayValue("25000"), { key: "Escape" });
    expect(within(dialog).queryByDisplayValue("25000")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

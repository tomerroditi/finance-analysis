import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ClearingHouseReport } from "../../services/api";
import type { PensionKpis } from "../../utils/pensionKpis";
import { PensionHeadline } from "./PensionHeadline";

const KPIS: PensionKpis = {
  totalBalance: 377_764,
  fundCount: 3,
  balanceAsOf: "2026-08-31",
  recentDeposits: 36_000,
  monthlyDepositAvg: 3_000,
  ytdProfit: 12_500,
  costsThisYear: 2_950,
  riskCost: 2_130,
  managementFee: 820,
  unclassified: 0,
  feeOnSavingsPct: 0.22,
  feeOnDepositsPct: 1.5,
};

describe("PensionHeadline", () => {
  it("leads with savings and the expected monthly pension", () => {
    render(
      <PensionHeadline
        kpis={KPIS}
        report={{ forecast_monthly_pension: 40_691 } as ClearingHouseReport}
      />,
    );
    expect(screen.getByTestId("pension-kpi-balance").textContent).toContain("377,764");
    expect(screen.getByTestId("pension-kpi-balance").textContent).toContain("3 funds");
    expect(screen.getByTestId("clearing-house-monthly-pension").textContent).toContain("40,691");
    expect(screen.getByTestId("pension-kpi-deposits").textContent).toContain("3,000");
    expect(screen.getByTestId("pension-kpi-profit").textContent).toContain("+12,500");
  });

  it("shows only what is known when no report or profit exists", () => {
    render(<PensionHeadline kpis={{ ...KPIS, ytdProfit: null }} report={undefined} />);
    expect(screen.queryByTestId("clearing-house-monthly-pension")).toBeNull();
    expect(screen.queryByTestId("pension-kpi-profit")).toBeNull();
  });
});

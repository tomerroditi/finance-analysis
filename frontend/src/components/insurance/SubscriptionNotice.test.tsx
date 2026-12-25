import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ClearingHouseReport } from "../../services/api";
import { SubscriptionNotice } from "./SubscriptionNotice";

const report = (monthsLeft: number) =>
  ({
    subscription_expires: "2099-04-11",
    subscription_months_left: monthsLeft,
  }) as ClearingHouseReport;

describe("SubscriptionNotice", () => {
  it("warns when one report is left", () => {
    render(<SubscriptionNotice reports={[report(1)]} />);
    expect(screen.getByTestId("clearing-house-subscription-notice").textContent).toContain(
      "1 monthly report left",
    );
  });

  it("stays hidden while the subscription has time left, or without a report", () => {
    const { rerender } = render(<SubscriptionNotice reports={[report(7)]} />);
    expect(screen.queryByTestId("clearing-house-subscription-notice")).toBeNull();
    rerender(<SubscriptionNotice reports={[]} />);
    expect(screen.queryByTestId("clearing-house-subscription-notice")).toBeNull();
  });
});

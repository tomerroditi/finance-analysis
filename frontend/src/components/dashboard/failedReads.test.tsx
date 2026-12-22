import { describe, it, expect } from "vitest";
import type { ReactElement } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import { EarlyRetirementCard } from "./EarlyRetirementCard";
import { GoalsSection } from "./GoalsSection";
import { NetWorthCard } from "./NetWorthCard";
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

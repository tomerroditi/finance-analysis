import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { Transaction } from "../../types/transaction";
import { monthsAgoKey } from "../../utils/dateFormatting";
import { NetWorthCard } from "./NetWorthCard";
import { RecentTransactionsFeed } from "./RecentTransactionsSection";

/** Labels that must name the time they are really about. */
describe("the net worth card's change chips", () => {
  it("leave out the periods longer than the history", async () => {
    server.use(
      http.get("/api/analytics/net-worth-over-time", () =>
        HttpResponse.json(
          Array.from({ length: 8 }, (_, i) => ({
            month: monthsAgoKey(7 - i),
            bank_balance: 1000 + i,
            investment_value: 0,
            net_worth: 1000 + i,
          })),
        ),
      ),
    );
    renderWithProviders(<NetWorthCard />);

    const chips = await screen.findByTestId("net-worth-change-chips");
    expect(Array.from(chips.children, (chip) => chip.firstElementChild?.textContent)).toEqual([
      "6M change",
      "1M change",
    ]);
  });
});

describe("the transaction feed's dates", () => {
  it("keep the same day of two years apart, and name the older year", () => {
    const row = (id: number, date: string) =>
      ({
        unique_id: String(id),
        source: "bank_transactions",
        description: `Row ${id}`,
        amount: -10,
        date,
      }) as Transaction;
    renderWithProviders(
      <RecentTransactionsFeed
        embedded
        transactions={[row(1, "2021-03-20"), row(2, "2020-03-20")]}
        categoryIcons={undefined}
        isLoading={false}
      />,
    );

    expect(screen.getAllByTestId("recent-tx-date").map((el) => el.textContent)).toEqual([
      "20/03/2021",
      "20/03/2020",
    ]);
  });
});

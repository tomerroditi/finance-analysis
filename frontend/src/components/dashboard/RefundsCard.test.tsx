import { describe, it, expect } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import { RefundsCard } from "./RefundsCard";

const source = (id: number, available: number, leftover_dismissed: boolean) => ({
  refund_source: "bank_transactions",
  refund_transaction_id: id,
  transaction_amount: available + 50,
  total_allocated: 50,
  available,
  leftover_dismissed,
  allocations: [],
});

describe("RefundsCard", () => {
  it("leaves remainders dismissed as not a refund out of Unallocated", async () => {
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
      http.get("/api/pending-refunds/refund-sources", () =>
        HttpResponse.json([source(1, 30, false), source(2, 9000, true)]),
      ),
    );
    renderWithProviders(<RefundsCard />);

    const figure = await screen.findByTestId("refunds-card-unallocated");
    await waitFor(() => expect(figure).toHaveTextContent(/^\D*30\D*$/));
  });
});

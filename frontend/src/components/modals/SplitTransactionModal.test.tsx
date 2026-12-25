import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { Transaction } from "../../types/transaction";
import { SplitTransactionModal } from "./SplitTransactionModal";

const part = (splitId: number, amount: number, category: string, tag: string): Transaction => ({
  unique_id: `split_${splitId}`,
  split_id: splitId,
  type: "split_child",
  source: "bank_transactions",
  description: "HARDWARE STORE",
  amount,
  date: "2026-03-10",
  category,
  tag,
  parent_unique_id: 50,
  parent_category: "Food",
  parent_tag: "Groceries",
  parent_amount: -100,
});
const small = part(13, -30, "Transport", "Fuel");
const large = part(12, -70, "Food", "Restaurants");

const amounts = async () =>
  (await screen.findAllByRole<HTMLInputElement>("spinbutton")).map((input) => input.value);

describe("SplitTransactionModal creating a category inline", () => {
  it("keeps the amounts typed and parts added while it is being saved", async () => {
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.post("/api/tagging/categories", async () => {
        await held;
        return HttpResponse.json({ status: "ok" });
      }),
    );
    const user = userEvent.setup();
    const whole: Transaction = {
      unique_id: "50",
      source: "bank_transactions",
      description: "HARDWARE STORE",
      amount: -100,
      date: "2026-03-10",
      category: "Food",
      tag: "Groceries",
    };
    renderWithProviders(<SplitTransactionModal transaction={whole} onClose={() => {}} />);
    expect(await amounts()).toEqual(["50", "50"]);
    await user.click(screen.getAllByRole("button", { name: /^Category/ })[0]);
    await user.click(await screen.findByRole("button", { name: "Create new" }));
    await user.type(screen.getByPlaceholderText("Enter name..."), "Hobbies{Enter}");

    fireEvent.change(screen.getAllByRole("spinbutton")[1], { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /add split/i }));
    answer();

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Category/ })[0]).toHaveTextContent("Hobbies"),
    );
    expect(await amounts()).toEqual(["50", "20", ""]);
  });
});

describe("SplitTransactionModal on a transaction already split", () => {
  it("opens on every part, whichever one it was opened from", async () => {
    // A budget pool lists only the parts it claims, so the rest are read.
    server.use(
      http.get("/api/transactions/", () =>
        HttpResponse.json([small, { ...small, source: "cash_transactions" }, large]),
      ),
    );
    renderWithProviders(<SplitTransactionModal transaction={small} onClose={() => {}} />);

    expect(await amounts()).toEqual(["70", "30"]);
    expect(screen.getByRole("dialog", { name: "Edit Split" })).toBeInTheDocument();
  });

  it("replaces the parts of the transaction behind them", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const sent: unknown[] = [];
    server.use(
      http.get("/api/transactions/", () => HttpResponse.json([large, small])),
      http.post("/api/transactions/:id/split", async ({ params, request }) => {
        sent.push([params.id, await request.json()]);
        return HttpResponse.json({ status: "ok" });
      }),
    );
    renderWithProviders(<SplitTransactionModal transaction={small} onClose={onClose} />);
    const [first, second] = await screen.findAllByRole("spinbutton");
    fireEvent.change(first, { target: { value: "60" } });
    fireEvent.change(second, { target: { value: "40" } });

    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent).toEqual([
        [
          "50",
          {
            source: "bank_transactions",
            splits: [
              { amount: -60, category: "Food", tag: "Restaurants" },
              { amount: -40, category: "Transport", tag: "Fuel" },
            ],
          },
        ],
      ]),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says so when the parts cannot be read, rather than starting them over", async () => {
    server.use(http.get("/api/transactions/", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<SplitTransactionModal transaction={small} onClose={() => {}} />);

    expect(await screen.findByText("Couldn't load this.")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  });
});

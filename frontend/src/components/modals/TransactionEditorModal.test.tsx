import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { renderWithProviders } from "../../test-utils";
import { server } from "../../mocks/server";
import type { Transaction } from "../../types/transaction";
import { TransactionEditorModal } from "./TransactionEditorModal";

const cashTransaction = {
  unique_id: "12",
  source: "cash_transactions",
  description: "Groceries",
  amount: -150,
  date: "2026-03-15",
  category: "Food",
  tag: "Groceries",
  account_name: "Wallet",
};

function renderEditor(transaction: Transaction = cashTransaction) {
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  const utils = renderWithProviders(
    <TransactionEditorModal
      transaction={transaction}
      onSuccess={onSuccess}
      onClose={onClose}
    />,
  );
  const amountInput = screen.getByRole("spinbutton") as HTMLInputElement;
  return { ...utils, amountInput, onSuccess, onClose };
}

describe("TransactionEditorModal amount field", () => {
  let puts: number;

  beforeEach(() => {
    puts = 0;
    server.use(
      http.put("/api/transactions/:id", async () => {
        puts += 1;
        return HttpResponse.json({ status: "ok" });
      }),
    );
  });

  // Regression: `amount: parseFloat(e.target.value)` stored NaN the moment
  // the field was cleared. React rendered "NaN" back into the controlled
  // input and submit serialised `"amount": null`, which the backend rejected
  // with a 422 behind a generic "failed to update" toast naming no field.
  it("renders an empty field, never NaN, when the amount is cleared", () => {
    const { amountInput } = renderEditor();
    expect(amountInput.value).toBe("-150");

    fireEvent.change(amountInput, { target: { value: "" } });
    expect(amountInput.value).toBe("");
    expect(amountInput.value).not.toContain("NaN");
  });

  it("blocks submit with a named error instead of sending a null amount", async () => {
    const { amountInput, onSuccess } = renderEditor();
    fireEvent.change(amountInput, { target: { value: "" } });
    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() =>
      expect(screen.getByText(/valid amount/i)).toBeInTheDocument(),
    );
    expect(puts).toBe(0);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("submits normally once a valid amount is entered", async () => {
    const { amountInput, onSuccess } = renderEditor();
    fireEvent.change(amountInput, { target: { value: "" } });
    fireEvent.change(amountInput, { target: { value: "-42.5" } });
    expect(amountInput.value).toBe("-42.5");

    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(puts).toBe(1);
  });
});

describe("TransactionEditorModal creating a tag inline", () => {
  it("keeps what is typed while the new tag is being saved", async () => {
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.use(
      http.post("/api/tagging/tags", async () => {
        await held;
        return HttpResponse.json({ status: "ok" });
      }),
    );
    const user = userEvent.setup();
    renderEditor();
    await user.click(await screen.findByRole("button", { name: /^Tag/ }));
    await user.click(await screen.findByRole("button", { name: "Create new" }));
    await user.type(screen.getByPlaceholderText("Enter name..."), "Bakery{Enter}");

    const note = screen.getByTestId("tx-note-input");
    fireEvent.change(note, { target: { value: "Birthday cake" } });
    answer();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Tag/ })).toHaveTextContent("Bakery"),
    );
    expect(note).toHaveValue("Birthday cake");
  });
});

describe("TransactionEditorModal on a split transaction", () => {
  const part: Transaction = {
    ...cashTransaction,
    unique_id: "split_7",
    split_id: 7,
    type: "split_child",
    amount: -90,
    parent_unique_id: 12,
    parent_amount: -150,
  };
  let sent: unknown[];

  beforeEach(() => {
    sent = [];
    server.use(
      http.put("/api/transactions/splits/:id", async ({ params, request }) => {
        sent.push([`part ${params.id}`, await request.json()]);
        return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
      }),
      http.put("/api/transactions/:id", async ({ params, request }) => {
        sent.push([params.id, await request.json()]);
        return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
      }),
    );
  });

  it("saves a part's tag on the part, and its amount nowhere", async () => {
    const { amountInput, onSuccess } = renderEditor(part);
    expect(amountInput).toBeDisabled();
    expect(screen.getByText(/one part of a split transaction/)).toBeInTheDocument();

    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent).toEqual([["part 7", { category: "Food", tag: "Groceries" }]]);
  });

  it("writes a note typed on a part to the whole transaction", async () => {
    const { amountInput, onSuccess } = renderEditor(part);
    fireEvent.change(screen.getByTestId("tx-note-input"), { target: { value: "For Dana" } });
    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent).toEqual([
      ["part 7", { category: "Food", tag: "Groceries" }],
      ["12", { source: "cash_transactions", note: "For Dana" }],
    ]);
  });

  it("keeps the amount of a split cash transaction out of the save", async () => {
    const { amountInput, onSuccess } = renderEditor({ ...cashTransaction, type: "split_parent" });
    expect(amountInput).toBeDisabled();
    expect(screen.getByText(/Undo the split to change its amount/)).toBeInTheDocument();

    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sent).toEqual([["12", expect.objectContaining({ category: "Food" })]]);
    expect((sent[0] as [string, object])[1]).not.toHaveProperty("amount");
  });
});

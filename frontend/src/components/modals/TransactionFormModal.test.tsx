import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { renderWithProviders } from "../../test-utils";
import { server } from "../../mocks/server";
import { TransactionFormModal } from "./TransactionFormModal";

describe("TransactionFormModal amount field", () => {
  let posts: unknown[];

  beforeEach(() => {
    posts = [];
    server.use(
      http.post("/api/transactions/", async ({ request }) => {
        posts.push(await request.json());
        return HttpResponse.json({ status: "ok" });
      }),
    );
  });

  function renderCreate() {
    const onSuccess = vi.fn();
    const utils = renderWithProviders(
      <TransactionFormModal
        isOpen
        service="cash"
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />,
    );
    const amountInput = screen.getByRole("spinbutton") as HTMLInputElement;
    return { ...utils, amountInput, onSuccess };
  }

  // Same regression as TransactionEditorModal: a cleared field became NaN,
  // which serialised to `"amount": null` and came back 422 behind a generic
  // "failed to save" toast.
  it("keeps a cleared amount field empty rather than NaN", () => {
    const { amountInput } = renderCreate();
    fireEvent.change(amountInput, { target: { value: "" } });
    expect(amountInput.value).toBe("");
    expect(amountInput.value).not.toContain("NaN");
  });

  it("blocks submit with a named error instead of posting a null amount", async () => {
    const { amountInput, onSuccess } = renderCreate();
    fireEvent.change(amountInput, { target: { value: "" } });
    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() =>
      expect(screen.getByText(/valid amount/i)).toBeInTheDocument(),
    );
    expect(posts).toEqual([]);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("keeps what is typed while a new category is being saved", async () => {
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
    const { amountInput } = renderCreate();
    await user.click(screen.getByRole("button", { name: /^Category/ }));
    await user.click(await screen.findByRole("button", { name: "Create new" }));
    await user.type(screen.getByPlaceholderText("Enter name..."), "Hobbies{Enter}");

    fireEvent.change(amountInput, { target: { value: "42.5" } });
    answer();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Category/ })).toHaveTextContent("Hobbies"),
    );
    expect(amountInput).toHaveValue(42.5);
  });

  it("posts a valid amount as a negative expense", async () => {
    const { amountInput, onSuccess } = renderCreate();
    fireEvent.change(amountInput, { target: { value: "42.5" } });
    fireEvent.submit(amountInput.closest("form")!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(posts).toEqual([expect.objectContaining({ amount: -42.5, service: "cash" })]);
  });
});

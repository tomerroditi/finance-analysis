import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../mocks/server";
import { renderWithProviders } from "../../test-utils";
import type { Transaction } from "../../types/transaction";
import { TagReviewQueue } from "./TagReviewQueue";

const row = (id: string, description: string, over: Partial<Transaction> = {}): Transaction => ({
  unique_id: id,
  source: "bank_transactions",
  description,
  amount: -80,
  date: "2026-03-10",
  account_name: "Main",
  ...over,
});

const queueOf = (transactions: Transaction[]) => (
  <TagReviewQueue isOpen onClose={() => {}} transactions={transactions} />
);
const progress = () => screen.getByTestId("tag-review-progress").textContent;
const current = () => screen.getByTestId("tag-review-current");

/** Collect the tag writes sent from here on, whichever route they take. */
function captureTags(): string[] {
  const sent: string[] = [];
  server.use(
    http.put("/api/transactions/:id/tag", ({ params, request }) => {
      const query = new URL(request.url).searchParams;
      sent.push(`${params.id}: ${query.get("category")} / ${query.get("tag")}`);
      return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
    }),
    http.put("/api/transactions/splits/:id", async ({ params, request }) => {
      const { category, tag } = (await request.json()) as { category: string; tag: string };
      sent.push(`part ${params.id}: ${category} / ${tag}`);
      return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
    }),
  );
  return sent;
}

describe("TagReviewQueue", () => {
  it("asks about rows with no category, not rows that only lack a tag", () => {
    renderWithProviders(
      queueOf([
        row("1", "KIOSK"),
        row("2", "PHARMACY", { category: "Health", tag: "" }),
        row("3", "BAKERY", { category: "Uncategorized" }),
      ]),
    );

    expect(progress()).toBe("1 of 2");
    expect(current()).toHaveTextContent("KIOSK");
  });

  it("tags a split part through the part, not through the transaction it came from", async () => {
    const user = userEvent.setup();
    const sent = captureTags();
    renderWithProviders(
      queueOf([
        row("split_12", "HARDWARE STORE", {
          split_id: 12,
          type: "split_child",
          parent_unique_id: 50,
        }),
        row("7", "HARDWARE STORE", { category: "Home", tag: "Repairs" }),
      ]),
    );
    await user.keyboard("1");

    await waitFor(() => expect(sent).toEqual(["part 12: Home / Repairs"]));
  });

  it("goes back past the rows already tagged, to the last one still waiting", async () => {
    const user = userEvent.setup();
    captureTags();
    const rows = [
      row("1", "KIOSK"),
      row("2", "BAKERY"),
      row("3", "FLORIST"),
      row("9", "BAKERY", { category: "Food", tag: "Groceries" }),
    ];
    const { rerender } = renderWithProviders(queueOf(rows));
    const back = () => screen.getByRole("button", { name: "Back" });
    expect(back()).toBeDisabled();

    await user.keyboard("s");
    expect(current()).toHaveTextContent("BAKERY");
    await user.keyboard("1");
    // The list behind the dialog shows the new tag at once.
    rerender(
      queueOf(rows.map((tx) => (tx.unique_id === "2" ? { ...tx, category: "Food", tag: "Groceries" } : tx))),
    );
    expect(current()).toHaveTextContent("FLORIST");

    await user.click(back());
    expect(progress()).toBe("1 of 3");
    expect(current()).toHaveTextContent("KIOSK");
    expect(back()).toBeDisabled();
  });

  it("applies a merchant's category that never had a tag", async () => {
    const user = userEvent.setup();
    const sent = captureTags();
    renderWithProviders(
      queueOf([row("1", "KIOSK"), row("9", "KIOSK", { category: "Food", tag: undefined })]),
    );

    await user.click(screen.getByTestId("tag-review-suggestion"));

    await waitFor(() => expect(sent).toEqual(["1: Food / "]));
    expect(screen.queryByTestId("tag-review-current")).not.toBeInTheDocument();
  });

  it("asks for the tag first when that category is to become a rule", async () => {
    const user = userEvent.setup();
    const sent = captureTags();
    renderWithProviders(
      queueOf([row("1", "KIOSK"), row("9", "KIOSK", { category: "Food", tag: undefined })]),
    );

    await user.click(screen.getByRole("checkbox", { name: /Always tag this merchant/ }));
    await user.click(screen.getByTestId("tag-review-suggestion"));

    expect(progress()).toBe("1 of 1");
    expect(await screen.findByRole("button", { name: "Food" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apply/ })).toBeDisabled();
    expect(sent).toEqual([]);
  });

  it("leaves the keys to whatever is open over the queue", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        {queueOf([row("1", "KIOSK"), row("2", "BAKERY")])}
        <button type="button">On top of the queue</button>
      </>,
    );

    screen.getByRole("button", { name: "On top of the queue" }).focus();
    await user.keyboard("s");
    expect(progress()).toBe("1 of 2");

    within(screen.getByRole("dialog")).getByRole("button", { name: /^Skip/ }).focus();
    await user.keyboard("s");
    expect(progress()).toBe("2 of 2");
  });
});

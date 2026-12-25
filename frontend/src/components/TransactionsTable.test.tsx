import { describe, it, expect, vi } from "vitest";
import { delay, http, HttpResponse } from "msw";
import { fireEvent, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils";
import { TransactionsTable } from "./TransactionsTable";
import type { Transaction } from "../types/transaction";
import type { PendingRefund } from "../services/api";
import { server } from "../mocks/server";

const makeTx = (overrides: Partial<Transaction> = {}): Transaction => ({
  id: 1,
  unique_id: "1",
  amount: -100,
  date: "2026-01-15",
  description: "Test transaction",
  category: "Food",
  tag: "Groceries",
  provider: "Leumi",
  account_name: "Main",
  source: "bank_transactions",
  ...overrides,
});

const sampleTransactions: Transaction[] = [
  makeTx({ id: 1, unique_id: "1", description: "Supermarket", amount: -200, date: "2026-01-10" }),
  makeTx({ id: 2, unique_id: "2", description: "Bus fare", category: "Transport", tag: "Public Transport", amount: -15, date: "2026-01-12" }),
  makeTx({ id: 3, unique_id: "3", description: "Salary deposit", category: "Salary", tag: "-", amount: 8000, date: "2026-01-01" }),
  makeTx({ id: 4, unique_id: "4", description: "Restaurant dinner", category: "Food", tag: "Restaurants", amount: -150, date: "2026-01-20" }),
  makeTx({ id: 5, unique_id: "5", description: "Fuel", category: "Transport", tag: "Fuel", amount: -300, date: "2026-02-01" }),
];

/** A part of bank transaction 50, a ₪100 purchase tagged Food / Groceries. */
const makePart = (splitId: number, amount: number, overrides: Partial<Transaction> = {}) =>
  makeTx({
    id: undefined,
    unique_id: `split_${splitId}`,
    split_id: splitId,
    type: "split_child",
    parent_unique_id: 50,
    parent_category: "Food",
    parent_tag: "Groceries",
    parent_amount: -100,
    description: `Hardware store ${splitId}`,
    amount,
    ...overrides,
  });

/** The floating bar the ticked rows are acted on from. */
const bulkBar = () => screen.getByTitle("Cancel selection").closest<HTMLElement>(".fixed")!;
const selectedCount = () =>
  within(bulkBar()).getByText("selected").previousElementSibling!.textContent;

/** Collect the bodies of the bulk tag requests sent from here on. */
function captureBulkTags(): unknown[] {
  const sent: unknown[] = [];
  server.use(
    http.post("/api/transactions/bulk-tag", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
    }),
  );
  return sent;
}

function renderTable(overrides: Partial<Parameters<typeof TransactionsTable>[0]> = {}) {
  return renderWithProviders(
    <TransactionsTable transactions={sampleTransactions} {...overrides} />,
  );
}

describe("TransactionsTable", () => {
  describe("rendering", () => {
    it("renders all transactions", () => {
      renderTable();
      expect(screen.getByText("Supermarket")).toBeInTheDocument();
      expect(screen.getByText("Bus fare")).toBeInTheDocument();
      expect(screen.getByText("Salary deposit")).toBeInTheDocument();
      expect(screen.getByText("Restaurant dinner")).toBeInTheDocument();
      expect(screen.getByText("Fuel")).toBeInTheDocument();
    });

    it("shows empty state when no transactions", () => {
      renderWithProviders(<TransactionsTable transactions={[]} />);
      expect(screen.getByText("No transactions found.")).toBeInTheDocument();
    });

    it("displays formatted amounts", () => {
      renderTable({ transactions: [makeTx({ amount: -1234.56 })] });
      // The amount should appear formatted (the exact format depends on implementation)
      expect(screen.getByText(/1,234/)).toBeInTheDocument();
    });
  });

  describe("sorting", () => {
    it("defaults to sorting by date descending", () => {
      renderTable();
      const rows = screen.getAllByRole("row");
      // First data row (after header) should be the most recent date
      // 2026-02-01 (Fuel) is the most recent
      const firstDataRow = rows[1];
      expect(within(firstDataRow).getByText("Fuel")).toBeInTheDocument();
    });

    it("sorts by a different column on click", async () => {
      const user = userEvent.setup();
      renderTable();
      const amountHeader = screen.getByRole("columnheader", { name: "Amount" });
      expect(amountHeader).toHaveAttribute("aria-sort", "none");
      await user.click(within(amountHeader).getByRole("button", { name: "Amount" }));
      expect(amountHeader).toHaveAttribute("aria-sort", "ascending");
      // Amount sorting compares ABSOLUTE values (expenses and income mixed),
      // so ascending is: -15 (Bus fare), -150, -200, -300, 8000.
      // (Before SortableHeader was hoisted to module scope this click was
      // silently eaten by a header remount and the assertion passed on the
      // default date-desc order by coincidence.)
      const rows = screen.getAllByRole("row");
      const firstDataRow = rows[1];
      expect(within(firstDataRow).getByText("Bus fare")).toBeInTheDocument();
    });

    it("sorts from the keyboard", async () => {
      const user = userEvent.setup();
      renderTable();
      screen.getByRole("button", { name: "Date" }).focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("columnheader", { name: "Date" })).toHaveAttribute("aria-sort", "none");
      await user.keyboard("{Enter}");
      expect(screen.getByRole("columnheader", { name: "Date" })).toHaveAttribute(
        "aria-sort",
        "ascending",
      );
      expect(within(screen.getAllByRole("row")[1]).getByText("Salary deposit")).toBeInTheDocument();
    });
  });

  describe("pagination", () => {
    it("paginates with custom rowsPerPage", () => {
      renderTable({ rowsPerPage: 2 });
      // Only 2 rows should be visible (plus header)
      const dataRows = screen.getAllByRole("row").slice(1);
      expect(dataRows).toHaveLength(2);
    });

    it("shows pagination info", () => {
      renderTable({ rowsPerPage: 2 });
      expect(screen.getByText(/Showing/)).toBeInTheDocument();
      expect(screen.getByText(/Page/)).toBeInTheDocument();
    });

    it("navigates to next page", async () => {
      const user = userEvent.setup();
      renderTable({ rowsPerPage: 2 });

      // Initially showing first 2 rows (Fuel and Restaurant dinner — desc by date)
      expect(screen.getByText("Fuel")).toBeInTheDocument();
      expect(screen.getByText("Restaurant dinner")).toBeInTheDocument();
      expect(screen.queryByText("Supermarket")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Next page" }));

      // Page 2 should show different transactions
      expect(screen.queryByText("Fuel")).not.toBeInTheDocument();
    });

    it("stays on its page when the rows behind it are refetched", async () => {
      const user = userEvent.setup();
      const { rerender } = renderTable({ rowsPerPage: 2 });
      await user.click(screen.getByRole("button", { name: "Next page" }));
      expect(screen.getByText("Supermarket")).toBeInTheDocument();

      rerender(
        <TransactionsTable transactions={sampleTransactions.map((tx) => ({ ...tx }))} rowsPerPage={2} />,
      );

      expect(screen.getByText("Supermarket")).toBeInTheDocument();
      expect(screen.queryByText("Fuel")).not.toBeInTheDocument();
    });

    it("steps back to the last page left when its own rows are gone", async () => {
      const user = userEvent.setup();
      const { rerender } = renderTable({ rowsPerPage: 2 });
      await user.click(screen.getByRole("button", { name: "Last page" }));
      expect(screen.getByText("Salary deposit")).toBeInTheDocument();

      rerender(
        <TransactionsTable
          transactions={sampleTransactions.filter((tx) => tx.description !== "Salary deposit")}
          rowsPerPage={2}
        />,
      );

      expect(screen.getByText("Supermarket")).toBeInTheDocument();
      expect(screen.queryByText("No transactions found.")).not.toBeInTheDocument();
    });
  });

  describe("selection", () => {
    it("shows checkboxes when showSelection is true", () => {
      renderTable({ showSelection: true });
      const checkboxes = screen.getAllByRole("checkbox");
      // Header checkbox + one per row
      expect(checkboxes.length).toBeGreaterThan(0);
    });

    it("does not show checkboxes when showSelection is false", () => {
      renderTable({ showSelection: false });
      expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    });

    it("names each row's checkbox after its transaction", async () => {
      const user = userEvent.setup();
      renderTable({ showSelection: true, showBulkActions: true });

      await user.click(screen.getByRole("checkbox", { name: "Select Bus fare" }));

      expect(screen.getByRole("checkbox", { name: "Select Bus fare" })).toBeChecked();
      expect(selectedCount()).toBe("1");
    });

    it("select all takes the page's rows, and gives them all back", async () => {
      const user = userEvent.setup();
      renderTable({ showSelection: true, showBulkActions: true });
      const all = screen.getByRole("checkbox", { name: "Select all rows on this page" });

      await user.click(all);
      expect(selectedCount()).toBe("5");

      await user.click(all);
      expect(screen.queryByTitle("Cancel selection")).not.toBeInTheDocument();
    });

    it("select all adds the page to what is ticked, here and on other pages", async () => {
      const user = userEvent.setup();
      renderTable({ showSelection: true, showBulkActions: true, rowsPerPage: 3 });
      const all = screen.getByRole("checkbox", { name: "Select all rows on this page" });

      await user.click(screen.getByRole("checkbox", { name: "Select Fuel" }));
      expect(all).not.toBeChecked();
      await user.click(all);
      expect(all).toBeChecked();
      expect(selectedCount()).toBe("3");

      await user.click(screen.getByRole("button", { name: "Next page" }));
      await user.click(all);
      expect(selectedCount()).toBe("5");

      await user.click(all);
      expect(selectedCount()).toBe("3");
    });
  });

  describe("bulk actions", () => {
    it("keeps a description typed while a new category is being saved", async () => {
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
      renderTable({
        transactions: [makeTx({ source: "cash_transactions", description: "Kiosk" })],
        showSelection: true,
        showBulkActions: true,
      });
      await user.click(screen.getByRole("checkbox", { name: "Select Kiosk" }));
      const bar = within(bulkBar());
      await user.click(await bar.findByRole("button", { name: "Category" }));
      await user.click(await screen.findByRole("button", { name: "Create new" }));
      await user.type(screen.getByPlaceholderText("Enter name..."), "Hobbies{Enter}");

      const description = bar.getByPlaceholderText("Description");
      fireEvent.change(description, { target: { value: "Market stall" } });
      answer();

      await bar.findByRole("button", { name: "Hobbies" });
      expect(description).toHaveValue("Market stall");
    });

    it("sends an empty tag with a category picked alone, and names parts by their split", async () => {
      const user = userEvent.setup();
      const sent = captureBulkTags();
      renderTable({
        transactions: [makeTx({ unique_id: "1", description: "Supermarket" }), makePart(12, -70)],
        showSelection: true,
        showBulkActions: true,
      });
      await user.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));

      const bar = within(bulkBar());
      await user.click(await bar.findByRole("button", { name: "Category" }));
      await user.click(await screen.findByRole("option", { name: "Transport" }));
      await user.click(bar.getByTitle("Apply changes"));

      // Without the tag the rows would keep the old category's: "Transport / Groceries".
      await waitFor(() =>
        expect(sent).toEqual([
          {
            source: "bank_transactions",
            transaction_ids: ["1"],
            split_ids: [12],
            category: "Transport",
            tag: "",
          },
        ]),
      );
    });

    it("leaves out the ticked rows a filter has since hidden", async () => {
      const user = userEvent.setup();
      const sent = captureBulkTags();
      renderTable({ showSelection: true, showBulkActions: true, showFilter: true });
      await user.click(screen.getByRole("checkbox", { name: "Select Bus fare" }));
      await user.click(screen.getByRole("checkbox", { name: "Select Supermarket" }));
      expect(selectedCount()).toBe("2");

      await user.type(screen.getByRole("textbox", { name: /search/i }), "Supermarket");
      expect(selectedCount()).toBe("1");
      await user.click(
        within(bulkBar()).getByRole("button", { name: "Clear category and tag" }),
      );
      await user.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Clear" }),
      );

      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toMatchObject({ transaction_ids: ["1"], split_ids: [] });
    });

    it("starts another list with nothing selected", async () => {
      const user = userEvent.setup();
      const props = { showSelection: true, showBulkActions: true };
      const { rerender } = renderTable({ ...props, listKey: "banks" });
      await user.click(screen.getByRole("checkbox", { name: "Select Bus fare" }));

      rerender(<TransactionsTable transactions={sampleTransactions} {...props} listKey="all" />);

      expect(screen.getByRole("checkbox", { name: "Select Bus fare" })).not.toBeChecked();
      expect(screen.queryByTitle("Cancel selection")).not.toBeInTheDocument();
    });
  });

  describe("deleting", () => {
    it("closes on the click and sends one delete", async () => {
      const user = userEvent.setup();
      const deleted: string[] = [];
      server.use(
        http.delete("/api/transactions/:id", async ({ params }) => {
          deleted.push(String(params.id));
          await delay(50);
          return HttpResponse.json({ status: "ok" });
        }),
      );
      renderTable({
        transactions: [makeTx({ unique_id: "9", source: "cash_transactions", description: "Coffee" })],
        showActions: true,
        showDelete: true,
      });
      await user.click(screen.getByRole("button", { name: "More actions" }));
      await user.click(screen.getByRole("menuitem", { name: "Delete" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Coffee");

      await user.click(within(dialog).getByRole("button", { name: "Delete" }));

      // Gone while the request is still out: there is nothing left to press twice.
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      await waitFor(() => expect(deleted).toEqual(["9"]));
    });
  });

  describe("split parts", () => {
    const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole("button", { name: "More actions" }));
    };

    it("offers to edit or undo the split, never to delete the part", async () => {
      const user = userEvent.setup();
      renderTable({
        transactions: [makePart(12, -70, { source: "cash_transactions" })],
        showActions: true,
        showDelete: true,
      });
      await openMenu(user);

      expect(screen.getByRole("menuitem", { name: "Edit split" })).toBeInTheDocument();
      expect(screen.getByRole("menuitem", { name: "Undo split" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Split transaction" })).not.toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    });

    it("clears a part through its own route", async () => {
      const user = userEvent.setup();
      const sent: unknown[] = [];
      server.use(
        http.put("/api/transactions/splits/:id", async ({ params, request }) => {
          sent.push([params.id, await request.json()]);
          return HttpResponse.json({ status: "ok", refunds_retagged: 0 });
        }),
      );
      renderTable({ transactions: [makePart(12, -70)], showActions: true });
      await openMenu(user);
      await user.click(screen.getByRole("menuitem", { name: "Clear category and tag" }));

      await waitFor(() => expect(sent).toEqual([["12", { category: "", tag: "" }]]));
    });

    it("undoes the split of the transaction behind it, once confirmed", async () => {
      const user = userEvent.setup();
      const undone: string[] = [];
      server.use(
        http.delete("/api/transactions/:id/split", ({ params, request }) => {
          undone.push(`${params.id} ${new URL(request.url).searchParams.get("source")}`);
          return HttpResponse.json({ status: "ok" });
        }),
      );
      renderTable({ transactions: [makePart(12, -70)], showActions: true });
      await openMenu(user);
      await user.click(screen.getByRole("menuitem", { name: "Undo split" }));
      const dialog = await screen.findByRole("alertdialog");
      expect(undone).toEqual([]);

      await user.click(within(dialog).getByRole("button", { name: "Undo split" }));

      await waitFor(() => expect(undone).toEqual(["50 bank_transactions"]));
    });

    it("waits for a refund on the part, not on the whole purchase", async () => {
      const user = userEvent.setup();
      const sent: unknown[] = [];
      server.use(
        http.post("/api/pending-refunds/", async ({ request }) => {
          sent.push(await request.json());
          return HttpResponse.json({ status: "ok" });
        }),
      );
      renderTable({ transactions: [makePart(12, -70)], showActions: true });
      await user.click(screen.getByRole("button", { name: "Mark as pending refund" }));

      await waitFor(() =>
        expect(sent).toEqual([
          {
            source_type: "split",
            source_id: 12,
            source_table: "bank_transactions",
            expected_amount: 70,
          },
        ]),
      );
    });

    it("opens the parent's details without selecting the row", async () => {
      const user = userEvent.setup();
      renderTable({
        transactions: [makePart(12, -70), makePart(13, -30)],
        showSelection: true,
        showBulkActions: true,
      });
      await user.click(screen.getAllByTestId("split-part-badge")[0]);
      await user.click(screen.getAllByTestId("split-part-row")[1]);

      expect(screen.getByTestId("split-part-details")).toBeInTheDocument();
      expect(screen.queryByTitle("Cancel selection")).not.toBeInTheDocument();
    });
  });

  describe("refund state", () => {
    const refund = (extra: Partial<PendingRefund>): PendingRefund => ({
      id: 3,
      source_type: "transaction",
      source_id: 1,
      source_table: "bank_transactions",
      expected_amount: 100,
      status: "pending",
      total_refunded: 0,
      links: [],
      ...extra,
    });
    const withRefunds = (refunds: PendingRefund[]) =>
      server.use(http.get("/api/pending-refunds/", () => HttpResponse.json(refunds)));

    it("says a closed refund is closed, and does not offer to remove it", async () => {
      withRefunds([refund({ status: "closed", total_refunded: 40 })]);
      renderTable({ transactions: [makeTx({ unique_id: "1" })], showActions: true });

      const mark = await screen.findByTestId("refund-closed");
      expect(mark.tagName).toBe("SPAN");
      expect(mark.title).toMatch(/^Refund closed/);
      expect(mark.querySelector(".animate-pulse")).toBeNull();
      expect(screen.queryByTitle("Cancel pending refund request")).not.toBeInTheDocument();
      expect(screen.queryByTitle("Mark as pending refund")).not.toBeInTheDocument();
    });

    it("keeps offering to cancel one still awaited", async () => {
      withRefunds([refund({})]);
      renderTable({ transactions: [makeTx({ unique_id: "1" })], showActions: true });

      expect(await screen.findByTitle("Cancel pending refund request")).toBeEnabled();
    });

    it("shows the refund awaited on a whole purchase on every part of it", async () => {
      withRefunds([refund({ source_id: 50 })]);
      renderTable({
        transactions: [makePart(12, -70), makePart(13, -30)],
        showActions: true,
      });

      expect(await screen.findAllByTitle("Cancel pending refund request")).toHaveLength(2);
    });
  });

  describe("only untagged", () => {
    it("tells the page when the filter is turned on and off here", async () => {
      const user = userEvent.setup();
      const onOnlyUntaggedChange = vi.fn();
      renderTable({
        transactions: [
          ...sampleTransactions,
          makeTx({ unique_id: "6", description: "Kiosk", category: undefined, tag: undefined }),
        ],
        showFilter: true,
        onOnlyUntaggedChange,
      });
      const toggle = screen.getByRole("checkbox", { name: "Only untagged" });

      await user.click(toggle);
      expect(onOnlyUntaggedChange).toHaveBeenLastCalledWith(true);
      expect(screen.getByText("Kiosk")).toBeInTheDocument();
      expect(screen.queryByText("Supermarket")).not.toBeInTheDocument();

      await user.click(toggle);
      expect(onOnlyUntaggedChange).toHaveBeenLastCalledWith(false);
      expect(screen.getByText("Supermarket")).toBeInTheDocument();
    });
  });

  describe("filter toggle", () => {
    it("shows filter button when showFilter is true", () => {
      renderTable({ showFilter: true });
      expect(screen.getByText("Filters")).toBeInTheDocument();
    });

    it("does not show filter button when showFilter is false", () => {
      renderTable({ showFilter: false });
      expect(screen.queryByText("Filters")).not.toBeInTheDocument();
    });
  });

  describe("add transaction button", () => {
    it("shows add button when onAddTransaction is provided with showFilter", () => {
      renderTable({ showFilter: true, onAddTransaction: vi.fn() });
      expect(screen.getByText("Add transaction")).toBeInTheDocument();
    });
  });

  describe("clear category/tag", () => {
    it("offers Clear in the row's More menu when a row has a category", async () => {
      const tx = makeTx({ category: "Food", tag: "Groceries" });
      renderWithProviders(
        <TransactionsTable transactions={[tx]} showActions />,
      );
      // The occasional actions are not on the row itself.
      expect(
        screen.queryByRole("button", { name: "Clear category and tag" }),
      ).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect(
        screen.getByRole("menuitem", { name: "Clear category and tag" }),
      ).toBeEnabled();
      expect(screen.getByRole("menuitem", { name: "Split transaction" })).toBeInTheDocument();
    });

    it("disables Clear when a row has neither category nor tag", async () => {
      const tx = makeTx({ category: undefined, tag: undefined });
      renderWithProviders(
        <TransactionsTable transactions={[tx]} showActions />,
      );
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect(
        screen.getByRole("menuitem", { name: "Clear category and tag" }),
      ).toBeDisabled();
    });

    it("clears a whole transaction through its table's tag route on per-row click", async () => {
      const sent = vi.fn();
      server.use(
        http.put("/api/transactions/:id/tag", ({ params, request }) => {
          sent(params.id, Object.fromEntries(new URL(request.url).searchParams));
          return HttpResponse.json({ status: "ok" });
        }),
      );

      const tx = makeTx({
        unique_id: "42",
        source: "bank_transactions",
        category: "Food",
        tag: "Groceries",
      });
      renderWithProviders(
        <TransactionsTable transactions={[tx]} showActions />,
      );

      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      await userEvent.click(
        screen.getByRole("menuitem", { name: "Clear category and tag" }),
      );

      await waitFor(() => expect(sent).toHaveBeenCalledOnce());
      expect(sent).toHaveBeenCalledWith("42", {
        service: "bank_transactions",
        category: "",
        tag: "",
      });
    });
  });
});

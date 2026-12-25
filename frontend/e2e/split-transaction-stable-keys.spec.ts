import { test, expect, request as playwrightRequest } from "@playwright/test";
import { API_BASE, enableDemoMode, navigateTo, resetDemoData } from "./helpers";

/**
 * Regression coverage for SplitTransactionModal.tsx.
 *
 * Split rows are keyed by a stable, monotonic id (`makeSplitId()`), not the
 * array index. Before that fix, removing a middle row reused the removed
 * row's index as the React key, so the inputs below it kept their old DOM
 * nodes and showed the wrong amounts. This drives the exact repro: open the
 * modal, add rows, give each a distinct amount, remove a middle row, and
 * assert the surviving rows still carry their own values.
 */
test.describe("Split transaction modal stable keys", () => {
  // Restore pristine demo data before this file runs. The `mutating`
  // project is serial and each file is expected to own its DB state; the
  // demo database is process-global, so without this a predecessor's
  // writes leak in and this spec asserts against data it did not set up.
  test.beforeAll(async () => {
    await resetDemoData();
  });

  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll via a throwaway page — that page is a different browser
  // context from the one each test actually navigates in, so anything it
  // set there never reached the real test.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("removing a middle row keeps the remaining rows' amounts intact", async ({
    page,
  }) => {
    await navigateTo(page, "/transactions");

    // Wait for the table to populate.
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible({ timeout: 30_000 });

    // Split lives in the row's "More actions" menu.
    await page
      .locator("table tbody tr")
      .first()
      .getByRole("button", { name: "More actions" })
      .click();
    await page.getByRole("menuitem", { name: "Split transaction" }).click();

    // Modal heading confirms it opened.
    await expect(
      page.getByRole("heading", { name: /Split Transaction/i }),
    ).toBeVisible();

    // The modal seeds two rows. Each row's amount input is the only
    // number input inside that row block. Add two more rows so we have four.
    const addSplit = page.getByRole("button", { name: /Add Split/i });
    const amountInputs = page.locator('input[type="number"]');

    await expect(amountInputs).toHaveCount(2);
    await addSplit.click();
    await addSplit.click();
    await expect(amountInputs).toHaveCount(4);

    // Give each row a distinct, recognisable amount so we can detect a
    // value bleeding into the wrong row after removal. An added row starts
    // as an empty box, not a "0" the digits would land beside ("033"), so
    // those two are typed key by key into the box as it is.
    const values = ["11", "22", "33", "44"];
    for (let i = 0; i < values.length; i++) {
      if (i < 2) {
        await amountInputs.nth(i).fill(values[i]);
      } else {
        await expect(amountInputs.nth(i)).toHaveValue("");
        await amountInputs.nth(i).click();
        await amountInputs.nth(i).pressSequentially(values[i]);
      }
    }
    for (let i = 0; i < values.length; i++) {
      await expect(amountInputs.nth(i)).toHaveValue(values[i]);
    }

    // Remove the middle row (index 1, value "22"). Each row has its own
    // delete button (aria-label = t("common.delete")) inside the modal body.
    const deleteButtons = page
      .getByRole("dialog")
      .getByRole("button", { name: /Delete/i });
    await deleteButtons.nth(1).click();

    // Three rows remain. The bug would have shifted/duplicated values; with
    // stable keys the surviving rows keep their own amounts: 11, 33, 44.
    await expect(amountInputs).toHaveCount(3);
    await expect(amountInputs.nth(0)).toHaveValue("11");
    await expect(amountInputs.nth(1)).toHaveValue("33");
    await expect(amountInputs.nth(2)).toHaveValue("44");

    // "22" must no longer appear in any amount input.
    const remaining = await amountInputs.evaluateAll((els) =>
      (els as HTMLInputElement[]).map((el) => el.value),
    );
    expect(remaining).not.toContain("22");
    expect(remaining).toEqual(["11", "33", "44"]);

    // A category created in one part is saved while the others are filled in:
    // its answer must not put back the amounts as they were when it was asked.
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route("**/api/tagging/categories", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    const dialog = page.getByRole("dialog", { name: /split transaction/i });
    await dialog.getByRole("button", { name: /select category/i }).first().click();
    const listbox = page.getByRole("listbox");
    await listbox.getByRole("button", { name: "Create new" }).click();
    await listbox.getByPlaceholder("Enter name...").fill("Split Hobby");
    const stored = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/api/tagging/categories"),
    );
    await listbox.getByRole("button", { name: "Save" }).click();
    await amountInputs.nth(2).fill("55");
    answer();
    expect((await stored).ok()).toBeTruthy();
    await expect(dialog.getByRole("button", { name: "Category Split Hobby" })).toBeVisible();
    await expect(amountInputs.nth(2)).toHaveValue("55");
  });

  // Formerly flows/transaction-split.spec.ts: splits an expense into two
  // parts and verifies the dialog accepts the split when the totals balance.
  // The dialog works in plain positive amounts: an expense's parts are typed
  // without a minus sign and sent with the expense's own.
  test("splits an expense into two parts typed without a minus sign and saves", async ({
    page,
  }) => {
    const request = await playwrightRequest.newContext({
      extraHTTPHeaders: { "X-FAD-Demo": "1" },
    });
    const txns: { source: string; amount: number; category?: string | null; description?: string; desc?: string }[] =
      await (await request.get(`${API_BASE}/transactions/`)).json();
    await request.dispose();
    // A merchant every one of whose rows is an expense of 100 or more, so
    // whichever of its rows the search lists first is one.
    const describe = (t: (typeof txns)[number]) => t.description ?? t.desc ?? "";
    const tooSmall = new Set(txns.filter((t) => t.amount > -100).map(describe));
    const expense = txns.find(
      (t) =>
        t.source === "credit_card_transactions" &&
        !!t.category &&
        describe(t).length > 3 &&
        !tooSmall.has(describe(t)),
    );
    expect(expense, "an expense to split").toBeTruthy();
    const merchant = describe(expense!);

    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(/search descriptions/i).fill(merchant);
    const row = page
      .locator("table tbody tr")
      .filter({ has: page.getByText(merchant, { exact: true }) })
      .first();
    await expect(row).toBeVisible({ timeout: 30_000 });

    // Split lives in the row's "More actions" menu.
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Split transaction" }).click();

    const dialog = page.getByRole("dialog", { name: /split transaction/i });
    await expect(dialog).toBeVisible();

    // An expense is shown by its size: no minus sign in the summary or in
    // either starting part, and the two parts add up to it.
    const summary = dialog.getByTestId("split-summary");
    await expect(summary).toContainText(/Expense of \u2066?\d/);
    const amounts = dialog.locator('input[type="number"]');
    await expect(amounts).toHaveCount(2);
    const halves = (await amounts.evaluateAll((els) =>
      (els as HTMLInputElement[]).map((el) => Number(el.value)),
    )) as number[];
    expect(halves.every((value) => value > 0)).toBe(true);
    const total = Math.round((halves[0] + halves[1]) * 100) / 100;

    // A minus typed out of habit is dropped, and what is left to split is a
    // plain positive amount too.
    await amounts.nth(0).fill("-40");
    await expect(amounts.nth(0)).toHaveValue("40");
    const remaining = dialog.getByTestId("split-remaining");
    await expect(remaining).toContainText("left to split");
    await expect(remaining).not.toContainText("-");
    const rest = Math.round((total - 40) * 100) / 100;
    await amounts.nth(1).fill(String(Math.round((rest + 5) * 100) / 100));
    await expect(remaining).toContainText("Over by");
    await expect(remaining).not.toContainText("-");

    // An emptied box stays empty rather than springing back to "0", so what
    // is typed next is exactly what it holds.
    await amounts.nth(1).click();
    await amounts.nth(1).press("ControlOrMeta+A");
    await amounts.nth(1).press("Backspace");
    await expect(amounts.nth(1)).toHaveValue("");
    await amounts.nth(1).pressSequentially("25");
    await expect(amounts.nth(1)).toHaveValue("25");
    await expect(remaining).toContainText("left to split");

    // "Fill leftover" gives a part whatever the others leave, and has
    // nothing to offer once the split balances.
    const fillLeftover = dialog.getByTestId("split-fill-leftover");
    await fillLeftover.nth(1).click();
    await expect(amounts.nth(1)).toHaveValue(String(rest));
    await expect(fillLeftover.nth(0)).toBeDisabled();
    await expect(fillLeftover.nth(1)).toBeDisabled();

    // Two split rows are pre-populated at half each — fill in the second
    // category since the second row defaults to "Select Category".
    const secondCategoryButton = dialog.getByRole("button", {
      name: /select category/i,
    });
    await secondCategoryButton.click();

    // Pick "Food" from the popover. The custom SelectDropdown renders
    // option items as `<div>` with text — not real `<option>` elements,
    // so role-based selection doesn't work here.
    await page.getByText("Food", { exact: true }).first().click();

    // Pick the first available tag — Food's first tag in demo data is
    // "Groceries". The dropdown is rendered via a portal as a list of
    // clickable divs (not real `<option>`s).
    const secondTagButton = dialog.getByRole("button", { name: /select tag/i });
    if (await secondTagButton.isVisible().catch(() => false)) {
      await secondTagButton.click();
      await page.getByText("Groceries", { exact: true }).first().click();
    }

    // The split totals balance, so the dialog header marker reads
    // "Balanced" and the Save button enables.
    await expect(dialog.getByText(/^balanced$/i)).toBeVisible();
    const saveBtn = dialog.getByRole("button", {
      name: /^split transaction$/i,
    });
    await expect(saveBtn).toBeEnabled();

    // Submit and confirm the backend accepted the request. The route is
    // /api/transactions/{unique_id}/split, and {unique_id} must be the
    // integer DB primary key — not the source-institution `id` column.
    // A regression that passes the wrong field returns 422 here.
    const splitResponse = page.waitForResponse(
      (res) =>
        /\/api\/transactions\/\d+\/split$/.test(res.url()) &&
        res.request().method() === "POST",
    );
    await saveBtn.click();
    const response = await splitResponse;
    expect(response.status()).toBe(200);
    // The parts went out as spending: the expense's own sign, put back.
    const sent = response.request().postDataJSON() as { splits: { amount: number }[] };
    expect(sent.splits.map((part) => part.amount)).toEqual([-40, -rest]);

    // Dialog closes on success.
    await expect(dialog).toBeHidden();
  });

  // A split moves money onto another tag; both the table and the dashboard
  // have to keep the tag it came from in view.
  test("a split part keeps its parent's tag in view, in the table and on the dashboard", async ({
    page,
  }) => {
    const request = await playwrightRequest.newContext({
      extraHTTPHeaders: { "X-FAD-Demo": "1" },
    });
    type ApiTxn = {
      unique_id: number | string;
      source: string;
      amount: number;
      date: string;
      category?: string | null;
      tag?: string | null;
      description?: string;
      desc?: string;
      type?: string;
    };
    const txns: ApiTxn[] = await (await request.get(`${API_BASE}/transactions/`)).json();
    // A card purchase in the latest month with card rows, outside Food and
    // the non-expense categories, big enough for its slice to be hoverable.
    // Late in a month the bank's card bills are already dated the 1st of the
    // next, so the latest month on file overall can hold no purchases at all.
    const latest = txns
      .filter((t) => t.source === "credit_card_transactions")
      .map((t) => t.date.slice(0, 7))
      .sort()
      .at(-1)!;
    const parent = txns
      .filter(
        (t) =>
          t.source === "credit_card_transactions" &&
          t.type !== "split_child" &&
          t.date.startsWith(latest) &&
          t.amount <= -300 &&
          t.category &&
          !["Food", "Ignore", "Liabilities", "Investments", "Salary", "Other Income"].includes(t.category),
      )
      .sort((a, b) => a.amount - b.amount)[0];
    expect(parent, "a card purchase to split").toBeTruthy();
    const parentCategory = parent.category as string;
    const foodPart = Math.round(parent.amount * 0.8 * 100) / 100;
    const split = await request.post(`${API_BASE}/transactions/${parent.unique_id}/split`, {
      data: {
        source: parent.source,
        splits: [
          { amount: foodPart, category: "Food", tag: "Groceries" },
          {
            amount: Math.round((parent.amount - foodPart) * 100) / 100,
            category: parentCategory,
            tag: parent.tag ?? "",
          },
        ],
      },
    });
    expect(split.status()).toBe(200);
    await request.dispose();

    // --- Dashboard: the Food slice says where its money came from ---
    await navigateTo(page, "/");
    const card = page.locator('[data-card-id="income_expenses"]');
    await expect(card).toBeVisible({ timeout: 45_000 });
    await card.scrollIntoViewIfNeeded();
    await card.getByRole("button", { name: "Expenses Breakdown" }).click();
    const month = card.locator(`[data-testid="composition-row"][data-month="${latest}"]`);
    await expect(month).toBeVisible({ timeout: 45_000 });
    await month.getByRole("button", { name: /^Food:/ }).hover();
    const tooltip = page.getByTestId("composition-tooltip");
    await expect(tooltip.getByTestId("composition-tooltip-line")).toContainText([
      `split from ${parentCategory}`,
    ]);

    // "By original tag" draws the Food part back under its parent, hatched.
    const toggle = card.getByTestId("original-tag-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    // The earlier test in this file may have split another purchase of the
    // month into Food, so pick this purchase's hatched part by its parent.
    const hatched = month.locator(
      `[data-testid="composition-segment"][data-hatched="true"][aria-label^=${JSON.stringify(`${parentCategory}:`)}]`,
    );
    await expect(hatched).toHaveCount(1);
    await hatched.hover();
    await expect(tooltip.getByTestId("composition-tooltip-line")).toHaveText(["now tagged Food"]);

    // --- Transactions: the part carries a mark that opens its parent ---
    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(/search descriptions/i).fill(parent.description ?? parent.desc ?? "");
    const foodRow = page.locator("table tbody tr", { hasText: "Groceries" }).filter({
      has: page.getByTestId("split-part-badge"),
    });
    await foodRow.first().getByTestId("split-part-badge").click();
    const details = page.getByTestId("split-part-details");
    await expect(details).toBeVisible();
    await expect(details).toContainText(parentCategory);
    await expect(details.getByTestId("split-part-row")).toHaveCount(2);
  });

  // A part is not a stored transaction: every write its row offers has to name
  // the split, or the transaction behind it, or the backend refuses it.
  test("a part's row changes its split, clears its own tag and undoes the split", async ({
    page,
  }) => {
    const request = await playwrightRequest.newContext({
      extraHTTPHeaders: { "X-FAD-Demo": "1" },
    });
    type ApiTxn = {
      unique_id: number | string;
      source: string;
      amount: number;
      date: string;
      category?: string | null;
      tag?: string | null;
      type?: string;
      split_id?: number | null;
      parent_unique_id?: number | null;
    };
    const list = async (): Promise<ApiTxn[]> =>
      (await request.get(`${API_BASE}/transactions/`)).json();
    // The newest one, so its rows are on the first page.
    const whole = (await list())
      .filter(
        (t) =>
          t.source === "credit_card_transactions" &&
          t.type !== "split_child" &&
          t.amount <= -100 &&
          !!t.category &&
          !!t.tag,
      )
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    expect(whole, "a card purchase to split").toBeTruthy();
    const total = Math.abs(whole.amount);
    const partsOnFile = async () =>
      (await list())
        .filter((t) => t.source === whole.source && t.parent_unique_id === Number(whole.unique_id))
        .sort((a, b) => a.amount - b.amount);
    const rowOf = (part: ApiTxn) =>
      page.getByTestId(`transaction-row-${whole.source}_split_${part.split_id}`);
    const menuItem = async (part: ApiTxn, name: string) => {
      await rowOf(part).getByRole("button", { name: "More actions" }).click();
      return page.getByRole("menuitem", { name });
    };
    const answered = (method: string, path: RegExp) =>
      page.waitForResponse((r) => r.request().method() === method && path.test(r.url()));

    const half = Math.round((whole.amount / 2) * 100) / 100;
    const split = await request.post(`${API_BASE}/transactions/${whole.unique_id}/split`, {
      data: {
        source: whole.source,
        splits: [half, Math.round((whole.amount - half) * 100) / 100].map((amount) => ({
          amount,
          category: whole.category,
          tag: whole.tag,
        })),
      },
    });
    expect(split.status()).toBe(200);

    await navigateTo(page, "/transactions");
    const [first] = await partsOnFile();
    await expect(rowOf(first)).toBeVisible({ timeout: 30_000 });

    // --- Edit split opens on both parts, and replaces them ---
    await (await menuItem(first, "Edit split")).click();
    const dialog = page.getByRole("dialog", { name: "Edit Split" });
    const amounts = dialog.getByRole("spinbutton");
    await expect(amounts).toHaveCount(2);
    await amounts.nth(0).fill("10");
    await dialog.getByTestId("split-fill-leftover").nth(1).click();
    const resplit = answered("POST", new RegExp(`/transactions/${whole.unique_id}/split$`));
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    expect((await resplit).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();
    const [large, small] = await partsOnFile();
    expect(Math.abs(small.amount)).toBe(10);
    expect(Math.abs(large.amount)).toBeCloseTo(total - 10, 2);
    await expect(rowOf(large)).toBeVisible();

    // --- Clearing a part leaves the other one's tag alone ---
    const cleared = answered("PUT", new RegExp(`/transactions/splits/${large.split_id}$`));
    await (await menuItem(large, "Clear category and tag")).click();
    expect((await cleared).ok()).toBeTruthy();
    await expect(rowOf(large).locator('td span[title="-"]')).toBeVisible();
    await expect(
      rowOf(small).locator(`td span[title=${JSON.stringify(`${whole.category} / ${whole.tag}`)}]`),
    ).toBeVisible();

    // --- Undoing the split asks first, then brings the whole purchase back,
    // tagged as it was ---
    await (await menuItem(large, "Undo split")).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("The transaction becomes whole again");
    const undone = answered("DELETE", new RegExp(`/transactions/${whole.unique_id}/split\\?`));
    await confirm.getByRole("button", { name: "Undo split" }).click();
    expect((await undone).ok()).toBeTruthy();
    await expect(rowOf(large)).toHaveCount(0);
    await expect(rowOf(small)).toHaveCount(0);
    await expect(
      page
        .getByTestId(`transaction-row-${whole.source}_${whole.unique_id}`)
        .locator(`td span[title=${JSON.stringify(`${whole.category} / ${whole.tag}`)}]`),
    ).toBeVisible();
    expect(await partsOnFile()).toEqual([]);
    await request.dispose();
  });
});

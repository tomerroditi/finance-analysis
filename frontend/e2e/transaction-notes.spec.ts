import { test, expect, request, type Page } from "@playwright/test";
import { API_BASE, enableDemoMode, navigateTo, resetDemoData, scrollFeedUntil } from "./helpers";

/**
 * A transaction carries one short note of the user's own. It is written where
 * the transaction is listed, shows the moment it is saved — the write is held
 * here, so nothing the server says can be what put it on screen — and from
 * then on appears wherever that transaction does: the table, the phone's
 * feed, the budget pool that holds it, and every part of it once it is split.
 */

interface ListedTx {
  unique_id: number | string;
  source: string;
  description: string;
  amount: number;
  date: string;
  category: string | null;
  note: string | null;
  type: string | null;
  split_id: number | null;
}

const SEARCH = "Search descriptions and notes...";

async function demoApi() {
  return request.newContext({ extraHTTPHeaders: { "X-FAD-Demo": "1" } });
}

async function listTransactions(): Promise<ListedTx[]> {
  const ctx = await demoApi();
  try {
    const res = await ctx.get(`${API_BASE}/transactions/`);
    expect(res.ok()).toBeTruthy();
    return (await res.json()) as ListedTx[];
  } finally {
    await ctx.dispose();
  }
}

/** The stored note of one whole transaction. */
async function storedNote(tx: { source: string; unique_id: number | string }) {
  const ctx = await demoApi();
  try {
    const res = await ctx.get(`${API_BASE}/transactions/${tx.unique_id}`, {
      params: { source: tx.source },
    });
    expect(res.ok()).toBeTruthy();
    return ((await res.json()) as { note: string | null }).note;
  } finally {
    await ctx.dispose();
  }
}

/** A whole card purchase whose description no other row shares. */
async function pickUniquePurchase(skip: string[] = []): Promise<ListedTx> {
  const rows = await listTransactions();
  const seen = new Map<string, number>();
  for (const row of rows) seen.set(row.description, (seen.get(row.description) ?? 0) + 1);
  const pick = rows.find(
    (row) =>
      row.source === "credit_card_transactions" &&
      row.split_id == null &&
      row.type !== "split_parent" &&
      row.amount < -20 &&
      !!row.category &&
      seen.get(row.description) === 1 &&
      !skip.includes(row.description),
  );
  expect(pick, "the demo data has a card purchase with a unique description").toBeTruthy();
  return pick!;
}

/** An unsplit card or bank expense of the current month that a named monthly rule holds. */
async function pickRuleExpense(): Promise<{ tx: ListedTx; rule: string }> {
  const now = new Date();
  const ctx = await demoApi();
  try {
    const res = await ctx.get(
      `${API_BASE}/budget/analysis/${now.getFullYear()}/${now.getMonth() + 1}`,
    );
    expect(res.ok()).toBeTruthy();
    const { rules } = (await res.json()) as { rules: { rule: { name: string }; data: ListedTx[] }[] };
    for (const { rule, data } of rules) {
      if (rule.name === "Total Budget" || rule.name === "Other Expenses") continue;
      const tx = data.find(
        (row) => row.split_id == null && row.source !== "cash_transactions" && !row.note,
      );
      if (tx) return { tx, rule: rule.name };
    }
    throw new Error("demo data has no plain rule expense this month");
  } finally {
    await ctx.dispose();
  }
}

/** Hold every transaction write until the returned function is called. */
async function holdTransactionWrites(page: Page): Promise<() => Promise<void>> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/transactions/*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await held;
    await route.continue();
  });
  return async () => {
    const landed = page.waitForResponse(
      (res) => res.request().method() === "PUT" && /\/api\/transactions\/\d+$/.test(res.url()),
    );
    release();
    expect((await landed).ok()).toBeTruthy();
    await page.unroute("**/api/transactions/*");
  };
}

test.describe("Transaction notes", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  // A note adds a line to its row; leave none behind for the specs that
  // count rows on the same demo database.
  test.afterAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("the table: written from the row menu, shown at once, searched, kept, removed", async ({
    page,
  }) => {
    const tx = await pickUniquePurchase();
    const note = "Dana's birthday gift, split the bill with Yoav";

    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(SEARCH).fill(tx.description);
    const row = page.getByTestId(`transaction-row-${tx.source}_${tx.unique_id}`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("transaction-note-row")).toHaveCount(0);

    // --- Written from the labelled menu; the field refuses a 101st character.
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Add a note" }).click();
    const dialog = page.getByTestId("tx-note-dialog");
    const input = dialog.getByTestId("tx-note-input");
    await expect(input).toBeFocused();
    await input.fill("x".repeat(130));
    await expect(input).toHaveValue("x".repeat(100));
    await expect(dialog.getByTestId("tx-note-count")).toHaveText("100/100");

    // --- Saved: on the row in full while the write is still out.
    const release = await holdTransactionWrites(page);
    await input.fill(`  ${note}  `);
    await input.press("Enter");
    await expect(dialog).toHaveCount(0);
    const noteRow = page.getByTestId("transaction-note-row");
    await expect(noteRow).toHaveCount(1);
    await expect(noteRow.getByTestId("tx-note")).toHaveText(note);
    await release();
    expect(await storedNote(tx)).toBe(note);

    // The whole note fits on its line: nothing is cut off.
    const clipped = await noteRow
      .getByTestId("tx-note")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(clipped).toBe(false);

    // --- Search finds a transaction by its note.
    await page.getByPlaceholder(SEARCH).fill("birthday gift, split");
    await expect(page.locator('[data-testid^="transaction-row-"]')).toHaveCount(1);
    await expect(row).toBeVisible();

    // --- It is the server's, not just this tab's: a reload brings it back.
    await page.reload();
    await page.getByPlaceholder(SEARCH).fill(tx.description);
    await expect(page.getByTestId("transaction-note-row").getByTestId("tx-note")).toHaveText(note, {
      timeout: 30_000,
    });

    // --- The edit dialog carries it too, beside the fields that stay read-only.
    await row.getByRole("button", { name: "Edit transaction" }).click();
    const editor = page.getByRole("dialog");
    await expect(editor.getByTestId("tx-note-input")).toHaveValue(note);
    await editor.getByTestId("tx-note-input").fill("Dana's gift");
    await editor.getByRole("button", { name: "Save Changes" }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByTestId("transaction-note-row").getByTestId("tx-note")).toHaveText(
      "Dana's gift",
    );
    await expect.poll(() => storedNote(tx)).toBe("Dana's gift");

    // --- Clicking the note opens it; removing it takes its line away.
    await page.getByTestId("tx-note-button").click();
    await expect(dialog.getByTestId("tx-note-input")).toHaveValue("Dana's gift");
    await dialog.getByRole("button", { name: "Remove note" }).click();
    await expect(page.getByTestId("transaction-note-row")).toHaveCount(0);
    await expect.poll(() => storedNote(tx)).toBeNull();
  });

  test("a split transaction: every part shows the note, and editing it from one changes all", async ({
    page,
  }) => {
    const tx = await pickUniquePurchase();
    const half = Math.round((tx.amount / 2) * 100) / 100;
    const ctx = await demoApi();
    try {
      const noted = await ctx.put(`${API_BASE}/transactions/${tx.unique_id}`, {
        data: { source: tx.source, note: "Costco run" },
      });
      expect(noted.ok()).toBeTruthy();
      const split = await ctx.post(`${API_BASE}/transactions/${tx.unique_id}/split`, {
        data: {
          source: tx.source,
          splits: [
            { amount: half, category: "Food", tag: "Groceries" },
            { amount: Math.round((tx.amount - half) * 100) / 100, category: "Other", tag: "Misc" },
          ],
        },
      });
      expect(split.ok()).toBeTruthy();
    } finally {
      await ctx.dispose();
    }

    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(SEARCH).fill(tx.description);
    const notes = page.getByTestId("transaction-note-row").getByTestId("tx-note");
    await expect(notes).toHaveText(["Costco run", "Costco run"], { timeout: 30_000 });

    // A part cannot be written to; its note goes to the transaction it was cut from.
    await page.getByTestId("tx-note-button").first().click();
    const dialog = page.getByTestId("tx-note-dialog");
    await expect(dialog).toContainText("every part of it shows the same one");
    const release = await holdTransactionWrites(page);
    await dialog.getByTestId("tx-note-input").fill("Costco, shared with the neighbours");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(notes).toHaveText([
      "Costco, shared with the neighbours",
      "Costco, shared with the neighbours",
    ]);
    await release();
    expect(await storedNote(tx)).toBe("Costco, shared with the neighbours");
  });

  test("the feed: added in a budget pool, then found, read in full and cleared on the phone", async ({
    page,
  }) => {
    const { tx, rule } = await pickRuleExpense();
    const note = "Prescription, claim it back from the health fund";

    // --- In the budget: the open row offers the note beside its actions.
    await navigateTo(page, "/budget");
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    await expect(page.getByTestId("budget-status-band")).toBeVisible({ timeout: 30_000 });
    await page.getByText(rule, { exact: true }).first().click();
    const list = page.getByTestId("budget-tx-list").filter({ visible: true }).first();
    const entry = page.locator(`[data-tx-key="${tx.source}_${tx.unique_id}"]`).filter({ visible: true });
    expect(await scrollFeedUntil(list.locator("[data-scroll-root]"), entry)).toBe(true);
    const row = entry.getByTestId("recent-tx-row");
    await expect(row.getByTestId("tx-note")).toHaveCount(0);

    await row.getByRole("button", { name: "More actions" }).click();
    const actions = entry.getByTestId("recent-tx-actions");
    await actions.getByRole("button", { name: "Add a note" }).click();
    const open = entry.getByTestId("recent-tx-note");
    const input = open.getByRole("textbox", { name: "Transaction note" });
    await expect(input).toHaveAttribute("maxlength", "100");
    const release = await holdTransactionWrites(page);
    await input.fill(note);
    await input.press("Enter");
    await expect(open.getByTestId("inline-note")).toHaveText(note);
    await release();
    expect(await storedNote(tx)).toBe(note);

    // The note is the panel's first line, edge to edge with the actions
    // under it — not a box of its own, indented apart from them.
    const [noteBox, firstAction] = await Promise.all([
      open.boundingBox(),
      actions.getByRole("button", { name: "Tag", exact: true }).boundingBox(),
    ]);
    expect(Math.abs(noteBox!.x - firstAction!.x)).toBeLessThan(2);
    await expect(actions.getByRole("button", { name: "Add a note" })).toHaveCount(0);

    // Closed again, the row carries the note on one line.
    await row.getByRole("button", { name: "More actions" }).click();
    await expect(open).toHaveCount(0);
    await expect(row.getByTestId("tx-note")).toHaveText(note);

    // --- On the phone: the same note on the same transaction, found by search.
    await page.setViewportSize({ width: 390, height: 844 });
    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(SEARCH).fill("claim it back");
    const phoneRow = page.getByTestId("recent-tx-row");
    await expect(phoneRow).toHaveCount(1, { timeout: 30_000 });
    await expect(phoneRow.getByTestId("tx-note")).toHaveText(note);

    // Tapping the row shows the note in full, and tapping the note edits it.
    await phoneRow.click();
    const phoneNote = page.getByTestId("recent-tx-note");
    await expect(phoneNote.getByTestId("inline-note")).toHaveText(note);
    await phoneNote.getByTestId("inline-note").click();
    const phoneInput = phoneNote.getByRole("textbox", { name: "Transaction note" });
    await expect(phoneInput).toHaveValue(note);
    await phoneInput.fill("");
    await phoneInput.press("Enter");
    // With no note left the search for its words no longer finds the row...
    await expect(phoneRow).toHaveCount(0);
    // ...and found by its name, it has no note line and offers "Note" again.
    await page.getByPlaceholder(SEARCH).fill(tx.description);
    const cleared = page.locator(`[data-tx-key="${tx.source}_${tx.unique_id}"]`);
    await expect(cleared.getByTestId("tx-note")).toHaveCount(0);
    await expect(cleared.getByTestId("recent-tx-note")).toHaveCount(0);
    await expect(
      cleared.getByTestId("recent-tx-actions").getByRole("button", { name: "Add a note" }),
    ).toBeVisible();
    await expect.poll(() => storedNote(tx)).toBeNull();
  });
});

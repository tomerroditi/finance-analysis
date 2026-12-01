import { test, expect, request, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { API_BASE, enableDemoMode, navigateTo, resetDemoData, scrollFeedUntil } from "./helpers";

/**
 * Retagging a transaction from a monthly-budget rule's list moves it to its
 * new rule on click, before the server has answered — and a reload straight
 * after the write must still show it there.
 *
 * The reload is the regression: the query cache is restored from IndexedDB,
 * whose snapshot is written through a throttle and so can predate the write.
 * Restored entries kept their original fetch time, anything younger than
 * `staleTime` was trusted as fresh, and the pre-write budget stuck on screen
 * across reloads.
 */

interface LedgerTx {
  unique_id: number;
  source: string;
  category: string | null;
  amount: number;
  date: string;
  split_id?: number | null;
}

interface AnalysisRule {
  rule: { name: string };
  current_amount: number;
  data: LedgerTx[];
}

const TARGET_RULE = "Entertainment Budget";
const TARGET_CATEGORY = "Entertainment";

const rowKey = (tx: LedgerTx) => `${tx.source}_${tx.unique_id}`;

async function monthRules(ctx: APIRequestContext): Promise<AnalysisRule[]> {
  const now = new Date();
  const res = await ctx.get(
    `${API_BASE}/budget/analysis/${now.getFullYear()}/${now.getMonth() + 1}`,
  );
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { rules: AnalysisRule[] }).rules;
}

const isRetaggable = (row: LedgerTx) =>
  row.amount < 0 && row.source !== "cash_transactions" && row.split_id == null;

/**
 * Clear the tag of one of this month's tagged expenses, so "Other Expenses"
 * holds an untagged row to retag.
 *
 * The demo's dates are shifted to stay relative to today, so on the first
 * days of a month the current month holds only a handful of rows and none of
 * them is untagged. `preferSameDay` picks a row that shares its date with
 * another row of the month's pool.
 */
async function untagOneThisMonth(ctx: APIRequestContext, preferSameDay: boolean) {
  const rules = await monthRules(ctx);
  const tagged = rules
    .filter((r) => r.rule.name !== "Total Budget" && r.rule.name !== "Other Expenses")
    .flatMap((r) => r.data)
    .filter((row) => row.category && isRetaggable(row));
  const pool = rules.filter((r) => r.rule.name !== "Total Budget").flatMap((r) => r.data);
  const row = preferSameDay
    ? tagged.find((tx) => pool.filter((other) => other.date === tx.date).length > 1)
    : tagged[0];
  if (!row) throw new Error("demo data has no tagged expense this month to untag");
  const res = await ctx.post(`${API_BASE}/transactions/bulk-tag`, {
    data: { transaction_ids: [row.unique_id], source: row.source, category: "", tag: "" },
  });
  expect(res.ok()).toBeTruthy();
}

/**
 * An untagged expense the current month's "Other Expenses" list holds, with at
 * least one more beside it, so the pool still lists a row once this one has
 * been retagged out of it.
 */
async function pickUntaggedExpense(): Promise<LedgerTx> {
  const ctx = await request.newContext({ extraHTTPHeaders: { "X-FAD-Demo": "1" } });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const other = (await monthRules(ctx)).find((r) => r.rule.name === "Other Expenses");
      const untagged = (other?.data ?? []).filter((row) => !row.category && isRetaggable(row));
      if (untagged.length > 1) return untagged[0];
      await untagOneThisMonth(ctx, false);
    }
    throw new Error("demo data has no untagged expense this month");
  } finally {
    await ctx.dispose();
  }
}

/**
 * An untagged expense in "Other Expenses" that shares its date with another
 * row of the month's pool, with the keys of every pool row on that date.
 */
async function pickUntaggedWithSameDaySibling(): Promise<{ tx: LedgerTx; sameDay: string[] }> {
  const ctx = await request.newContext({ extraHTTPHeaders: { "X-FAD-Demo": "1" } });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const rules = await monthRules(ctx);
      const pool = rules
        .filter((r) => r.rule.name !== "Total Budget")
        .flatMap((r) => r.data)
        .filter((row) => row.split_id == null);
      const other = rules.find((r) => r.rule.name === "Other Expenses");
      for (const tx of other?.data ?? []) {
        if (tx.category || !isRetaggable(tx)) continue;
        const sameDay = pool.filter((row) => row.date === tx.date).map(rowKey);
        if (sameDay.length > 1) return { tx, sameDay };
      }
      await untagOneThisMonth(ctx, true);
    }
    throw new Error("demo data has no untagged expense sharing a day this month");
  } finally {
    await ctx.dispose();
  }
}

/** The figures cell of one monthly rule row, e.g. "0 ₪ / 800 ₪". */
const ruleFigures = (page: Page, name: string) =>
  page
    .locator("div.rounded-xl", { has: page.getByText(name, { exact: true }) })
    .getByTestId("ledger-figures")
    .filter({ visible: true })
    .first();

/**
 * Find the row in the expanded pool's list and stage a retag into the target
 * rule in its inline editor, up to the Done click. The pool lists through the
 * transaction feed, which mounts rows in batches as it scrolls.
 */
async function stageRetag(page: Page, tx: LedgerTx) {
  const list = page.getByTestId("budget-tx-list").filter({ visible: true }).first();
  const row = page.locator(`[data-tx-key="${rowKey(tx)}"]`).filter({ visible: true });
  expect(await scrollFeedUntil(list.locator("[data-scroll-root]"), row)).toBe(true);
  await row.getByRole("button", { name: "Edit category / tag" }).first().click();
  const editor = row.getByTestId("recent-tx-editor");
  await editor.getByRole("button").nth(0).click();
  await page.getByRole("listbox").getByRole("option", { name: TARGET_CATEGORY, exact: true }).click();
  await editor.getByRole("button").nth(1).click();
  await page.getByRole("listbox").getByRole("option").first().click();
}

const applyButton = (page: Page) =>
  page.getByTestId("recent-tx-editor").getByRole("button", { name: "Done" });

async function openMonthly(page: Page) {
  await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
  await expect(page.getByTestId("budget-status-band")).toBeVisible({ timeout: 30_000 });
}

test.describe("Monthly budget retag", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("a retagged row moves rules and survives an immediate reload", async ({ page }) => {
    const tx = await pickUntaggedExpense();

    await navigateTo(page, "/budget");
    await openMonthly(page);
    const before = (await ruleFigures(page, TARGET_RULE).textContent()) ?? "";

    await page.getByText("Other Expenses", { exact: true }).first().click();
    await stageRetag(page, tx);

    // Give the persister time to write the pre-write snapshot, as it would
    // for anyone who looked at the page for a moment before tagging.
    await page.waitForTimeout(1500);

    const written = page.waitForResponse(
      (r) => r.url().includes(`/transactions/${tx.unique_id}/tag`) && r.ok(),
    );
    await applyButton(page).click();
    await written;

    await page.reload();
    await openMonthly(page);
    await expect(ruleFigures(page, TARGET_RULE)).not.toHaveText(before, { timeout: 15_000 });

    await page.getByText("Other Expenses", { exact: true }).first().click();
    await expect(page.getByTestId("budget-tx-list").getByTestId("recent-tx-row").first()).toBeVisible();
    await expect(page.locator(`[data-tx-key="${rowKey(tx)}"]`)).toHaveCount(0);
  });

  test("the row moves on click, before the server has answered", async ({ page }) => {
    const tx = await pickUntaggedExpense();

    // Hold every month's analysis once the write is sent, so nothing the
    // server says can be what moves the row.
    let holding = false;
    const held: Route[] = [];
    await page.route("**/api/budget/analysis/**", (route) =>
      holding ? held.push(route) : route.continue(),
    );

    await navigateTo(page, "/budget");
    await openMonthly(page);
    const before = (await ruleFigures(page, TARGET_RULE).textContent()) ?? "";
    await page.getByText("Other Expenses", { exact: true }).first().click();
    await stageRetag(page, tx);

    // Everything requested from the click on: the write, the refetch its
    // plan starts first, and the sweep after it.
    const now = new Date();
    const requested: string[] = [];
    let recording = false;
    page.on("request", (req) => {
      if (recording) requested.push(new URL(req.url()).pathname);
    });
    const written = page.waitForResponse(
      (r) => r.url().includes(`/transactions/${tx.unique_id}/tag`) && r.ok(),
    );
    const monthRefetched = page.waitForRequest((req) =>
      req.url().includes(`/api/budget/analysis/${now.getFullYear()}/${now.getMonth() + 1}`),
    );
    holding = true;
    recording = true;
    await applyButton(page).click();

    await expect(ruleFigures(page, TARGET_RULE)).not.toHaveText(before);
    await expect(page.locator(`[data-tx-key="${rowKey(tx)}"]`)).toHaveCount(0);
    const patched = (await ruleFigures(page, TARGET_RULE).textContent()) ?? "";

    // The server's answer lands and agrees with what the click showed.
    await written;
    await monthRefetched;
    holding = false;
    await Promise.all(held.map((route) => route.continue()));
    await page.waitForLoadState("networkidle");
    await expect(ruleFigures(page, TARGET_RULE)).toHaveText(patched);

    // Only what the retag could change is fetched again: its own month, not
    // the neighbours already cached, and none of the reads a tag cannot move.
    const analyses = requested.filter((path) => path.includes("/budget/analysis/"));
    expect(analyses.length).toBeGreaterThan(0);
    expect(new Set(analyses)).toEqual(
      new Set([`/api/budget/analysis/${now.getFullYear()}/${now.getMonth() + 1}`]),
    );
    for (const unchanged of ["/budget/projects/status", "/budget/category-conflicts", "/onboarding/status"]) {
      expect(requested.filter((path) => path.endsWith(unchanged))).toEqual([]);
    }
  });

  test("a retagged row keeps its place in the month's list", async ({ page }) => {
    const { tx, sameDay } = await pickUntaggedWithSameDaySibling();

    let holding = false;
    const held: Route[] = [];
    await page.route("**/api/budget/analysis/**", (route) =>
      holding ? held.push(route) : route.continue(),
    );

    await navigateTo(page, "/budget");
    await openMonthly(page);
    await page.getByRole("button", { name: "View month transactions" }).click();
    await stageRetag(page, tx);

    const list = page.getByTestId("budget-tx-list").filter({ visible: true }).first();
    const dayOrder = () =>
      list
        .locator("[data-tx-key]")
        .evaluateAll(
          (els, keys) => els.map((el) => el.getAttribute("data-tx-key")).filter((key) => keys.includes(key!)),
          sameDay,
        );
    const before = await dayOrder();
    expect(before.length).toBeGreaterThan(1);

    const written = page.waitForResponse(
      (r) => r.url().includes(`/transactions/${tx.unique_id}/tag`) && r.ok(),
    );
    holding = true;
    await applyButton(page).click();
    await expect(page.getByTestId("recent-tx-editor")).toHaveCount(0);
    expect(await dayOrder()).toEqual(before);

    await written;
    holding = false;
    await Promise.all(held.map((route) => route.continue()));
    await page.waitForLoadState("networkidle");
    expect(await dayOrder()).toEqual(before);
  });
});

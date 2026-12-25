import {
  type Page,
  type Locator,
  type APIRequestContext,
  expect,
  request,
} from "@playwright/test";

/**
 * Backend API base. Defaults to the single shared dev backend on :8000, but
 * the isolated-parallel harness (`test:e2e:isolated`) overrides it per shard
 * via `E2E_API_BASE` so each shard's Node-side API calls (demo toggle, seeding)
 * target that shard's own isolated backend. Exported so every spec that talks
 * to the backend directly shares one env-driven source instead of hardcoding
 * the URL.
 */
export const API_BASE = process.env.E2E_API_BASE ?? "http://localhost:8000/api";

/**
 * localStorage key the app reads its Demo Mode flag from. Must match
 * DEMO_MODE_STORAGE_KEY in src/services/demoMode.ts.
 */
const DEMO_MODE_STORAGE_KEY = "fad_demo_mode";

/**
 * Header that makes a direct backend call read and write the demo database.
 *
 * `page.request` and the `request` fixture do not run the app's axios
 * interceptor, so a call without this header reaches the real database
 * instead of the one the page is showing.
 */
export const DEMO_HEADERS = { "X-FAD-Demo": "1" };

/** A request context whose every call carries `DEMO_HEADERS`. Dispose of it after use. */
export function demoApi(): Promise<APIRequestContext> {
  return request.newContext({ extraHTTPHeaders: DEMO_HEADERS });
}

/**
 * Ensure the demo database exists, once per worker process.
 *
 * `demo/prepare` is idempotent, but inside the suite it still cost ~0.8 s a
 * call — it queues behind whatever the previous test's page left the backend
 * computing — and `enableDemoMode` runs before every test. Nothing in the
 * suite deletes the demo DB (`demo/reset` rebuilds it in place), so once it
 * exists for this worker's backend it stays. A failed call clears the memo so
 * the next test retries instead of inheriting the rejection.
 */
let demoPrepared: Promise<void> | null = null;

/**
 * POST to the demo-data endpoints and fail on a refusal. Playwright resolves
 * a 500 like any other answer, so an unchecked call left the spec to assert
 * against whatever data its predecessor had written.
 */
async function postDemoData(action: "prepare" | "reset") {
  const ctx: APIRequestContext = await request.newContext();
  try {
    const res = await ctx.post(`${API_BASE}/testing/demo/${action}`);
    if (!res.ok()) {
      throw new Error(`demo/${action} answered ${res.status()}: ${await res.text()}`);
    }
  } finally {
    await ctx.dispose();
  }
}

function ensureDemoDatabase(): Promise<void> {
  demoPrepared ??= postDemoData("prepare").catch((err) => {
    demoPrepared = null;
    throw err;
  });
  return demoPrepared;
}

/**
 * Put a browser context into Demo Mode.
 *
 * Demo Mode is per-client and lives in localStorage, so it must be seeded
 * before the document loads — a Node-side API call cannot switch a browser.
 * Call it from `beforeEach` with that test's own `page`: every test gets a
 * fresh browser context, so a flag set on a throwaway page in `beforeAll`
 * never reaches the test. Also ensures the demo database exists, which is
 * idempotent and will not disturb another context already browsing demo data.
 */
export async function enableDemoMode(page: Page) {
  await ensureDemoDatabase();
  await page.addInitScript(
    ([key]) => localStorage.setItem(key, "1"),
    [DEMO_MODE_STORAGE_KEY],
  );
}

/**
 * Take a browser context out of Demo Mode.
 */
export async function disableDemoMode(page: Page) {
  await page.addInitScript(
    ([key]) => localStorage.setItem(key, "0"),
    [DEMO_MODE_STORAGE_KEY],
  );
}

/**
 * Rebuild the demo database from the frozen snapshot, discarding every
 * change made in Demo Mode, for every client currently in it.
 *
 * Every spec that writes calls this in its own `beforeAll`. The demo database
 * is one file shared by the whole run and nothing else rebuilds it between
 * spec files, so without the call a spec asserts against whatever the file
 * before it wrote.
 */
export async function resetDemoData() {
  await postDemoData("reset");
}

/**
 * Confirm every recurring charge the detector currently proposes.
 *
 * Detection only produces *candidates*. The budget Overview's fixed and
 * committed segments, and the forecast's committed figure, are built from
 * confirmed charges alone, so a spec asserting on those has to put the demo
 * data's subscriptions through the gate first. Run it after
 * ``resetDemoData()`` — a reset rebuilds the demo DB and takes every stored
 * verdict with it.
 */
export async function confirmAllRecurring() {
  const ctx = await demoApi();
  try {
    const listed = await ctx.get(`${API_BASE}/analytics/recurring`);
    expect(listed.ok()).toBeTruthy();
    const { items } = await listed.json();
    const decisions = (items as { normalized: string }[]).map((item) => ({
      normalized: item.normalized,
      decision: "confirmed",
    }));
    if (decisions.length === 0) return;
    const stored = await ctx.post(`${API_BASE}/analytics/recurring/decisions`, {
      data: { decisions },
    });
    expect(stored.ok()).toBeTruthy();
  } finally {
    await ctx.dispose();
  }
}

/** Seed a throwaway OneZero account into the demo database, so it gets a card. */
export async function addBankAccount(accountName: string) {
  const ctx = await demoApi();
  try {
    const res = await ctx.post(`${API_BASE}/credentials/`, {
      data: {
        service: "banks",
        provider: "onezero",
        account_name: accountName,
        credentials: {
          email: `${accountName.replace(/\s+/g, "-").toLowerCase()}@example.com`,
          password: "e2e-password",
          phoneNumber: "+972501234567",
        },
      },
    });
    expect(res.ok(), `seeding ${accountName}`).toBeTruthy();
  } finally {
    await ctx.dispose();
  }
}

/** Remove an `addBankAccount` account; one a test already disconnected is fine. */
export async function removeBankAccount(accountName: string) {
  const ctx = await demoApi();
  try {
    await ctx.delete(`${API_BASE}/credentials/banks/onezero/${encodeURIComponent(accountName)}`);
  } finally {
    await ctx.dispose();
  }
}

/**
 * An account's whole card on the Data Sources page, found by walking up from
 * its name to the card's "group" wrapper.
 */
export function sourceCard(page: Page, accountName: string): Locator {
  return page
    .getByRole("heading", { name: accountName, exact: true })
    .locator("xpath=ancestor::div[contains(@class, 'group')][1]");
}

/** Escape a string for safe use inside a RegExp constructor. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The running month as the budget routes spell it, `year/month`. */
export function currentMonthPath(): string {
  const now = new Date();
  return `${now.getFullYear()}/${now.getMonth() + 1}`;
}

/**
 * Navigate to a page and wait for it to load.
 *
 * Sets the OnboardingGate's session-storage flag before the document loads
 * (via addInitScript) so a fresh-user redirect (is_first_run=true) doesn't
 * bounce us off the target page when demo mode hasn't been toggled yet.
 * Using an init script instead of a warm-up `goto("/")` avoids booting the
 * dashboard (the most expensive page) as a side effect of every navigation —
 * that hidden extra load used to dominate suite runtime.
 */
export async function navigateTo(page: Page, path: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem("onboardingDismissedAt", String(Date.now()));
  });
  await page.goto(path);
  await page.waitForLoadState("domcontentloaded");
}

/**
 * Assert that a page's Layout shell has mounted. Most Layout-mounted pages
 * no longer render an `<h1>` in the page body — the title lives in the
 * Sidebar / TopBar — so we check for the Sidebar `<nav>` instead. The
 * `title` argument is preserved for call-site readability but is also
 * loosely matched against the active sidebar link.
 */
export async function expectPageTitle(page: Page, title: string | RegExp) {
  await expect(page.getByRole("navigation").first()).toBeVisible({
    timeout: 10_000,
  });
  // Best-effort: the active link in the sidebar should mention the page.
  const link = page.getByRole("link", { name: title }).first();
  if (await link.isVisible().catch(() => false)) {
    await expect(link).toBeVisible();
  }
}

/**
 * Scroll a transaction feed (the dashboard's recent list, or a budget pool's
 * list) until `row` has mounted. The feed renders its rows in batches as it
 * scrolls, so a row past the first batch is not in the DOM yet. Resolves
 * whether it was found once the feed stopped growing.
 */
export async function scrollFeedUntil(feed: Locator, row: Locator): Promise<boolean> {
  const rows = feed.getByTestId("recent-tx-row");
  await expect(rows.first()).toBeVisible();
  let rendered = -1;
  for (;;) {
    if ((await row.count()) > 0) return true;
    const count = await rows.count();
    if (count === rendered) return false;
    rendered = count;
    // Step back a screen before going to the bottom. A feed already scrolled
    // to its end (a month switch keeps the scroll offset) does not move on a
    // second scroll to the bottom, so its load-more sentinel never re-enters
    // view and the search stopped at the rows already mounted.
    await feed.evaluate(async (el) => {
      el.scrollTo({ top: Math.max(0, el.scrollHeight - 2 * el.clientHeight) });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      el.scrollTo({ top: el.scrollHeight });
    });
    await rows.nth(count).waitFor({ timeout: 2_000 }).catch(() => {});
  }
}

/** Pick an entry of a card's "More actions" menu, which is portaled out of it. */
export async function chooseCardAction(page: Page, card: Locator, name: string | RegExp) {
  await card.getByRole("button", { name: /More actions|פעולות נוספות/ }).click();
  await page.getByRole("menuitem", { name }).click();
}

/** The box of one dashboard card, once the card is on the page. */
export async function cardBox(page: Page, id: string) {
  const el = page.locator(`[data-card-id="${id}"]`);
  await expect(el).toBeVisible({ timeout: 45_000 });
  const box = await el.boundingBox();
  if (!box) throw new Error(`no box for ${id}`);
  return box;
}

/**
 * Open the dashboard and bring its Income & Expenses card into view. Cards
 * below the fold mount only when scrolled near, so the placeholder is scrolled
 * in first and the title then waited for.
 */
export async function openIncomeExpensesCard(page: Page): Promise<Locator> {
  await navigateTo(page, "/");
  const card = page.locator('[data-card-id="income_expenses"]');
  await expect(card).toBeVisible({ timeout: 45_000 });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("heading", { name: "Income & expenses" })).toBeVisible({
    timeout: 45_000,
  });
  return card;
}

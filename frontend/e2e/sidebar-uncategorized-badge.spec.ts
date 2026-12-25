import { test, expect } from "@playwright/test";
import { enableDemoMode, API_BASE, resetDemoData } from "./helpers";

/**
 * Sidebar.tsx no longer fetches the full transaction list to compute the
 * uncategorized badge — it calls the dedicated
 * GET /api/transactions/uncategorized-count endpoint instead. This spec
 * verifies the badge rendered on the /transactions nav link agrees with
 * that endpoint's count, covering both branches: a numeric badge when
 * count > 0, and no numeric badge when everything is categorized.
 */
test.describe("sidebar uncategorized badge", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("badge count matches the backend count endpoint", async ({
    page,
    request,
  }) => {
    // The `request` fixture is Playwright's own HTTP client — it does not
    // run the app's JS, so the axios interceptor that attaches `X-FAD-Demo`
    // from localStorage never runs for it. Declare the header explicitly so
    // this reads the same (demo) count the page itself is about to render.
    const res = await request.get(
      `${API_BASE}/transactions/uncategorized-count`,
      {
        headers: { "X-FAD-Demo": "1" },
      },
    );
    expect(res.ok()).toBeTruthy();
    const { count } = await res.json();

    // Listening before the page loads: it can ask, and be answered, while
    // `goto` is still waiting for the rest of the page.
    const counted = page.waitForResponse(
      (r) =>
        r.url().includes("/api/transactions/uncategorized-count") && r.ok(),
    );
    await page.goto("/");
    await counted;

    const transactionsLink = page
      .getByRole("link", { name: /transactions/i })
      .first();
    await expect(transactionsLink).toBeVisible();

    if (count > 0) {
      await expect(transactionsLink).toContainText(
        String(count > 99 ? "99+" : count),
      );
    } else {
      // No badge rendered when everything is categorized.
      await expect(transactionsLink).not.toContainText(/\d/);
    }
  });
});

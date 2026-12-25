import { test, expect } from "@playwright/test";
import { API_BASE, DEMO_HEADERS, enableDemoMode, resetDemoData } from "./helpers";

/**
 * Sidebar.tsx no longer fetches the full transaction list to compute the
 * uncategorized badge — it calls the dedicated
 * GET /api/transactions/uncategorized-count endpoint instead. This spec
 * verifies the badge rendered on the /transactions nav link agrees with
 * that endpoint's count.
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
    const res = await request.get(
      `${API_BASE}/transactions/uncategorized-count`,
      {
        headers: DEMO_HEADERS,
      },
    );
    expect(res.ok()).toBeTruthy();
    const { count } = await res.json();
    expect(count, "the demo data has untagged transactions").toBeGreaterThan(0);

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

    await expect(transactionsLink).toContainText(String(count > 99 ? "99+" : count));
  });
});

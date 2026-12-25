import { test, expect, type Page } from "@playwright/test";
import { enableDemoMode, navigateTo } from "./helpers";

/**
 * Hold every request matching `pattern` until the returned `release` is
 * called, so a test can look at the screen while the data is still loading.
 */
async function holdRequests(page: Page, pattern: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(pattern, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test.describe("Loading states", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("project budgets show a spinner, not 'no projects', while loading", async ({
    page,
  }) => {
    const release = await holdRequests(page, "**/api/budget/projects/status");
    await navigateTo(page, "/budget");

    await page.getByRole("button", { name: /Project Budgets/i }).first().click();
    await expect(page.getByTestId("loading-spinner")).toBeVisible();
    await expect(page.getByText(/No Projects Found/i)).toHaveCount(0);

    release();
    await expect(page.getByTestId("loading-spinner")).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(page.getByTestId("ledger-figures").first()).toBeVisible();
    await expect(page.getByText(/No Projects Found/i)).toHaveCount(0);
  });

  test("the net worth card shows a spinner, not 'no data', while loading", async ({
    page,
  }) => {
    const release = await holdRequests(page, "**/api/analytics/net-worth-over-time*");
    await navigateTo(page, "/");

    const card = page.locator('[data-card-id="net_worth"]');
    await expect(card).toBeVisible({ timeout: 45_000 });
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByTestId("loading-spinner")).toBeVisible();
    await expect(card.getByText(/No net worth data/i)).toHaveCount(0);

    release();
    await expect(card.locator(".recharts-wrapper").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(card.getByTestId("loading-spinner")).toHaveCount(0);
  });

  test("pages whose read failed say so instead of 'nothing here'", async ({ page }) => {
    const failing =
      /\/api\/(transactions\/(\?.*)?$|backups\/|credentials\/(accounts|providers)|fire\/plan\/projection)/;
    await page.route(failing, (route) =>
      route.fulfill({ status: 500, json: { detail: "Internal server error" } }),
    );
    const failure = page.getByTestId("load-error");
    const failed = () => expect(failure).toBeVisible({ timeout: 45_000 });

    // --- Transactions: no "connect your accounts", then the real list ---
    await navigateTo(page, "/transactions");
    await failed();
    await expect(page.getByText(/No transactions yet/i)).toHaveCount(0);

    // --- Early Retirement ---
    await navigateTo(page, "/early-retirement");
    await failed();
    await expect(page.getByTestId("fire-plan-save")).toBeEnabled();

    // --- Settings: the backups are unknown, not none ---
    await navigateTo(page, "/settings");
    await failed();
    await expect(page.getByText(/No backups/i)).toHaveCount(0);

    // --- Data Sources: the accounts, and the wizard's provider list ---
    await navigateTo(page, "/data-sources");
    await failed();
    await page.getByRole("button", { name: "Connect Account" }).click();
    await page.getByRole("button", { name: /^Bank Account/ }).click();
    const inWizard = page.locator(".modal-overlay").getByTestId("load-error");
    await expect(inWizard).toBeVisible({ timeout: 15_000 });

    await page.unroute(failing);
    await inWizard.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByRole("button", { name: /Leumi/ }).first()).toBeVisible();
  });

  test("the refunds view shows a spinner, not 'no refunds', while loading", async ({
    page,
  }) => {
    const release = await holdRequests(page, "**/api/pending-refunds/");
    await navigateTo(page, "/transactions");

    await page.getByRole("button", { name: /Refunds/ }).click();
    await expect(page.getByTestId("loading-spinner")).toBeVisible();
    await expect(page.getByText(/No refunds to track yet/i)).toHaveCount(0);

    release();
    await expect(page.getByTestId("refunds-summary")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("loading-spinner")).toHaveCount(0);
    await expect(page.getByText(/No refunds to track yet/i)).toHaveCount(0);
  });

  test("a card whose read failed says so, and 'Try Again' loads it", async ({ page }) => {
    const failing = "**/api/analytics/net-worth-over-time*";
    await page.route(failing, (route) =>
      route.fulfill({ status: 500, json: { detail: "Internal server error" } }),
    );
    await navigateTo(page, "/");

    const card = page.locator('[data-card-id="net_worth"]');
    await expect(card).toBeVisible({ timeout: 45_000 });
    await card.scrollIntoViewIfNeeded();
    // The read is asked for twice before it counts as failed.
    const failure = card.getByTestId("load-error");
    await expect(failure).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText(/No net worth data/i)).toHaveCount(0);
    await expect(card.getByTestId("loading-spinner")).toHaveCount(0);

    await page.unroute(failing);
    await failure.getByRole("button", { name: "Try again" }).click();
    await expect(card.locator(".recharts-wrapper").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(failure).toHaveCount(0);
  });
});

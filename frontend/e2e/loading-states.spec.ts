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
    // The Overview has spinners of its own until the tab has switched.
    await expect(page.getByTestId("overview-attention")).toHaveCount(0);
    await expect(page.getByTestId("loading-spinner")).toBeVisible();
    await expect(page.getByText(/No Projects Found/i)).toHaveCount(0);

    release();
    await expect(page.getByTestId("loading-spinner")).toHaveCount(0, {
      timeout: 15_000,
    });
    await expect(page.getByTestId("ledger-figures").first()).toBeVisible();
    await expect(page.getByText(/No Projects Found/i)).toHaveCount(0);
  });

  test("budget tabs whose reads failed say so, and 'Try again' loads them", async ({
    page,
  }) => {
    // Every tab here fails with the same notice. The pressed tab and its content
    // change together, so past this line a notice is the new tab's own — read
    // off the old one, the reads below came back before this tab had failed.
    const openTab = async (name: RegExp) => {
      const tab = page.getByRole("button", { name });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-pressed", "true");
    };
    const reads = /\/api\/budget\/(analysis|yearly|projects)\//;
    await page.route(reads, (route) =>
      route.fulfill({ status: 500, json: { detail: "Internal server error" } }),
    );
    await navigateTo(page, "/budget");

    // The Overview's own read answered; the month's rules did not, so it must
    // not say they are all within their limits.
    const attention = page.getByTestId("overview-attention");
    const failure = page.getByTestId("load-error");
    await expect(attention.getByTestId("load-error")).toBeVisible();
    await expect(attention.getByText(/within its limit/i)).toHaveCount(0);

    await openTab(/^Monthly Budget$/i);
    await expect(attention).toHaveCount(0);
    await expect(failure).toBeVisible();
    await expect(page.getByText(/No budgets configured/i)).toHaveCount(0);

    await openTab(/^Yearly/i);
    await expect(failure).toBeVisible();
    await expect(page.getByText(/No yearly rules yet/i)).toHaveCount(0);

    await openTab(/^Project Budgets$/i);
    await expect(failure).toBeVisible();
    await expect(page.getByText(/No Projects Found/i)).toHaveCount(0);

    await page.unroute(reads);
    await failure.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("ledger-figures").first()).toBeVisible();
    await expect(failure).toHaveCount(0);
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
    await navigateTo(page, "/settings?tab=data");
    await failed();
    await expect(page.getByText(/No backups/i)).toHaveCount(0);

    // --- Data Sources: the accounts, and the wizard's provider list ---
    await navigateTo(page, "/data-sources");
    await failed();
    await page.getByRole("button", { name: "Connect account" }).click();
    await page.getByRole("button", { name: /^Bank account/ }).click();
    const inWizard = page.locator(".modal-overlay").getByTestId("load-error");
    await expect(inWizard).toBeVisible({ timeout: 15_000 });

    await page.unroute(failing);
    await inWizard.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: /Leumi/ }).first()).toBeVisible();
  });

  test("the refunds view shows a spinner, not 'no refunds', while loading", async ({
    page,
  }) => {
    const release = await holdRequests(page, "**/api/pending-refunds/");
    await navigateTo(page, "/refunds");

    await expect(page.getByTestId("loading-spinner")).toBeVisible();
    await expect(page.getByText(/No refunds to track yet/i)).toHaveCount(0);

    release();
    await expect(page.getByTestId("refunds-summary")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("loading-spinner")).toHaveCount(0);
    await expect(page.getByText(/No refunds to track yet/i)).toHaveCount(0);
  });

  test("a card whose read failed says so, and 'Try again' loads it", async ({ page }) => {
    const failing = "**/api/analytics/net-worth-over-time*";
    const alsoFailing =
      /\/api\/(cash-balances|liabilities\/debt-over-time|analytics\/(recurring|expenses-by-category-over-time))/;
    for (const reads of [failing, alsoFailing]) {
      await page.route(reads, (route) =>
        route.fulfill({ status: 500, json: { detail: "Internal server error" } }),
      );
    }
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

    // --- Debt payments: the payments are drawn, the missing debt line named ---
    await card.getByRole("button", { name: /^Debt payments$/ }).click();
    await expect(failure).toBeVisible({ timeout: 15_000 });
    await expect(card.locator(".recharts-bar-rectangle").first()).toBeVisible();
    await expect(card.locator(".recharts-line-curve")).toHaveCount(0);

    // --- The cash tile and the expense figures are unknown, not zero ---
    const cash = page.getByTestId("health-kpis").getByTestId("kpi-card").nth(3);
    await expect(cash).toContainText("--");
    const spending = page.locator('[data-card-id="income_expenses"]');
    await spending.scrollIntoViewIfNeeded();
    await expect(spending.getByTestId("load-error")).toBeVisible({ timeout: 15_000 });
    await expect(spending.getByTestId("kpi-expense").getByTestId("kpi-primary")).toHaveText("—");

    // --- Recurring charges are not said to be none ---
    const recurring = page.locator('[data-card-id="recurring"]');
    await recurring.scrollIntoViewIfNeeded();
    await expect(recurring.getByTestId("load-error")).toBeVisible({ timeout: 15_000 });
    await expect(recurring.getByText(/No recurring charges/i)).toHaveCount(0);
    await page.unroute(alsoFailing);
    await recurring.getByRole("button", { name: "Try again" }).click();
    await expect(recurring.getByTestId("recurring-pending-item").first()).toBeVisible({
      timeout: 15_000,
    });
  });
});

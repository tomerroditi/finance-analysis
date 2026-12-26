import { test, expect } from "@playwright/test";
import { enableDemoMode } from "./helpers";

/**
 * On a phone the app is four sections — Today, Spending, Wealth, Setup — one
 * bottom tab each. The top bar lists the current section's pages and holds
 * the utilities (Search, Budget Alerts); Settings is a page of Setup. There
 * is no menu drawer.
 */
test.describe("mobile navigation", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("bottom tabs switch sections, the top bar lists the section's pages", async ({ page }) => {
    // One account overdue for a sync, the rest current.
    await page.route("**/api/scraping/last-scrapes", async (route) => {
      const response = await route.fetch();
      const scrapes: object[] = await response.json();
      const now = new Date().toISOString();
      await route.fulfill({
        response,
        json: scrapes.map((s, i) => ({ ...s, last_scrape_date: i === 0 ? null : now })),
      });
    });
    await page.goto("/");

    const topBar = page.getByTestId("mobile-top-bar");
    const tabBar = page.getByTestId("mobile-tab-bar");
    await expect(topBar).toBeVisible();
    await expect(topBar.getByRole("button", { name: "Search" })).toBeVisible();
    await expect(topBar.getByRole("button", { name: /Budget Alerts/i })).toBeVisible();
    // The dashboard is a one-page section: no page tabs in the top bar.
    await expect(page.getByTestId("mobile-section-tabs")).toHaveCount(0);
    await expect(tabBar.getByRole("link", { name: /Today/ })).toHaveAttribute("aria-current", "page");

    // A tab's count sits off the icon's corner, not on top of it.
    await expect(tabBar.getByTestId("tab-badge").first()).toBeVisible({ timeout: 45_000 });
    const coverage = await tabBar.getByTestId("tab-badge").evaluateAll((badges) =>
      badges.map((badge) => {
        const icon = badge.parentElement!.querySelector("svg")!.getBoundingClientRect();
        const b = badge.getBoundingClientRect();
        const w = Math.max(0, Math.min(icon.right, b.right) - Math.max(icon.left, b.left));
        const h = Math.max(0, Math.min(icon.bottom, b.bottom) - Math.max(icon.top, b.top));
        return (w * h) / (icon.width * icon.height);
      }),
    );
    for (const share of coverage) expect(share).toBeLessThan(0.15);

    await tabBar.getByRole("link", { name: /Spending/ }).click();
    await expect(page).toHaveURL(/\/budget$/);
    const sectionTabs = page.getByTestId("mobile-section-tabs");
    await expect(sectionTabs.getByRole("link")).toHaveText([
      "Budget",
      "Refunds",
      /^Transactions\d*\+?$/,
      "Categories",
    ]);
    await sectionTabs.getByRole("link", { name: /^Transactions/ }).click();
    await expect(page).toHaveURL(/\/transactions$/);

    // On a phone the transactions are a two-line list, not a table that has
    // to be scrolled sideways to reach the amount; search narrows it.
    await expect(page.getByTestId("recent-tx-date").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("table")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Search descriptions and notes..." }).fill("zzz-no-such-merchant");
    await expect(page.getByTestId("recent-tx-date")).toHaveCount(0);
    await page.getByRole("textbox", { name: "Search descriptions and notes..." }).fill("");
    await expect(page.getByTestId("recent-tx-date").first()).toBeVisible();

    // The table's filters work here too. Amounts are matched by size,
    // whatever their sign, and a toggle picks expenses or income.
    const filtersToggle = page.getByTestId("phone-filters-toggle");
    await filtersToggle.click();
    await page.getByPlaceholder("Min").fill("200");
    await page.getByPlaceholder("Max").fill("400");
    await expect(filtersToggle).toContainText("2");
    const shown = page.getByTestId("phone-filter-count");
    await expect(shown).toHaveText(/Showing \d+ of \d+/);
    const counts = async () => (await shown.textContent())!.match(/\d+/g)!.map(Number);
    const [inRange, total] = await counts();
    expect(inRange).toBeGreaterThan(0);
    expect(inRange).toBeLessThan(total);
    const listedAmounts = () =>
      page
        .locator('[data-testid="recent-tx-date"] ~ div span[dir="ltr"]')
        .evaluateAll((els) =>
          els.slice(0, 8).map((el) => Number(el.textContent!.replace(/[^\d.-]/g, ""))),
        );

    const direction = page.getByTestId("filter-direction");
    await direction.getByRole("button", { name: "Expenses" }).click();
    await expect(filtersToggle).toContainText("3");
    const [expensesInRange] = await counts();
    const expenses = await listedAmounts();
    expect(expenses.length).toBeGreaterThan(0);
    for (const amount of expenses) {
      expect(amount).toBeLessThanOrEqual(-200);
      expect(amount).toBeGreaterThanOrEqual(-401);
    }

    // Income of the same size is the rest of the range, and never negative.
    await direction.getByRole("button", { name: "Income" }).click();
    const [incomeInRange] = await counts();
    expect(expensesInRange + incomeInRange).toBe(inRange);
    for (const amount of await listedAmounts()) expect(amount).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Clear all filters" }).click();
    await expect(shown).toHaveCount(0);
    await filtersToggle.click();

    await sectionTabs.getByRole("link", { name: "Budget" }).click();
    await expect(page).toHaveURL(/\/budget$/);
    await expect(tabBar.getByRole("link", { name: /Spending/ })).toHaveAttribute("aria-current", "page");

    await tabBar.getByRole("link", { name: /Wealth/ }).click();
    await expect(page).toHaveURL(/\/wealth$/);
    await expect(sectionTabs.getByRole("link")).toHaveText([
      "Overview",
      "Investments",
      "Pension savings",
      "Liabilities",
      "Early retirement",
    ]);

    // The Wealth overview puts what is owned and owed side by side, each
    // figure a way into its page.
    const summary = page.getByTestId("wealth-summary");
    await expect(summary.getByTestId("wealth-net-worth")).toContainText("₪", { timeout: 45_000 });
    await expect(summary.getByTestId("wealth-pension")).toContainText(/\d+ polic/);

    // Two by two on a phone, with every figure readable in full.
    const tiles = await Promise.all(
      ["net-worth", "investments", "pension", "debt"].map((name) =>
        summary.getByTestId(`wealth-${name}`).boundingBox(),
      ),
    );
    const [topStart, topEnd, bottomStart, bottomEnd] = tiles.map((box) => box!);
    expect(topEnd.y).toBeCloseTo(topStart.y, 0);
    expect(topEnd.x).toBeGreaterThan(topStart.x);
    expect(bottomStart.y).toBeGreaterThan(topStart.y);
    expect(bottomEnd.y).toBeCloseTo(bottomStart.y, 0);
    const clipped = await summary
      .locator(".tabular-nums")
      .evaluateAll((figures) => figures.filter((el) => el.scrollWidth > el.clientWidth).length);
    expect(clipped).toBe(0);

    // The net-worth history draws on a phone. Recharts sizes to 100% of its
    // box, so the card needs a definite height below `md`: with only a
    // min-height the box grew but the chart inside it measured zero.
    const netWorthChart = page.getByTestId("net-worth-chart");
    await expect(netWorthChart.locator(".recharts-line")).toHaveCount(3);
    await expect(netWorthChart.locator(".recharts-line-curve").first()).toHaveAttribute("d", /\d/);

    await summary.getByTestId("wealth-debt").click();
    await expect(page).toHaveURL(/\/liabilities$/);

    await tabBar.getByRole("link", { name: /Setup/ }).click();
    await expect(page).toHaveURL(/\/data-sources$/);
    // The Setup tab's count is on the page it is about, from any page of the
    // section, and that page says what to do and which account it is.
    await expect(sectionTabs.getByRole("link")).toHaveText(["Data sources1", "Settings"]);
    await expect(page.getByTestId("stale-sources-notice")).toContainText("1 account needs a sync");
    await expect(page.getByTestId("needs-sync-badge")).toHaveCount(1);
    await sectionTabs.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      sectionTabs.getByRole("link", { name: "Data sources" }).getByTestId("page-tab-badge"),
    ).toHaveText("1");

    // The tab bar never covers the end of a page: the content clears it.
    const overlap = await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
      const bar = document.querySelector('[data-testid="mobile-tab-bar"]')!.getBoundingClientRect();
      const main = document.querySelector("main")!;
      const content = main.firstElementChild!.getBoundingClientRect();
      return content.bottom - bar.top;
    });
    expect(overlap).toBeLessThanOrEqual(2);

    // The removed Data flow page's old links land on Data sources, not a blank page.
    await page.goto("/data-flow");
    await expect(page).toHaveURL(/\/data-sources$/);
    await expect(page.getByTestId("stale-sources-notice")).toBeVisible();
  });
});

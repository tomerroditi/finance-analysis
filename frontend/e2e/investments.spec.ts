import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, expectPageTitle } from "./helpers";

/**
 * Investments page smoke + soft-gradient chart styling.
 *
 * All assertions are read-only checks against one rendered page, so they run
 * as a single test on a single navigation (the page load is the expensive
 * step — it used to be paid once per assertion group across three spec files:
 * investments, chart-styling, and the English half of info-tooltip).
 *
 * Chart-styling coverage (formerly chart-styling.spec.ts) locks in the
 * signature ingredients of the "soft gradient" look so a future refactor of
 * the shared theme/helpers can't silently revert them:
 *   1. charts still render after the restyle (regression guard),
 *   2. trend/area charts emit an SVG <linearGradient> (AreaGradientDef),
 *   3. allocation donuts show a center total (DonutChart centerLabel).
 */
test.describe("Investments", () => {
  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll. enableDemoMode's demo/prepare call is idempotent, so this
  // is still cheap and order-independent when sharded alongside mutating
  // specs.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("page renders cards, portfolio, closed toggle, donut total, tooltip label, and gradient chart", async ({
    page,
  }) => {
    await navigateTo(page, "/investments");
    await expectPageTitle(page, /Investments/);

    // Investment cards render with names.
    const cards = page.locator("[class*='rounded-2xl']");
    await expect(cards.first()).toBeVisible({ timeout: 10_000 });

    // Portfolio section is visible, and the page hydrates its Recharts
    // figures (chart-render smoke, formerly charts-render.spec.ts).
    await expect(page.getByText(/Portfolio/i).first()).toBeVisible();
    await expect(page.locator(".recharts-wrapper").first()).toBeVisible({
      timeout: 30_000,
    });

    // The allocation donut renders the formatted total (e.g. "… ₪") as an
    // HTML overlay inside the DonutChart wrapper.
    await expect(
      page.getByTestId("donut-chart").getByText(/₪/).first(),
    ).toBeVisible({ timeout: 15_000 });

    // Demo investments carry `notes`, so the shared InfoTooltip renders. Its
    // accessible name must be the i18n value (`common.moreInfo` = "More
    // info"), never empty / a key leak. (The Hebrew half of this check lives
    // in info-tooltip-aria-label.spec.ts.)
    const infoButton = page.getByRole("button", { name: "More info" }).first();
    await expect(infoButton).toBeVisible({ timeout: 30_000 });
    await expect(infoButton).toHaveAttribute("aria-label", "More info");

    // Demo data always includes closed investments, so the section renders
    // unconditionally — assert it instead of skipping (the old conditional
    // body passed vacuously when the button was missing).
    await expect(page.getByText(/Closed Investments/i).first()).toBeVisible();

    // The balance-over-time chart's closed toggle defaults ON ("Hide
    // Closed") and flips its label per state.
    const hideToggle = page.getByRole("button", { name: "Hide closed" });
    await expect(hideToggle).toBeVisible();
    await hideToggle.click();

    const includeToggle = page.getByRole("button", { name: "Include closed" });
    await expect(includeToggle).toBeVisible();
    await includeToggle.click();
    await expect(hideToggle).toBeVisible();

    // --- A card names its actions: two buttons, the rest in a menu ---
    const firstCard = page.locator("div.group").first();
    await expect(firstCard.getByText("Update balance")).toBeVisible();
    await firstCard.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Edit", "Close investment", "Delete"]);
    await page.keyboard.press("Escape");

    // --- On a phone the card's three figures share a line ---
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    const tops = await Promise.all(
      ["Deposits", "Withdrawals", "CAGR"].map(
        async (label) => (await firstCard.getByText(label, { exact: true }).boundingBox())!.y,
      ),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
    await page.setViewportSize(desktop);

    // The gradient area fill lives in the single-series balance chart inside
    // the Investment Analysis modal (multi-line charts keep clean lines).
    await page
      .getByRole("button", { name: /analysis/i })
      .first()
      .click();
    const modalPlot = page.locator(".recharts-wrapper").last();
    await expect(modalPlot).toBeVisible({ timeout: 15_000 });

    // AreaGradientDef renders as an SVG <linearGradient> in the chart's <defs>
    // (a non-rendered node, so assert presence by count, not visibility).
    await expect(modalPlot.locator("defs linearGradient")).not.toHaveCount(0, {
      timeout: 15_000,
    });

    // Keren Hishtalmut investments are labelled with their own type, not
    // the "Other" fallback. Demo data ships three synced KH policies, each
    // rendering its type badge in the card header.
    const khBadge = page.getByText("Keren Hishtalmut", { exact: true }).first();
    await expect(khBadge).toBeVisible({ timeout: 15_000 });

    // The KH card's metadata row carries its policy fees and liquidity
    // date. Confirmed against the running demo data (all three synced KH
    // policies carry a liquidity_date, a 0% deposit fee, and a non-zero
    // management fee) before asserting, per the brief's instruction not to
    // assert on unverified fixture values.
    await expect(page.getByText(/Management fee/i).first()).toBeVisible();
    await expect(page.getByText(/Deposit fee/i).first()).toBeVisible();
    await expect(page.getByText(/^Liquid \d{4}-\d{2}-\d{2}$/).first()).toBeVisible();

    // The analysis is a dialog like any other: named, and closed by Escape.
    const analysisDialog = page.getByRole("dialog", { name: "Investment analysis" });
    await expect(analysisDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(analysisDialog).toHaveCount(0);

    // --- KH analysis: pre-window capital and scraped deposits ---
    // A synced policy's first snapshot holds more than its scraped deposits
    // explain; that money is shown as an opening balance (not profit), and
    // the scraped deposits reach the snapshot table instead of reading "—".
    await page
      .locator("div.group")
      .filter({ hasText: "Keren Hishtalmut - Tech Company" })
      .getByRole("button", { name: "View analysis" })
      .click();
    const khModal = page.locator(".modal-overlay");
    await expect(khModal.getByTestId("investment-opening-balance")).toContainText(/₪/, {
      timeout: 15_000,
    });
    await expect(khModal.locator("tbody .text-emerald-400").first()).toBeVisible();
    // Deposit months before the first balance reading have no balance or
    // profit to show; they say so instead of a bare dash.
    await expect(khModal.getByTestId("snapshot-not-available").first()).toHaveText(
      "Not available",
    );

    // --- Closed investment: the closing zero is derived and read-only ---
    // A closed fund's zero is computed from its transactions, not stored, so
    // its row carries a lock instead of the edit / delete actions.
    await khModal.getByRole("button", { name: "Close", exact: true }).click();
    await page
      .locator("div.group")
      .filter({ hasText: "Corporate Bond" })
      .getByRole("button", { name: "View analysis" })
      .click();
    const closedModal = page.locator(".modal-overlay");
    const closingRow = closedModal
      .locator("tbody tr")
      .filter({ has: page.getByTestId("snapshot-closing-zero") });
    await expect(closingRow).toHaveCount(1, { timeout: 15_000 });
    await expect(closingRow.getByRole("button")).toHaveCount(0);
  });

  test("a refused create says why, and the form forgets it once closed", async ({ page }) => {
    const refusal = "An investment tagged 'Gold Bars' already exists";
    // A tag no investment uses, so the form can be opened; both answers are
    // stubbed, so nothing reaches the shared demo database.
    await page.route("**/api/tagging/categories", async (route) => {
      const response = await route.fetch();
      const categories = await response.json();
      categories.Investments = [...(categories.Investments ?? []), "Gold Bars"];
      await route.fulfill({ response, json: categories });
    });
    await page.route("**/api/investments/", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 409, json: { detail: refusal } })
        : route.fallback(),
    );
    await navigateTo(page, "/investments");

    await page.getByRole("button", { name: "New investment" }).click();
    const form = page.getByRole("dialog", { name: "New investment" });
    await form.getByPlaceholder("e.g. S&P 500 Index Fund").fill("Gold bars");
    await form.getByRole("button", { name: "Select category" }).click();
    await page.getByRole("option", { name: "Investments", exact: true }).click();
    await form.getByRole("button", { name: "Select tag" }).click();
    await page.getByRole("option", { name: "Gold Bars", exact: true }).click();
    await form.getByRole("button", { name: "Create investment" }).click();
    await expect(form.getByText(refusal)).toBeVisible();

    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
    await page.getByRole("button", { name: "New investment" }).click();
    await expect(form.getByPlaceholder("e.g. S&P 500 Index Fund")).toBeVisible();
    await expect(form.getByText(refusal)).toHaveCount(0);
  });
});

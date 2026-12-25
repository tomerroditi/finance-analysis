import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, expectPageTitle } from "./helpers";

/**
 * The page at rest is a headline and names with one number each; every other
 * figure is behind a fund or a topic. One navigation covers both states.
 */
test.describe("Insurances", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("opens on the headline and reveals the rest on tap", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await navigateTo(page, "/insurances");
    await expectPageTitle(page, /Pension savings/);

    // --- the headline: six funds totalling 798,000, forecast 31,556 a month ---
    const balance = page.getByTestId("pension-kpi-balance");
    await expect(balance).toContainText("798,000", { timeout: 15_000 });
    await expect(balance).toContainText("6 funds");
    await expect(page.getByTestId("clearing-house-monthly-pension")).toContainText("31,556");
    await expect(page.getByTestId("clearing-house-subscription-notice")).toContainText(
      "1 monthly report left",
    );

    // --- at rest nothing below the names is on screen ---
    const funds = page.getByTestId("insurance-account-card");
    await expect(funds).toHaveCount(6);
    await expect(page.getByTestId("insurance-mgmt-fee")).toHaveCount(0);
    await expect(page.getByTestId("clearing-house-disability")).toHaveCount(0);
    for (const fund of await funds.all()) {
      expect((await fund.boundingBox())!.height).toBeLessThan(130);
    }

    // --- a fund opens to its key figures, costs classified and not summed ---
    // PN-DEMO-001's statement: risk 1,440 + 690 = 2,130; fee 820. A blind
    // Σ|amount| over the eight rows would read 666,140.
    const first = funds.first();
    await first.getByTestId("insurance-fund-toggle").click();
    await expect(first.getByTestId("insurance-risk-cost")).toContainText("2,130");
    await expect(first.getByTestId("insurance-mgmt-fee")).toContainText("820");
    await expect(first.getByTestId("insurance-unclassified")).toHaveCount(0);

    // --- its lists share one slot, so opening one closes the other ---
    await first.getByTestId("insurance-covers-toggle").click();
    const covers = first.getByTestId("insurance-cover-row");
    await expect(covers.first()).toContainText("75% of salary");
    expect(await covers.count()).toBeGreaterThan(1);
    await first.getByTestId("insurance-deposits-toggle").click();
    await expect(first.getByTestId("insurance-deposit-row").first()).toBeVisible();
    await expect(covers).toHaveCount(0);

    // --- a policy's paperwork: forecast, agent and its loan ---
    // Only the Tech employee's Keren Hishtalmut carries a loan in the demo.
    const loanCard = funds.filter({ has: page.getByTestId("insurance-loan-badge") });
    await expect(loanCard).toHaveCount(1);
    await loanCard.getByTestId("insurance-fund-toggle").click();
    await loanCard.getByTestId("insurance-details-toggle").click();
    const details = loanCard.getByTestId("policy-details-section");
    await expect(details).toContainText("Balance, deposits continue");
    await expect(details).toContainText("Cohen Family Insurance Agency");
    await expect(details.getByTestId("policy-loan-row")).toContainText("40,000");

    // --- on a phone the topics wait behind their own tab ---
    await expect(page.getByTestId("pension-kpi-costs")).toBeHidden();
    await page.getByTestId("pension-tab-topics").click();
    await expect(funds.first()).toBeHidden();

    // --- the topics answer in their closed row, and explain when opened ---
    // Demo: risk 2,700 + fees 1,240 = 3,940; disability pays 29,250 a month.
    await expect(page.getByTestId("pension-kpi-costs")).toContainText("3,940");
    const cover = page.getByTestId("pension-fold-cover");
    await expect(cover).toContainText("29,250");
    await cover.getByRole("button").click();
    await expect(page.getByTestId("clearing-house-disability")).toContainText("29,250");
    // A cover the household does not hold reads "None", not a bare 0 ₪.
    await expect(cover).toContainText("None");
    await page.getByTestId("pension-fold-deposits").getByRole("button").click();
    await expect(page.getByTestId("pension-deposits-chart").locator("svg").first()).toBeVisible();
    await page.getByTestId("pension-fold-invested").getByRole("button").click();
    await expect(page.getByTestId("pension-track-share").first()).toBeVisible();

    // --- the phone never scrolls sideways, and a refresh keeps the tab and what was open ---
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await page.reload();
    await expect(page.getByTestId("clearing-house-disability")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("pension-tab-funds").click();
    await expect(page.getByTestId("insurance-risk-cost").first()).toBeVisible();

    // --- a wide screen shows both at once, without tabs ---
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("pension-tab-funds")).toBeHidden();
    await expect(funds.first()).toBeVisible();
    await expect(page.getByTestId("pension-kpi-costs")).toBeVisible();
  });

  /**
   * Its own test because it needs a `page.route()` stub in place before the
   * page boots — it cannot join the journey above, which has already loaded.
   * No backend write happens, so the spec stays in READ_ONLY_SPECS.
   */
  test("surfaces a renamed risk-cost row, and says what was never reported", async ({
    page,
  }) => {
    // The real regression this guards: the provider restyles a statement row
    // title, every risk key stops matching, and the card would otherwise just
    // drop its red line — indistinguishable from a policy with no risk cover.
    await page.route("**/api/insurance-accounts/", async (route) => {
      const response = await route.fetch();
      const accounts = await response.json();
      for (const account of accounts) {
        if (typeof account.insurance_costs === "string") {
          account.insurance_costs = account.insurance_costs.replaceAll(
            "risk cost",
            "risk charge",
          );
        }
        const details = account.details ? JSON.parse(account.details) : null;
        if (details?.loans?.length) {
          details.loans[0].balance = null;
          account.details = JSON.stringify(details);
        }
      }
      await route.fulfill({ response, json: accounts });
    });
    await page.route("**/api/insurance-accounts/clearing-house-reports", async (route) => {
      const response = await route.fetch();
      const reports = await response.json();
      for (const report of reports) report.disability_monthly = null;
      await route.fulfill({ response, json: reports });
    });

    await navigateTo(page, "/insurances");
    await page.getByTestId("insurance-fund-toggle").first().click({ timeout: 15_000 });

    // 1,440 + 690, now unrecognised — reported as money we could not name.
    const unclassified = page.getByTestId("insurance-unclassified").first();
    await expect(unclassified).toBeVisible({ timeout: 15_000 });
    await expect(unclassified).toContainText("2,130");
    // The classified line is genuinely gone; the amber line is what replaces it.
    await expect(page.getByTestId("insurance-risk-cost")).toHaveCount(0);
    // The unmatched *positive* rows (balances, deposits, gains) stay excluded.
    await expect(unclassified).not.toContainText("666,140");

    // --- an amount nobody reported is not a zero ---
    const loanCard = page
      .getByTestId("insurance-account-card")
      .filter({ has: page.getByTestId("insurance-loan-badge") });
    await loanCard.getByTestId("insurance-fund-toggle").click();
    await loanCard.getByTestId("insurance-details-toggle").click();
    const loan = loanCard.getByTestId("policy-loan-row");
    await expect(loan).toContainText("40,000");
    await expect(loan).toContainText("—");
    const cover = page.getByTestId("pension-fold-cover");
    await expect(cover).toContainText("wasn't reported");
    await cover.getByRole("button").click();
    await expect(page.getByTestId("clearing-house-disability")).toContainText("Not reported");
  });
});

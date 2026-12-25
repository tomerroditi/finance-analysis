import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, openIncomeExpensesCard } from "./helpers";

/**
 * Settings → "How money is counted" switches the Income & Expenses card
 * between net cost and cash flow. The card says which basis it is on behind an
 * info icon, and the refund select — meaningless when money is counted as it
 * moved — is only offered on net cost. The setting lives in localStorage, so
 * the spec writes nothing to the backend.
 */
test.describe("How money is counted", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("the Settings toggle moves the card, and the card explains it", async ({ page }) => {
    // --- net cost by default ---
    const card = await openIncomeExpensesCard(page);
    const cardInfo = card
      .getByTestId("income-expenses-basis-info")
      .getByTestId("info-tooltip-panel");
    await expect(cardInfo).toHaveText(/^Net cost: what things really cost\..*Settings/);
    await expect(card.getByTestId("refund-mode")).toBeVisible();

    // --- switch to cash flow in Settings ---
    await navigateTo(page, "/settings");
    const basis = page.getByTestId("settings-money-basis");
    const cashFlow = basis.getByRole("button", { name: "Cash flow" });
    await expect(basis.getByRole("button", { name: "Net cost" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await cashFlow.click();
    await expect(cashFlow).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("money-basis-help")).toHaveText(/^Cash flow: money as it moved\./);

    // --- the card reads both series on the new basis and says so ---
    const readsCashFlow = (series: string) =>
      page.waitForResponse(
        (res) => res.url().includes(series) && res.url().includes("basis=cash_flow") && res.ok(),
      );
    const series = Promise.all([
      readsCashFlow("expenses-by-category-over-time"),
      readsCashFlow("income-by-source-over-time"),
    ]);
    await openIncomeExpensesCard(page);
    await series;
    await expect(cardInfo).toHaveText(/^Cash flow: money as it moved\..*Settings/);
    await expect(card.getByTestId("refund-mode")).toHaveCount(0);
    await expect(card.getByTestId("card-refund-note")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Projects included" })).toBeVisible();
    await expect(card.getByText("Month", { exact: true }).first()).toBeVisible();

    // --- the choice is remembered ---
    await page.reload();
    await expect(cardInfo).toHaveText(/^Cash flow/, { timeout: 45_000 });
  });
});

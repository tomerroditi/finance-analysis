import { test, expect } from "@playwright/test";
import { gotoAndWait } from "./_helpers";
import { enableDemoMode, resetDemoData } from "../helpers";

/**
 * Creates a new monthly budget rule and verifies it appears in the list,
 * then deletes it to keep the demo dataset stable.
 */
test.describe("Budget rule creation flow", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("creates a new monthly budget rule", async ({ page }) => {
    const ruleName = `E2E Test Budget ${Date.now()}`;
    await gotoAndWait(page, "/budget");
    // Overview is the landing tab; "Add rule" lives on the monthly ledger.
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    await expect(page.getByTestId("budget-status-band")).toBeVisible({
      timeout: 30_000,
    });

    // Open the Add rule modal.
    await page
      .getByRole("button", { name: /^add rule$/i })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: /add budget rule/i });
    await expect(dialog).toBeVisible();

    await dialog.getByPlaceholder(/Monthly Groceries/i).fill(ruleName);
    await dialog.getByRole("spinbutton").fill("1234");

    // Pick the Food category.
    await dialog.getByRole("button", { name: /select category/i }).click();
    await page.getByRole("option", { name: /^food$/i }).click();

    // Save and verify it appears in the list.
    await dialog.getByRole("button", { name: /save rule/i }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });

    // The new rule appears as a row.
    await expect(page.getByText(ruleName).first()).toBeVisible({
      timeout: 10_000,
    });

    // Cleanup: delete the rule we just created.
    const ruleRow = page.locator("div", { hasText: ruleName }).first();
    const deleteBtn = ruleRow.getByRole("button", { name: /delete rule/i });
    if (await deleteBtn.isVisible().catch(() => false)) {
      page.once("dialog", (d) => d.accept());
      await deleteBtn.click();
    }

    // --- A tag rule under its category's all_tags rule keeps its own spend ---
    // Demo Food carries an all_tags rule beside a Groceries sub-budget. The
    // all_tags rule used to claim the whole category first, pinning the
    // Groceries row at 0 ₪. Checked on the previous month, which is complete,
    // so the row has spend whatever today's date is.
    await page.getByRole("button", { name: /^previous$/i }).first().click();
    const groceriesFigures = page
      .locator("button[aria-expanded]")
      .filter({ has: page.getByText("Groceries", { exact: true }) })
      .getByTestId("ledger-figures")
      .filter({ visible: true });
    await expect(groceriesFigures).toHaveText(/^\D*[1-9]/);
  });
});

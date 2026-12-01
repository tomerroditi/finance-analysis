import { test, expect } from "@playwright/test";
import { enableDemoMode } from "./helpers";

/**
 * The command palette: Ctrl+K (or the Search button) opens one search box
 * over every page, the common actions, and the merchants in the ledger.
 */
test.describe("command palette", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("opens from the keyboard, navigates to a page, and searches a merchant's transactions", async ({
    page,
  }) => {
    await page.goto("/categories");
    const palette = page.getByTestId("command-palette");
    await expect(page.getByRole("button", { name: "Search" })).toBeVisible();

    // --- Ctrl+K opens it; Escape closes it ---
    await page.keyboard.press("Control+k");
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // --- Typing narrows to a page; Enter goes there ---
    await page.getByRole("button", { name: "Search" }).click();
    const input = palette.getByRole("textbox");
    await expect(input).toBeFocused();
    await input.fill("liab");
    await expect(palette.getByRole("option")).toHaveText([/Liabilities/]);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/liabilities$/);
    await expect(palette).toHaveCount(0);

    // --- A merchant result opens Transactions searched for it ---
    await page.keyboard.press("Control+k");
    await input.fill("netflix");
    const merchant = palette.getByRole("option", { name: /NETFLIX/i }).first();
    await expect(merchant).toBeVisible({ timeout: 45_000 });
    await expect(merchant).toContainText(/\d+ transactions?/);
    await merchant.click();
    await expect(page).toHaveURL(/\/transactions\?q=NETFLIX/i);
    await expect(page.getByPlaceholder("Search descriptions...")).toHaveValue(/NETFLIX/i);
    await expect(page.locator("tbody tr").first()).toContainText(/NETFLIX/i);

    // --- Nothing matching says so ---
    await page.keyboard.press("Control+k");
    await input.fill("zzz-nothing");
    await expect(palette.getByText("Nothing matches")).toBeVisible();
  });
});

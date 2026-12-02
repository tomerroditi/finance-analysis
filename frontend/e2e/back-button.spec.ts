import { test, expect, type Page } from "@playwright/test";
import { enableDemoMode, resetDemoData } from "./helpers";

/**
 * The back button — Android's gesture, the browser's Back — walks the app the
 * way the user moved through it (`.claude/rules/frontend_navigation.md`):
 *
 * - an open overlay (dialog, command palette, dropdown) closes on Back and
 *   the page under it stays;
 * - a link to the page that is already open (the command palette's budget
 *   tabs, "Categorize untagged") moves that page, and Back undoes the move;
 * - a one-shot link action (`?review=1`) does not run again when Back returns
 *   to its entry from another page.
 *
 * Mutating project: reading a budget tab can auto-fill an empty period.
 */

/** Open the command palette and run the command whose label matches. */
async function runCommand(page: Page, text: string, option: RegExp) {
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  await palette.getByRole("textbox").fill(text);
  await palette.getByRole("option", { name: option }).first().click();
  await expect(palette).toHaveCount(0);
}

test.describe("back button", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("Back closes the overlay on top, and same-page links are undone one at a time", async ({
    page,
  }) => {
    await page.goto("/categories");
    await expect(page.getByRole("button", { name: "Search" })).toBeVisible();

    // --- An overlay: Back closes it and the page stays ---
    await page.keyboard.press("Control+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    await page.goBack();
    await expect(palette).toHaveCount(0);
    await expect(page).toHaveURL(/\/categories$/);

    // Closed in the app, the overlay takes its history entry with it: the
    // next Back leaves the page rather than doing nothing.
    await runCommand(page, "budget", /^Budget Spending$/);
    await expect(page).toHaveURL(/\/budget$/);
    await page.keyboard.press("Control+k");
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);

    // --- A palette link to the open page moves it (it used to change only
    // the URL), and Back moves it back ---
    const tab = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(tab("Overview")).toHaveAttribute("aria-pressed", "true", { timeout: 45_000 });
    await runCommand(page, "yearly", /Budget · Yearly/);
    await expect(page).toHaveURL(/\/budget\?tab=yearly$/);
    await expect(tab("Yearly")).toHaveAttribute("aria-pressed", "true");

    await page.goBack();
    await expect(page).toHaveURL(/\/budget$/);
    await expect(tab("Overview")).toHaveAttribute("aria-pressed", "true");

    // --- A tab click replaces the entry: Back leaves the page instead of
    // walking every tab the user glanced at ---
    await tab("Monthly Budget").click();
    await expect(page).toHaveURL(/\/budget\?tab=monthly$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/categories$/);
  });

  test("the tagging queue opens from a link once, closes on Back, and does not come back", async ({
    page,
  }) => {
    await page.goto("/transactions?untagged=1&review=1");
    const queue = page.getByRole("dialog", { name: "Categorize transactions" });
    await expect(queue).toBeVisible({ timeout: 45_000 });

    // Back closes the queue; the Transactions page under it stays.
    await page.goBack();
    await expect(queue).toHaveCount(0);
    await expect(page).toHaveURL(/\/transactions\?untagged=1&review=1$/);
    await expect(page.getByTestId("uncategorized-banner")).toBeVisible();

    // Away and Back again: the page returns, the queue the user closed does not.
    await page.getByRole("link", { name: "Categories" }).first().click();
    await expect(page).toHaveURL(/\/categories$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/transactions\?untagged=1&review=1$/);
    await expect(page.getByTestId("uncategorized-banner")).toBeVisible();
    await expect(queue).toHaveCount(0);

    // The palette's "Categorize untagged" opens it from the page itself —
    // a same-page link nothing used to react to.
    await runCommand(page, "categorize", /Categorize untagged transactions/);
    await expect(queue).toBeVisible();
  });

  test("on a phone, Back closes a dropdown before the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/budget");
    await page.goto("/transactions");
    const filters = page.getByTestId("phone-filters-toggle");
    await expect(filters).toBeVisible({ timeout: 45_000 });
    await filters.click();
    await page.getByRole("button", { name: /All accounts/ }).click();
    const listbox = page.getByTestId("multiselect-panel");
    await expect(listbox).toBeVisible();

    await page.goBack();
    await expect(listbox).toHaveCount(0);
    await expect(page).toHaveURL(/\/transactions$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/budget$/);
  });
});

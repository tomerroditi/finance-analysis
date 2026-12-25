import { test, expect } from "@playwright/test";
import { gotoAndWait } from "./_helpers";
import { enableDemoMode, resetDemoData } from "../helpers";

/**
 * Switches the UI language between English and Hebrew via the Settings
 * popup and verifies that the document direction flips to RTL.
 */
test.describe("Settings language toggle flow", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("switching to Hebrew flips document direction to RTL", async ({
    page,
  }) => {
    await gotoAndWait(page, "/");

    // Sanity: starts as LTR.
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    // Settings is a page; its sidebar link is matched by href, since its
    // label flips with the language.
    await page.locator('aside a[href="/settings"]').click();
    // Clicking the language already in use changes nothing.
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await page.getByRole("button", { name: "עברית", exact: true }).click();

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl", {
      timeout: 5_000,
    });

    // The choice holds on other pages, and switching back restores LTR.
    await page.locator('aside a[href="/"]').click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.locator('aside a[href="/settings"]').click();
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr", {
      timeout: 5_000,
    });
  });
});

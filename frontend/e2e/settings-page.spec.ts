import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo } from "./helpers";

/**
 * The Settings page has one tab per group of settings. The open tab lives in
 * the URL, and on a phone every tab stays reachable without the page moving
 * sideways. The backups are stubbed, so nothing is written.
 */
test.describe("Settings page", () => {
  test("switches between its tabs, on a desktop and on a phone", async ({ page }) => {
    await enableDemoMode(page);
    await page.route(/\/api\/backups\/$/, (route) =>
      route.fulfill({
        json: [
          { filename: "a.db", created_at: "2026-01-05T10:30:00", size_bytes: 2_097_152 },
          { filename: "b.db", created_at: "2025-12-20T08:00:00", size_bytes: 512 },
        ],
      }),
    );
    await navigateTo(page, "/data-sources");
    await page.locator('aside a[href="/settings"]').click();

    const tab = (name: string) => page.getByRole("tab", { name, exact: true });
    const panel = (name: string) => page.getByRole("tabpanel", { name, exact: true });
    await expect(panel("General").getByRole("heading", { name: "Language" })).toBeVisible();

    // --- A switch says what it does, and its details follow it ---
    await tab("Alerts").click();
    await expect(panel("General")).toHaveCount(0);
    const alerts = panel("Alerts").getByRole("switch", { name: "Budget alerts" });
    await expect(alerts).toHaveAccessibleDescription(/Warn me when a budget/);
    const threshold = page.getByLabel(/Alert when this much/);
    await expect(threshold).toBeVisible();
    await alerts.click();
    await expect(threshold).toHaveCount(0);

    // --- Backups are listed with their date, year included, and size ---
    await tab("Data").click();
    const backups = panel("Data").getByRole("listitem");
    await expect(backups).toHaveCount(2);
    await expect(backups.first()).toContainText("Jan 5, 2026");
    await expect(backups.first()).toContainText("2.0 MB");
    await backups.first().getByRole("button", { name: "Restore" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    // --- The open tab survives a refresh; Back leaves the page, not the tab ---
    await expect(page).toHaveURL(/\/settings\?tab=data$/);
    await page.reload();
    await expect(panel("Data")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/data-sources$/);

    // --- Phone: no sideways page scroll, and the open tab is in view ---
    await page.setViewportSize({ width: 360, height: 780 });
    const checkTabs = async (last: string) => {
      await tab(last).click();
      await expect(tab(last)).toBeInViewport({ ratio: 0.99 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    };
    await navigateTo(page, "/settings");
    await checkTabs("About");
    await tab("General").click();
    await page.getByRole("button", { name: "עברית", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await checkTabs("אודות");
  });
});

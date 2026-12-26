import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo } from "./helpers";

/**
 * The Settings page reads as named groups of settings: each group's name sits
 * beside its card on a wide screen and above it on a phone, where nothing may
 * push the page sideways. The backups are stubbed, so nothing is written.
 */
test.describe("Settings page", () => {
  test("groups its settings on a desktop and on a phone", async ({ page }) => {
    await enableDemoMode(page);
    await page.route(/\/api\/backups\/$/, (route) =>
      route.fulfill({
        json: [
          { filename: "a.db", created_at: "2026-01-05T10:30:00", size_bytes: 2_097_152 },
          { filename: "b.db", created_at: "2025-12-20T08:00:00", size_bytes: 512 },
        ],
      }),
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await navigateTo(page, "/settings");

    const group = (name: string) => page.getByRole("region", { name, exact: true });
    for (const name of ["General", "Alerts", "Dashboard", "Data", "About"]) {
      await expect(group(name)).toBeVisible();
    }

    // --- Desktop: a group's name is beside its rows ---
    const heading = group("General").getByRole("heading", { name: "General" });
    const language = group("General").getByRole("heading", { name: "Language" });
    const beside = await Promise.all([heading.boundingBox(), language.boundingBox()]);
    expect(beside[0]!.x + beside[0]!.width).toBeLessThan(beside[1]!.x);

    // --- A switch says what it does, and its details follow it ---
    const alerts = group("Alerts").getByRole("switch", { name: "Budget alerts" });
    await expect(alerts).toHaveAccessibleDescription(/Warn me when a budget/);
    const threshold = page.getByLabel(/Alert when this much/);
    await expect(threshold).toBeVisible();
    await alerts.click();
    await expect(threshold).toHaveCount(0);

    // --- Backups are listed with their date, year included, and size ---
    const backups = group("Data").getByRole("listitem");
    await expect(backups).toHaveCount(2);
    await expect(backups.first()).toContainText("Jan 5, 2026");
    await expect(backups.first()).toContainText("2.0 MB");
    await backups.first().getByRole("button", { name: "Restore" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    // --- Phone: the name moves above, and the page never scrolls sideways ---
    await page.setViewportSize({ width: 360, height: 780 });
    await expect
      .poll(async () => {
        const [name, row] = await Promise.all([heading.boundingBox(), language.boundingBox()]);
        return name!.y + name!.height <= row!.y;
      })
      .toBe(true);
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "עברית", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});

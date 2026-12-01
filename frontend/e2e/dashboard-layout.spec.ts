import { test, expect } from "@playwright/test";
import { enableDemoMode, resetDemoData } from "./helpers";

/**
 * Customizable dashboard layout: the Settings → Dashboard tab lets users
 * reorder and hide cards; the KPI header stays pinned. Beta cards (forecast,
 * insights) ship hidden by default. Persistence is localStorage-backed.
 */
test.describe("Dashboard layout customization", () => {
  // Restore pristine demo data before this file runs. The `mutating`
  // project is serial and each file is expected to own its DB state; the
  // demo database is process-global, so without this a predecessor's
  // writes leak in and this spec asserts against data it did not set up.
  test.beforeAll(async () => {
    await resetDemoData();
  });

  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll via a throwaway page — that page is a different browser
  // context from the one each test actually navigates in, so anything it
  // set there never reached the real test.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test.beforeEach(async ({ page }) => {
    // Start each test from a clean (default) layout.
    await page.addInitScript(() =>
      window.localStorage.removeItem("fa.dashboard.layout"),
    );
  });

  // One dashboard load covers every Settings scenario that starts from
  // the clean default layout: the pinned KPI header, hiding a card, beta
  // badges, enabling a beta card, and (back in Settings) drag-reordering. Hiding "Spending calendar" and
  // enabling "forecast" touch independent cards, so both post-conditions can
  // be asserted on the same dashboard, and neither changes the first visible
  // row ("Budget spending") the drag scenario starts from.
  test("settings page: hide card, beta badges, enable beta, drag-reorder (KPI header stays pinned)", async ({
    page,
  }) => {
    await page.goto("/");
    // Net Worth KPI lives in the pinned header and is never in the card set.
    await expect(page.getByText(/Net Worth/i).first()).toBeVisible({
      timeout: 45_000,
    });
    // Recent transactions is a non-beta card, visible by default.
    await expect(page.getByText(/Recent Transactions/i).first()).toBeVisible({
      timeout: 45_000,
    });

    // Beta dashboard sections are not rendered on a fresh layout. "Safe to
    // spend" is unique to the forecast card (avoids matching the heatmap's
    // "This month" total label).
    await expect(page.getByText(/Safe to spend/i)).toHaveCount(0);

    await page.locator('aside a[href="/settings"]').click();
    await expect(page.getByTestId("settings-dashboard")).toBeVisible();

    // The beta forecast card sits under Hidden cards with a Beta badge.
    const betaRow = page
      .getByText("This Month (forecast)", { exact: true })
      .locator("xpath=..");
    await expect(betaRow).toBeVisible();
    await expect(betaRow.getByText(/^Beta$/i)).toBeVisible();

    // Non-beta visible card carries no Beta badge.
    const visibleRow = page
      .getByText("Recent transactions", { exact: true })
      .locator("xpath=..");
    await expect(visibleRow.getByText(/^Beta$/i)).toHaveCount(0);

    // Hide the "Spending calendar" card (non-beta, visible by default).
    const label = page.getByText("Spending calendar", { exact: true });
    await expect(label).toBeVisible();
    await label
      .locator("xpath=..")
      .getByRole("button", { name: /Hide card/i })
      .click();
    await expect(page.getByText("Hidden cards", { exact: true })).toBeVisible();

    // Opt into the beta forecast card.
    await betaRow.getByRole("button", { name: /Show card/i }).click();

    // Back on the dashboard, the layout has changed.
    await page.locator('aside a[href="/"]').click();

    // The hidden card is gone from the dashboard.
    await expect(page.getByText(/Spending Calendar/i)).toHaveCount(0);

    // The newly enabled card is appended below the fold, where cards defer
    // their mount until scrolled near. Scroll to it, then its content renders.
    await page.locator('[data-card-id="forecast"]').scrollIntoViewIfNeeded();
    // "Safe to spend" is unique to the forecast card.
    await expect(page.getByText(/Safe to spend/i).first()).toBeVisible();

    // --- Drag-reorder: back in Settings, drag the first row down ---
    await page.locator('aside a[href="/settings"]').click();
    await expect(page.getByTestId("settings-dashboard")).toBeVisible();

    // Visible order still starts with "Budget spending"; drag it down.
    await expect(
      page.getByText("Budget spending", { exact: true }),
    ).toBeVisible();

    // Only the grip handle drags: a press-and-drag on the row's label must
    // leave the order untouched.
    const labelBox = await page
      .getByText("Budget spending", { exact: true })
      .boundingBox();
    if (!labelBox) throw new Error("no label box");
    await page.mouse.move(labelBox.x + 10, labelBox.y + labelBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(labelBox.x + 10, labelBox.y + 80, { steps: 8 });
    await page.mouse.move(labelBox.x + 10, labelBox.y + 140, { steps: 8 });
    await page.mouse.up();
    const orderAfterLabelDrag = await page.evaluate(() => {
      const raw = window.localStorage.getItem("fa.dashboard.layout");
      return raw ? (JSON.parse(raw).order as string[]) : [];
    });
    expect(orderAfterLabelDrag[0]).toBe("budget");

    const handle = page.getByTestId("drag-handle-budget");
    await expect(handle).toBeVisible();

    // Regression guard before dragging: @dnd-kit spreads role="button" onto
    // the handle; the global `[role="button"] { touch-action: manipulation }`
    // rule would otherwise win the cascade and break dragging on
    // touch/trackpad. The inline `touch-action: none` must override it —
    // a synthetic-mouse drag alone cannot catch that bug.
    const touchAction = await handle.evaluate(
      (el) => getComputedStyle(el).touchAction,
    );
    expect(touchAction).toBe("none");

    const box = await handle.boundingBox();
    if (!box) throw new Error("no drag handle box");

    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 80, { steps: 8 });
    await page.mouse.move(x, box.y + 140, { steps: 8 });
    await page.mouse.up();

    const order = await page.evaluate(() => {
      const raw = window.localStorage.getItem("fa.dashboard.layout");
      return raw ? (JSON.parse(raw).order as string[]) : [];
    });
    expect(order[0]).not.toBe("budget");
    expect(order).toContain("budget");
  });

  test("hidden card persists across reload and can be restored", async ({
    page,
  }) => {
    // Current (v:4) layout so it isn't migrated; heatmap hidden explicitly.
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "fa.dashboard.layout",
        JSON.stringify({
          v: 4,
          order: ["budget", "recent", "income_expenses", "net_worth"],
          hidden: ["heatmap"],
        }),
      );
    });
    await page.goto("/");
    await expect(page.getByText(/Recent Transactions/i).first()).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByText(/Spending Calendar/i)).toHaveCount(0);

    // Restore it from settings.
    await page.locator('aside a[href="/settings"]').click();
    await expect(page.getByTestId("settings-dashboard")).toBeVisible();
    const hiddenRow = page
      .getByText("Spending calendar", { exact: true })
      .locator("xpath=..");
    await hiddenRow.getByRole("button", { name: /Show card/i }).click();
    await page.locator('aside a[href="/"]').click();

    // A restored card is appended to the end of the order — below the fold,
    // where cards defer their mount until scrolled near. Scroll to it, then
    // its content renders.
    await page.locator('[data-card-id="heatmap"]').scrollIntoViewIfNeeded();
    await expect(page.getByText(/Spending Calendar/i).first()).toBeVisible();
  });
});

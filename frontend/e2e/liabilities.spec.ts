import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, expectPageTitle } from "./helpers";

test.describe("Liabilities", () => {
  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll. enableDemoMode's demo/prepare call is idempotent, so this
  // is still cheap and order-independent when sharded alongside mutating
  // specs.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  // (pr-media trial: revert before merge)
  // One navigation covers the page smoke, the debt chart section, and the
  // Recharts hydration guard (formerly a separate charts-render.spec.ts case).
  test("loads the liabilities page with the debt-over-time chart", async ({
    page,
  }) => {
    await navigateTo(page, "/liabilities");
    await expectPageTitle(page, /Liabilities/);

    await expect(page.locator("main")).toBeVisible();
    await expect(page.getByText(/Debt Over Time/i)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.locator(".recharts-wrapper").first()).toBeVisible({
      timeout: 30_000,
    });

    // --- loan-type metadata on cards ---
    // Demo loans predate the loan-type columns and are backfilled as
    // fixed-rate Shpitzer, so every card shows the Fixed Rate label and an
    // effective interest-rate line.
    await expect(page.getByText("Fixed Rate").first()).toBeVisible();
    await expect(page.getByText(/% interest/).first()).toBeVisible();

    // --- a loan against a pension policy, synced from the clearing house ---
    // The demo's Keren Hishtalmut loan is mirrored as its own liability.
    const badge = page.getByTestId("liability-clearing-house-badge");
    await expect(badge).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "Keren Hishtalmut - Tech Company — loan" }),
    ).toBeVisible();
  });
});

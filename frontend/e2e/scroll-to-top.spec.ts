import { test, expect, type Locator, type Page } from "@playwright/test";
import { enableDemoMode } from "./helpers";

/**
 * The "Back to top" button of the Transactions page and of the dashboard's
 * transactions card: there only once scrolled down, floating over the list's
 * bottom edge, and quick at first, slowing as it reaches the top.
 */

const topOf = (scroller: Locator) => scroller.evaluate((el) => el.scrollTop);
const jumpTo = (scroller: Locator, top: number) =>
  scroller.evaluate((el, y) => el.scrollTo({ top: y, behavior: "instant" }), top);
const button = (page: Page) => page.getByRole("button", { name: "Back to top" });

/** Click the button and return where the scroller was at every frame until it reached the top. */
async function recordGlide(page: Page, scroller: Locator) {
  await scroller.evaluate((el) => {
    const seen: number[] = [];
    (window as unknown as { glide: number[] }).glide = seen;
    // Captured: the page's own scroll fires on the document, not on <html>.
    window.addEventListener("scroll", () => seen.push(el.scrollTop), { capture: true });
  });
  await button(page).click();
  await expect.poll(() => topOf(scroller)).toBe(0);
  return page.evaluate(() => (window as unknown as { glide: number[] }).glide);
}

test.describe("back to top", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("the desktop page glides up and never covers the end of the list", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto("/transactions");
    await expect(page.locator("table tbody tr").nth(50)).toBeAttached({ timeout: 45_000 });
    const root = page.locator("html");
    await expect(button(page)).toHaveCount(0);

    await jumpTo(root, 3000);
    await expect(button(page)).toBeInViewport({ ratio: 1 });

    // --- Decelerating: the first half of the way takes far fewer frames ---
    const positions = await recordGlide(page, root);
    const firstHalf = positions.filter((y) => y > 1500).length;
    expect(positions.length).toBeGreaterThan(4);
    expect(firstHalf).toBeLessThan(positions.length / 2);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i]).toBeLessThanOrEqual(positions[i - 1]);
    }
    await expect(button(page)).toHaveCount(0);

    // --- At the end of the page it sits below the pagination ---
    await jumpTo(root, 3000);
    await expect(button(page)).toBeVisible();
    await jumpTo(root, 1_000_000);
    const pagination = (await page.getByText(/^Page \d+ of \d+$/).boundingBox())!;
    const pill = (await button(page).boundingBox())!;
    expect(pill.y).toBeGreaterThan(pagination.y + pagination.height);

    // --- It leaves its spot to the bulk actions bar ---
    await page.locator('table tbody input[type="checkbox"]').last().check();
    await expect(page.getByTestId("bulk-actions-bar")).toBeVisible();
    await expect(button(page)).toBeHidden();
  });

  test("the phone page shows it above the tab bar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/transactions");
    await expect(page.getByTestId("recent-tx-date").first()).toBeVisible({ timeout: 45_000 });
    await jumpTo(page.locator("html"), 900);
    await expect(button(page)).toBeInViewport({ ratio: 1 });
    const tabBar = (await page.getByTestId("mobile-tab-bar").boundingBox())!;
    const pill = (await button(page).boundingBox())!;
    expect(pill.y + pill.height).toBeLessThanOrEqual(tabBar.y);
    await recordGlide(page, page.locator("html"));
    await expect(button(page)).toHaveCount(0);
  });

  test("the dashboard card scrolls its own list, not the page", async ({ page }) => {
    // Phone width: the card's list has CSS smooth scrolling there.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?card=recent");
    const feed = page.locator('[data-card-id="recent"] [data-scroll-root]');
    await expect(feed.getByTestId("recent-tx-row").nth(10)).toBeAttached({ timeout: 45_000 });
    await expect(button(page)).toHaveCount(0);
    await feed.scrollIntoViewIfNeeded();
    await jumpTo(feed, 500);
    await expect(button(page)).toBeVisible();

    const box = (await feed.boundingBox())!;
    const pill = (await button(page).boundingBox())!;
    expect(pill.y).toBeGreaterThan(box.y + box.height / 2);
    expect(pill.y + pill.height).toBeLessThanOrEqual(box.y + box.height);

    await button(page).scrollIntoViewIfNeeded();
    const pageTop = await topOf(page.locator("html"));
    await recordGlide(page, feed);
    // Never up. It may move down: a card above that fills in meanwhile pushes
    // the page along to keep this one where it is on screen.
    expect(await topOf(page.locator("html"))).toBeGreaterThanOrEqual(pageTop);
    await expect(button(page)).toHaveCount(0);
  });
});

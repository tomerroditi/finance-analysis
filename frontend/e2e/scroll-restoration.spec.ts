import { test, expect, type Page } from "@playwright/test";
import { enableDemoMode, resetDemoData } from "./helpers";

/**
 * A refresh, Back and Forward land where the user was: same scroll position,
 * on the same month, page and filter (`hooks/useScrollRestoration.ts`,
 * `hooks/useEntryState.ts`). A link still opens its page at the top.
 *
 * Mutating project: reading a budget month can auto-fill an empty period.
 */

const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** Scroll the page to `y`, retrying while it is still too short to get there. */
async function scrollToY(page: Page, y: number) {
  await expect
    .poll(
      () =>
        page.evaluate((top) => {
          window.scrollTo(0, top);
          return Math.round(window.scrollY);
        }, y),
      { timeout: 45_000 },
    )
    .toBe(y);
}

async function expectScrollNear(page: Page, y: number) {
  await expect
    .poll(async () => Math.abs((await scrollY(page)) - y), { timeout: 30_000 })
    .toBeLessThanOrEqual(5);
}

test.describe("landing where you were", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("Transactions keeps its position, page and search through Back, Forward and a refresh", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto("/transactions");
    const pageLabel = page.getByText(/^Page \d+ of \d+$/);
    await expect(pageLabel).toHaveText(/^Page 1 of/, { timeout: 45_000 });
    await pageLabel.locator("xpath=following-sibling::button[1]").click();
    await expect(pageLabel).toHaveText(/^Page 2 of/);
    await scrollToY(page, 900);

    // --- A link opens at the top; Back returns to the same rows ---
    await page.getByRole("link", { name: "Categories" }).first().click();
    await expect(page).toHaveURL(/\/categories$/);
    await expect.poll(() => scrollY(page)).toBe(0);
    await page.goBack();
    await expect(pageLabel).toHaveText(/^Page 2 of/);
    await expectScrollNear(page, 900);

    // --- Forward and Back again ---
    await page.goForward();
    await expect(page).toHaveURL(/\/categories$/);
    await expect.poll(() => scrollY(page)).toBe(0);
    await page.goBack();
    await expectScrollNear(page, 900);

    // --- A refresh ---
    await page.reload();
    await expect(pageLabel).toHaveText(/^Page 2 of/, { timeout: 45_000 });
    await expectScrollNear(page, 900);

    // --- What the user filtered by survives a refresh too ---
    const search = page.getByPlaceholder(/search/i).first();
    await search.fill("a");
    await expect(pageLabel).toHaveText(/^Page 1 of/);
    await page.reload();
    await expect(search).toHaveValue("a", { timeout: 45_000 });
  });

  test("the budget keeps the month that was stepped to", async ({ page }) => {
    await page.goto("/budget?tab=monthly");
    const previous = page.getByRole("button", { name: /Previous/i }).first();
    await expect(previous).toBeVisible({ timeout: 45_000 });
    const stepper = previous.locator("xpath=..");
    const opening = await stepper.innerText();
    await previous.click();
    await expect.poll(() => stepper.innerText()).not.toBe(opening);
    const stepped = await stepper.innerText();

    await page.reload();
    await expect.poll(() => stepper.innerText(), { timeout: 45_000 }).toBe(stepped);

    await page.getByRole("link", { name: "Categories" }).first().click();
    await expect(page).toHaveURL(/\/categories$/);
    await page.goBack();
    await expect.poll(() => stepper.innerText(), { timeout: 45_000 }).toBe(stepped);
  });

  test("a refreshed dashboard returns to the card that was on screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const card = page.locator('[data-card-id="net_worth"]');
    await expect(card).toBeVisible({ timeout: 45_000 });
    // The cards above load as they are scrolled past, so keep at it until the
    // card holds still just above the top of the screen.
    const top = () => card.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await expect(async () => {
      await card.evaluate((el) =>
        window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top + 40),
      );
      await page.waitForTimeout(1_000);
      expect(Math.abs((await top()) + 40)).toBeLessThanOrEqual(5);
    }).toPass({ timeout: 45_000 });

    await page.reload();
    await expect
      .poll(async () => Math.abs((await top()) + 40), { timeout: 45_000 })
      .toBeLessThanOrEqual(5);
  });

  test("Back leaves the page after a refresh with a dialog open", async ({ page }) => {
    await page.goto("/categories");
    await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
    await page.getByRole("link", { name: "Investments" }).first().click();
    await expect(page).toHaveURL(/\/investments$/);
    await page.keyboard.press("Control+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();

    // The palette does not survive the refresh, and neither may its history
    // entry: it used to swallow the next Back.
    await page.reload();
    await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
    await expect(palette).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.history.state?.fadOverlay ?? 0)).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/categories$/);
  });
});

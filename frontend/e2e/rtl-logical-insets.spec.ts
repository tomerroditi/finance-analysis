import { test, expect, type Page } from "@playwright/test";
import { enableDemoMode, navigateTo } from "./helpers";

/**
 * Regression guard for Tailwind 4 logical *inset* utilities.
 *
 * Tailwind names these after the shorthand (`start-*` / `end-*` /
 * `inset-x-*`), not the CSS property. Classes spelled after the property
 * (`inset-inline-start-0`) match no utility, emit no CSS, and fail silently:
 * the element falls back to its static position instead of erroring. Two
 * places shipped that way — the settings toggle knob never travelled, and
 * the sidebar footer shrink-wrapped instead of spanning the sidebar.
 *
 * Asserting on *computed geometry* is what makes this a real guard: a dead
 * class still leaves the class string in the DOM, so a className assertion
 * would pass against the bug.
 */

/** Width of the desktop sidebar and of its footer. */
async function sidebarWidths(page: Page) {
  return page.evaluate(() => {
    const aside = document.querySelector("aside");
    const footer = aside?.querySelector('[data-testid="sidebar-footer"]');
    if (!aside || !footer) return null;
    return {
      aside: aside.getBoundingClientRect().width,
      footer: footer.getBoundingClientRect().width,
    };
  });
}

/**
 * Horizontal offset of a settings toggle's knob within its track, in px,
 * once the knob's `transition-all` has finished.
 *
 * Awaiting the animation matters: `getBoundingClientRect` mid-transition
 * returns the interpolated position, and reading it in the same tick as the
 * click returns the *pre*-toggle position — which looks exactly like the bug
 * this spec guards against. Offsets are measured from the track's left edge
 * in both directions, so the caller can assert which way the knob travels.
 */
async function settledKnobOffset(page: Page, labelText: string) {
  return page.evaluate(async (label) => {
    const row = Array.from(document.querySelectorAll('[role="switch"]')).find(
      (el) => el.textContent?.trim() === label,
    );
    const track = row?.querySelector(".w-9");
    const knob = track?.firstElementChild;
    if (!track || !knob) return null;
    await Promise.all(knob.getAnimations().map((a) => a.finished));
    return Math.round(
      knob.getBoundingClientRect().left - track.getBoundingClientRect().left,
    );
  }, labelText);
}

/** Whether a settings toggle currently reads as on (knob at the inline-end). */
async function knobIsOn(page: Page, labelText: string) {
  return page.evaluate((label) => {
    const row = Array.from(document.querySelectorAll('[role="switch"]')).find(
      (el) => el.textContent?.trim() === label,
    );
    const knob = row?.querySelector(".w-9")?.firstElementChild;
    return knob ? knob.className.includes("calc(") : null;
  }, labelText);
}

/**
 * Horizontal scale of the "View All" arrow on the Recent Transactions card:
 * 1 unmirrored, -1 mirrored. The `→` glyph does not bidi-mirror on its own,
 * so in Hebrew it pointed away from the reading direction until
 * `<ForwardArrow />` started flipping it under RTL.
 */
async function viewAllArrowScaleX(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const arrow = document.querySelector(
      '[data-card-id="recent"] a[href="/transactions"] span[aria-hidden="true"]',
    );
    if (!arrow) return null;
    // Tailwind 4's scale utilities set the individual `scale` property, not
    // `transform`, so that is the one to read.
    const { scale } = getComputedStyle(arrow);
    return scale === "none" ? 1 : Number(scale.split(" ")[0]);
  });
}

test.describe("logical inset utilities", () => {
  // Self-heal demo mode, matching the other read-only specs, so the spec is
  // order-independent. Demo Mode lives in the browser context's
  // localStorage, so it must be seeded per-test (each test gets a fresh
  // context) rather than once in beforeAll via a throwaway page — that page
  // is a different browser context from the one the test navigates in, so
  // anything set there never reaches the real test.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("sidebar footer spans the sidebar without overlapping the nav, and the settings toggle knob travels, in both directions", async ({
    page,
  }) => {
    // One cold load covers both directions: the Settings page's language
    // control flips the app live, with no reload.
    await navigateTo(page, "/");
    await expect(page.locator("aside")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    // --- "View All →" points the reading way (LTR: unmirrored) ---
    await expect.poll(() => viewAllArrowScaleX(page), { timeout: 30_000 }).toBe(1);

    // --- Sidebar footer stretches to the sidebar's full width (LTR) ---
    // With the dead class it shrink-wrapped to ~187px inside a 256px
    // sidebar, leaving the top border visibly short of the edge.
    const ltrWidths = await sidebarWidths(page);
    expect(ltrWidths).not.toBeNull();
    expect(ltrWidths!.footer).toBeGreaterThan(ltrWidths!.aside - 4);

    await page.locator('aside a[href="/settings"]').click();
    await expect(page.getByTestId("settings-alerts")).toBeVisible();

    // --- Toggle knob travels between states (LTR) ---
    // Budget Alerts defaults to on and persists to localStorage only, so
    // toggling it performs no backend write (this spec is read-only).
    const alertsRow = page.getByRole("switch", { name: "Budget alerts" });

    await expect(alertsRow).toBeChecked();
    const ltrOn = await settledKnobOffset(page, "Budget alerts");
    await alertsRow.click();
    // Confirm React actually re-rendered the off state before measuring, so a
    // knob that never moves fails on the offset assertion rather than here.
    await expect.poll(() => knobIsOn(page, "Budget alerts")).toBe(false);
    const ltrOff = await settledKnobOffset(page, "Budget alerts");

    expect(ltrOn).not.toBeNull();
    expect(ltrOff).not.toBeNull();
    // The bug pinned both states to offset 0 — the knob never moved.
    expect(Math.abs(ltrOn! - ltrOff!)).toBeGreaterThanOrEqual(8);
    // In LTR, "on" sits at the inline-end (right) side of the track.
    expect(ltrOn!).toBeGreaterThan(ltrOff!);

    // --- Flip to Hebrew and re-check, mirrored ---
    await page.getByRole("button", { name: "עברית", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const rtlOff = await settledKnobOffset(page, "התראות תקציב");
    await page.getByRole("switch", { name: "התראות תקציב" }).click();
    await expect.poll(() => knobIsOn(page, "התראות תקציב")).toBe(true);
    const rtlOn = await settledKnobOffset(page, "התראות תקציב");

    expect(rtlOn).not.toBeNull();
    expect(rtlOff).not.toBeNull();
    expect(Math.abs(rtlOn! - rtlOff!)).toBeGreaterThanOrEqual(8);
    // In RTL the inline axis flips: "on" sits at the left side of the track.
    expect(rtlOn!).toBeLessThan(rtlOff!);

    // --- Sidebar footer still spans the sidebar in RTL ---
    await page.locator('aside a[href="/"]').click();

    // --- …and "View All" is mirrored in RTL, so it still points the reading way ---
    await expect.poll(() => viewAllArrowScaleX(page), { timeout: 30_000 }).toBe(-1);

    const rtlWidths = await sidebarWidths(page);
    expect(rtlWidths).not.toBeNull();
    expect(rtlWidths!.footer).toBeGreaterThan(rtlWidths!.aside - 4);

    // --- A chart's scale stays beside its bars ---
    // In RTL the numbers used to grow the wrong way, over the first bar.
    await page.locator('aside a[href="/liabilities"]').click();
    const payments = page.getByTestId("debt-payments");
    await payments.scrollIntoViewIfNeeded();
    const firstBar = payments.locator(".recharts-bar-rectangle").first();
    await expect(firstBar).toBeVisible({ timeout: 30_000 });
    await expect(payments.locator(".recharts-yAxis-tick-labels text").first()).toBeVisible();
    const overlap = () =>
      payments.evaluate((card) => {
        const right = (el: Element) => el.getBoundingClientRect().right;
        const scale = [...card.querySelectorAll(".recharts-yAxis-tick-labels text")].map(right);
        const bars = [...card.querySelectorAll(".recharts-bar-rectangle")].map(
          (el) => el.getBoundingClientRect().left,
        );
        return Math.max(...scale) - Math.min(...bars);
      });
    await expect.poll(overlap).toBeLessThanOrEqual(0);

    // --- Short viewport: the footer never overlaps the nav ---
    // The footer used to be absolutely pinned to the bottom of an h-screen
    // sidebar, so on a short window (a laptop at 125% scaling) it painted
    // over the last nav links. The nav now scrolls in its own region.
    // Everything is read in one evaluate once animations settle: separate
    // boundingBox() calls can land on different frames of a layout change.
    await page.setViewportSize({ width: 1280, height: 480 });
    const geometry = await page.evaluate(async () => {
      const aside = document.querySelector("aside");
      const nav = aside?.querySelector("nav");
      const footer = aside?.querySelector('[data-testid="sidebar-footer"]');
      const lastLink = nav?.querySelector("a:last-of-type");
      if (!aside || !nav || !footer || !lastLink) return null;
      await Promise.all(aside.getAnimations({ subtree: true }).map((a) => a.finished));
      nav.scrollTop = nav.scrollHeight;
      return {
        viewport: window.innerHeight,
        navBottom: nav.getBoundingClientRect().bottom,
        footerTop: footer.getBoundingClientRect().top,
        footerBottom: footer.getBoundingClientRect().bottom,
        lastLinkBottom: lastLink.getBoundingClientRect().bottom,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry!.navBottom).toBeLessThanOrEqual(geometry!.footerTop + 1);
    expect(geometry!.footerBottom).toBeLessThanOrEqual(geometry!.viewport + 1);
    expect(geometry!.lastLinkBottom).toBeLessThanOrEqual(geometry!.footerTop + 1);
  });
});

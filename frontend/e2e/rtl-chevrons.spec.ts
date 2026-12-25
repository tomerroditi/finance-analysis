import { test, expect, type Page } from "@playwright/test";
import { enableDemoMode, navigateTo } from "./helpers";

test.describe("RTL chevrons", () => {
  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll. enableDemoMode's demo/prepare call is idempotent, so this
  // is still cheap and order-independent when sharded alongside mutating
  // specs.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  /**
   * Seed the i18n language into localStorage before the app boots, so a
   * single navigation lands directly in the right locale (the old
   * navigate → set language → navigate-again dance paid two page loads
   * per test).
   */
  async function setLanguage(page: Page, lang: "en" | "he") {
    await page.addInitScript((l) => localStorage.setItem("language", l), lang);
  }

  test("Hebrew pagination flips chevron icons and the next-page button advances", async ({
    page,
  }) => {
    await setLanguage(page, "he");
    await navigateTo(page, "/transactions");

    await expect(page.getByText(/עמוד\s+\d+\s+מתוך/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    const icons = await page.evaluate(() => {
      const pageSpan = Array.from(
        document.querySelectorAll("span.px-4.text-sm.whitespace-nowrap"),
      ).find((s) => /עמוד/.test(s.textContent ?? ""));
      if (!pageSpan) return null;
      const btns = Array.from(
        pageSpan.parentElement!.querySelectorAll("button"),
      );
      return btns.map((b) => {
        const svg = b.querySelector("svg");
        return svg ? (svg.getAttribute("class") ?? "") : "";
      });
    });

    expect(icons).not.toBeNull();
    expect(icons!).toHaveLength(4);
    expect(icons![0]).toContain("lucide-chevrons-right");
    expect(icons![1]).toContain("lucide-chevron-right");
    expect(icons![1]).not.toContain("lucide-chevrons");
    expect(icons![2]).toContain("lucide-chevron-left");
    expect(icons![2]).not.toContain("lucide-chevrons");
    expect(icons![3]).toContain("lucide-chevrons-left");

    // The next-page button (chevron-left in RTL) advances the page.
    await expect(page.getByText("עמוד 1 מתוך", { exact: false })).toBeVisible();
    const nextBtn = page
      .locator("span.px-4.text-sm.whitespace-nowrap", { hasText: /עמוד/ })
      .locator("..")
      .locator("button")
      .nth(2);
    await nextBtn.click();

    await expect(page.getByText("עמוד 2 מתוך", { exact: false })).toBeVisible();
  });

  test("English pagination still uses LTR chevrons", async ({ page }) => {
    await setLanguage(page, "en");
    await navigateTo(page, "/transactions");

    await expect(page.getByText(/Page\s+\d+\s+of/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    const icons = await page.evaluate(() => {
      const pageSpan = Array.from(
        document.querySelectorAll("span.px-4.text-sm.whitespace-nowrap"),
      ).find((s) => /Page/.test(s.textContent ?? ""));
      if (!pageSpan) return null;
      const btns = Array.from(
        pageSpan.parentElement!.querySelectorAll("button"),
      );
      return btns.map((b) => {
        const svg = b.querySelector("svg");
        return svg ? (svg.getAttribute("class") ?? "") : "";
      });
    });

    expect(icons).not.toBeNull();
    expect(icons!).toHaveLength(4);
    expect(icons![0]).toContain("lucide-chevrons-left");
    expect(icons![1]).toContain("lucide-chevron-left");
    expect(icons![1]).not.toContain("lucide-chevrons");
    expect(icons![2]).toContain("lucide-chevron-right");
    expect(icons![2]).not.toContain("lucide-chevrons");
    expect(icons![3]).toContain("lucide-chevrons-right");
  });

  test("the sidebar's fold button is named, and says whether it is open", async ({ page }) => {
    await setLanguage(page, "he");
    await navigateTo(page, "/categories");

    const sidebar = page.locator("aside");
    const collapse = sidebar.getByRole("button", { name: "כיווץ סרגל הצד" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
    await collapse.click();
    const expand = sidebar.getByRole("button", { name: "הרחבת סרגל הצד" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expand.click();
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
  });

  test("the transactions table lines up under its headers in Hebrew", async ({ page }) => {
    await setLanguage(page, "he");
    await navigateTo(page, "/transactions");
    await expect(page.getByTestId("tx-amount").first()).toBeVisible({ timeout: 30_000 });

    // Text columns start at the right; amounts keep their digits lined up at
    // the right edge too, and each header sits over its own column's text.
    const gaps = await page.evaluate(() => {
      const right = (el: Element) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().right;
      };
      const header = (name: string) =>
        [...document.querySelectorAll("thead th")].find((th) => th.textContent?.includes(name))!;
      const amounts = [...document.querySelectorAll('[data-testid="tx-amount"]')].map(right);
      const headerRight = (name: string) => right(header(name).querySelector("button")!);
      const description = [
        ...document.querySelectorAll('[data-testid="tx-description"]'),
      ].find((el) => el.scrollWidth <= el.clientWidth)!;
      return {
        spread: Math.max(...amounts) - Math.min(...amounts),
        header: Math.abs(headerRight("סכום") - amounts[0]),
        description: Math.abs(headerRight("תיאור") - right(description)),
      };
    });
    expect(gaps.spread).toBeLessThan(1);
    expect(gaps.header).toBeLessThan(2);
    expect(gaps.description).toBeLessThan(2);
  });

  test("dashboard monthly-budget month switcher flips chevrons in Hebrew", async ({
    page,
  }) => {
    await setLanguage(page, "he");
    await navigateTo(page, "/");

    const monthLabel = page.getByTestId("dashboard-budget-month");
    await expect(monthLabel).toBeVisible({ timeout: 30_000 });

    const icons = await page.evaluate(() => {
      const label = document.querySelector('[data-testid="dashboard-budget-month"]');
      if (!label || !label.parentElement) return null;
      return Array.from(label.parentElement.querySelectorAll("button")).map(
        (b) => b.querySelector("svg")?.getAttribute("class") ?? "",
      );
    });

    expect(icons).not.toBeNull();
    expect(icons!).toHaveLength(2);
    // Previous month button (DOM-first) sits visually on the right in RTL — chevron-right.
    expect(icons![0]).toContain("lucide-chevron-right");
    // Next month button sits visually on the left in RTL — chevron-left.
    expect(icons![1]).toContain("lucide-chevron-left");
  });

  test("DataSources connect-account flow flips proceed chevrons in Hebrew", async ({
    page,
  }) => {
    await setLanguage(page, "he");
    await navigateTo(page, "/data-sources");

    // `exact: true`: getByRole's name is a substring match by default, and
    // three labels share this prefix (connectAccount "חבר חשבון",
    // connectFirstAccount "חבר חשבון ראשון", connectNewAccount "חבר חשבון חדש").
    // Without exact matching, a transient second button (e.g. under CPU load in
    // the parallel harness) makes this resolve to 2 elements and fail strict mode.
    await page.getByRole("button", { name: "חבר חשבון", exact: true }).click();

    // The three service-type buttons each carry a "proceed forward" chevron at
    // the end of the row. (Each button also contains an unrelated category
    // icon — Landmark / CreditCard / Shield — so we must pick the chevron
    // specifically, not the first SVG.)
    const proceedIcons = await page.evaluate(() => {
      const labels = ["חשבון בנק", "כרטיס אשראי", "חיסכון פנסיוני"];
      return labels.map((label) => {
        const heading = Array.from(document.querySelectorAll("button p")).find(
          (p) => p.textContent?.trim() === label,
        );
        if (!heading) return null;
        const btn = heading.closest("button");
        if (!btn) return null;
        const chevron = btn.querySelector(
          "svg.lucide-chevron-left, svg.lucide-chevron-right",
        );
        return chevron?.getAttribute("class") ?? "";
      });
    });

    expect(proceedIcons).toHaveLength(3);
    for (const icon of proceedIcons) {
      expect(icon).not.toBeNull();
      expect(icon!).toContain("lucide-chevron-left");
    }
  });
});

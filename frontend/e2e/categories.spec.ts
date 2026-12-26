import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, expectPageTitle } from "./helpers";

/**
 * Categories page smoke + layout + detail-panel behavior.
 *
 * Every check here is a read-only interaction (opening/closing panels, no
 * writes), so the whole file runs as a single test on a single navigation —
 * the page load is the expensive step and it used to be paid once per
 * assertion group (6×).
 */
test.describe("Categories", () => {
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("list, layout, and category detail panels behave on one load", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await navigateTo(page, "/categories");
    await expectPageTitle(page, /Categories/);

    // --- Category list renders, including protected categories ---
    await expect(page.getByText("Food").first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Salary").first()).toBeVisible();
    await expect(page.getByText("Investments").first()).toBeVisible();

    // --- Layout: auto-tagging rules above the search row; add-category
    // beside the search box ---
    const rulesCard = page.getByRole("button", { name: /Auto-Tagging Rules/i });
    const searchBox = page.getByPlaceholder(/Search categories and tags/i);
    const addButton = page.getByRole("button", { name: /New Category/i });

    await expect(rulesCard).toBeVisible({ timeout: 10_000 });
    await expect(searchBox).toBeVisible();
    await expect(addButton).toBeVisible();

    const rulesBox = await rulesCard.boundingBox();
    const searchBoxBox = await searchBox.boundingBox();
    const addBox = await addButton.boundingBox();
    expect(rulesBox && searchBoxBox && addBox).toBeTruthy();

    // The auto-tagging rules card is at the top — above the search row.
    expect(rulesBox!.y + rulesBox!.height).toBeLessThanOrEqual(
      searchBoxBox!.y + 1,
    );

    // The search box and the add-category button share the same row (vertically aligned).
    const searchCenter = searchBoxBox!.y + searchBoxBox!.height / 2;
    const addCenter = addBox!.y + addBox!.height / 2;
    expect(Math.abs(searchCenter - addCenter)).toBeLessThan(
      searchBoxBox!.height,
    );

    // --- Auto-tagging rules modal groups rules by category, both alphabetical ---
    await rulesCard.click();
    const rulesDialog = page.getByRole("dialog", { name: /Auto-Tagging Rules/i });
    const ruleNames = rulesDialog.getByTestId("rule-group").locator("h3 bdi");
    await expect(ruleNames.first()).toBeVisible({ timeout: 10_000 });
    const names = await ruleNames.allTextContents();
    expect(names.length).toBeGreaterThan(1);
    expect(names).toEqual(
      [...names].sort((a, b) =>
        a.localeCompare(b, "en", { sensitivity: "base", numeric: true }),
      ),
    );
    // Each row says what its rule matches, and the search reads it too.
    const rows = rulesDialog.getByTestId("rule-card");
    await expect(rows.filter({ hasText: "Groceries" }).getByTestId("rule-summary")).toHaveText(
      "SHUFERSAL or RAMI LEVY",
    );
    await expect(rulesDialog).toBeFocused();
    const rulesSearch = rulesDialog.getByLabel("Search rules");
    await rulesSearch.fill("rami levy");
    await expect(rows).toHaveCount(1);
    await rulesSearch.fill("");
    // The dialog has the keyboard: focus moved into it (above), and Escape closes it.
    await page.keyboard.press("Escape");
    await expect(rulesDialog).toBeHidden({ timeout: 3_000 });

    // --- Non-protected category panel: delete button visible without hover ---
    const foodCard = page.locator('[data-testid="category-card-Food"]');
    await expect(foodCard).toBeVisible({ timeout: 10_000 });
    await foodCard.click();

    const panel = page.locator('[data-testid="category-panel"]');
    await expect(panel).toBeVisible({ timeout: 5_000 });

    // The delete button lives in the panel's danger zone, always visible (no hover needed).
    // Label comes from en.json: deleteCategory="Delete Category"
    const deleteBtn = panel.getByRole("button", { name: /delete category/i });
    await expect(deleteBtn).toBeVisible({ timeout: 5_000 });

    // Verify it is not hidden behind an opacity-0 ancestor. Polled: the panel
    // fades in, so its first frame is transparent.
    await expect
      .poll(
        () =>
          deleteBtn.evaluate((el) => {
            let node: Element | null = el;
            while (node) {
              if (parseFloat(getComputedStyle(node).opacity) === 0) return 0;
              node = node.parentElement;
            }
            return 1;
          }),
        { message: "Delete button must be visible without hover" },
      )
      .toBe(1);

    await panel.getByRole("button", { name: /^close$/i }).click();
    await expect(panel).toBeHidden({ timeout: 3_000 });

    // --- Protected category panel: disabled delete with a reason on hover ---
    const protectedCard = page.locator(
      '[data-testid="category-card-Investments"]',
    );
    await expect(protectedCard).toBeVisible({ timeout: 10_000 });
    await protectedCard.click();

    await expect(panel).toBeVisible({ timeout: 5_000 });

    // The delete button is rendered but disabled (not hidden).
    const protectedDeleteBtn = panel.getByRole("button", {
      name: /delete category/i,
    });
    await expect(protectedDeleteBtn).toBeVisible({ timeout: 5_000 });
    await expect(protectedDeleteBtn).toBeDisabled();

    // Hovering reveals the reason tooltip.
    const reason = panel.getByText(/cannot be deleted/i);
    const hiddenOpacity = await reason.evaluate(
      (el) => getComputedStyle(el.parentElement!).opacity,
    );
    expect(Number(hiddenOpacity)).toBe(0);

    await protectedDeleteBtn.hover();
    await expect
      .poll(async () =>
        reason.evaluate((el) => getComputedStyle(el.parentElement!).opacity),
      )
      .toBe("1");

    await panel.getByRole("button", { name: /^close$/i }).click();
    await expect(panel).toBeHidden({ timeout: 3_000 });

    // --- New category: busy until the server answers, and a refusal keeps
    // the dialog and the typed name (answered here, so nothing is written) ---
    let refuse: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      refuse = resolve;
    });
    await page.route("**/api/tagging/categories", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await held;
      await route.fulfill({ status: 500, json: { detail: "Internal server error" } });
    });
    await addButton.click();
    const newDialog = page.getByRole("dialog", { name: /Create New Category/i });
    const nameBox = newDialog.getByPlaceholder(/Category name/i);
    await nameBox.fill("Hobbies");
    const create = newDialog.getByRole("button", { name: "Create", exact: true });
    await create.click();
    await expect(create).toHaveAttribute("aria-busy", "true");
    refuse();
    await expect(page.getByRole("alert")).toContainText("undone");
    await expect(nameBox).toHaveValue("Hobbies");
    await expect(create).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(newDialog).toBeHidden();
  });

  // Separate test (not folded into the journey above) because it needs a
  // page.route() stub installed before the page boots. demo_setup's date
  // shift keeps categories.created_at pinned inside the six-month creation
  // grace on every prepare, so no demo category is ever old enough to be
  // classified unused — the stub is what makes this assertable.
  test("unused categories collapse into their own section", async ({ page }) => {
    await page.route("**/api/tagging/categories/usage", async (route) => {
      const response = await route.fetch();
      const usage = await response.json();
      const stubbed = Object.fromEntries(
        Object.keys(usage).map((name) => [
          name,
          name === "Wedding"
            ? { last_used: "2025-01-20", unused: true }
            : { last_used: "2026-08-01", unused: false },
        ]),
      );
      await route.fulfill({ json: stubbed });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await navigateTo(page, "/categories");

    const toggle = page.getByTestId("unused-categories-toggle");
    await expect(toggle).toBeVisible({ timeout: 10_000 });

    // --- Collapsed by default: the unused card is out of the main grid ---
    await expect(page.getByTestId("unused-categories-grid")).toBeHidden();
    await expect(page.getByTestId("category-card-Wedding")).toBeHidden();
    await expect(page.getByTestId("category-card-Food")).toBeVisible();

    // --- Expanding reveals the card ---
    await toggle.click();
    await expect(page.getByTestId("category-card-Wedding")).toBeVisible();

    // --- Searching an unused category auto-expands the section ---
    await toggle.click();
    await expect(page.getByTestId("category-card-Wedding")).toBeHidden();
    await page.getByPlaceholder(/Search categories and tags/i).fill("Wedding");
    await expect(page.getByTestId("category-card-Wedding")).toBeVisible();
  });
});

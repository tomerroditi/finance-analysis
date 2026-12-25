import { test, expect } from "@playwright/test";
import { enableDemoMode, expectPageTitle, resetDemoData } from "./helpers";

test.describe("Dashboard", () => {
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

  // The cold dashboard boot is the expensive step (~30 s of queued React
  // Query requests), so the page smoke and the inline tag-editor flow share
  // one navigation instead of paying it twice.
  test("KPIs, charts, budget section render; inline tag editor stages edits and commits on Done", async ({
    page,
  }) => {
    await page.goto("/");
    await expectPageTitle(page, /Dashboard/);

    // KPI cards should be visible
    await expect(page.getByText(/Net Worth/i).first()).toBeVisible();
    await expect(page.getByText(/Bank Balance/i).first()).toBeVisible();

    // --- Needs you: the waiting decisions sit right under the KPIs, each
    // handled without leaving the dashboard ---
    const needsYou = page.getByTestId("needs-you");
    await expect(needsYou).toBeVisible({ timeout: 45_000 });
    await expect(
      needsYou.getByTestId("needs-you-recurring").getByRole("link"),
    ).toHaveAttribute("href", "/?card=recurring");
    await expect(
      needsYou.getByTestId("needs-you-refunds").getByRole("button"),
    ).toBeVisible();

    // Chart containers render (Recharts renders into div.recharts-wrapper).
    // Every Recharts chart on the dashboard now sits below the fold and
    // mounts lazily — the card that used to draw one eagerly was "Income by
    // source", whose all-time donut moved inside the Income & Expenses card —
    // so the chart has to be scrolled to before it exists at all.
    const netWorthCard = page.locator('[data-card-id="net_worth"]');
    await expect(netWorthCard).toBeVisible({ timeout: 45_000 });
    await netWorthCard.scrollIntoViewIfNeeded();
    await expect(netWorthCard.locator(".recharts-wrapper").first()).toBeVisible({
      timeout: 45_000,
    });

    // Recent transactions feed. Cold-cache navigation queues ~30 React Query
    // requests behind the browser's HTTP/1.1 connection limit; the slowest
    // queries can take ~30 s to resolve. 45 s keeps the assertion robust.
    await expect(page.getByText(/Recent Transactions/i)).toBeVisible({
      timeout: 45_000,
    });

    // --- Every card names itself in one size, whichever card it is ---
    const titles = page.locator("[data-card-id] .type-card-title");
    await expect(titles.filter({ hasText: /^Net worth$/ })).toBeVisible();
    await expect(titles.filter({ hasText: /^Budget$/ })).toBeVisible();
    await expect(titles.filter({ hasText: /^Recent transactions$/ })).toBeVisible();
    const titleStyles = await titles.evaluateAll((els) =>
      els.map((el) => `${getComputedStyle(el).fontSize}/${getComputedStyle(el).fontWeight}`),
    );
    expect([...new Set(titleStyles)]).toEqual(["16px/700"]);

    // --- Budget card: four tabs, each rendering its own view ---
    // The section's "Budget" header is too generic to locate uniquely (the
    // sidebar nav link has the same text), so anchor on the tab labels, which
    // live only in BudgetSection.
    const budgetCard = page.locator('[data-card-id="budget"]');
    await budgetCard.scrollIntoViewIfNeeded();
    const overviewTab = budgetCard.getByRole("button", { name: /^Overview$/i });
    const monthlyTab = budgetCard.getByRole("button", { name: /Monthly Budget/i });
    const yearlyTab = budgetCard.getByRole("button", { name: /^Yearly$/i });
    const projectsTab = budgetCard.getByRole("button", { name: /Project Budgets/i });
    await expect(overviewTab).toBeVisible();
    await expect(monthlyTab).toBeVisible();
    await expect(yearlyTab).toBeVisible();
    await expect(projectsTab).toBeVisible();

    // Overview is the landing tab: the card opens on the commitment bar, which
    // spans all three budget kinds, rather than on one kind's ledger.
    await expect(overviewTab).toHaveAttribute("aria-pressed", "true");
    await expect(budgetCard.getByTestId("budget-commitment-bar")).toBeVisible({
      timeout: 20_000,
    });

    // Monthly shows the compact total bar, not a gauge.
    await monthlyTab.click();
    await expect(monthlyTab).toHaveAttribute("aria-pressed", "true");
    await expect(budgetCard.getByTestId("budget-total-bar")).toBeVisible({
      timeout: 20_000,
    });

    // The demo DB ships no yearly rules, so this tab renders its empty state:
    // assert on the year nav, which is present either way, rather than on the
    // rule grid, which only exists once rules do.
    await yearlyTab.click();
    await expect(yearlyTab).toHaveAttribute("aria-pressed", "true");
    await expect(
      budgetCard.getByText(String(new Date().getFullYear()), { exact: true }),
    ).toBeVisible({ timeout: 20_000 });

    await projectsTab.click();
    await expect(projectsTab).toHaveAttribute("aria-pressed", "true");
    await expect(budgetCard.getByTestId("budget-total-bar")).toBeVisible({
      timeout: 20_000,
    });

    // Back to monthly so the rest of the journey sees a single-kind ledger.
    await monthlyTab.click();
    await expect(budgetCard.getByTestId("budget-total-bar")).toBeVisible();

    // --- Refunds card: KPIs + open requests render from demo data ---
    const refundsCard = page.locator('[data-card-id="refunds"]');
    await refundsCard.scrollIntoViewIfNeeded();
    await expect(refundsCard.getByText("Owed back")).toBeVisible({
      timeout: 20_000,
    });
    await expect(refundsCard.getByText(/recovered/)).toBeVisible();
    // Demo data ships open (pending/partial) refunds, so the list renders,
    // with each remaining amount shown out of its expected total.
    await expect(refundsCard.getByText(/open requests/)).toBeVisible();
    await expect(
      refundsCard.getByTestId("card-refund-remaining").first(),
    ).toContainText("/");

    // --- Inline tag editor: stages edits, commits on Done ---
    const editButtons = page.getByRole("button", {
      name: /Edit category \/ tag/i,
    });
    await editButtons.first().waitFor();
    const targetRow = editButtons
      .first()
      .locator("xpath=ancestor::*[contains(@class,'cursor-pointer')][1]");
    const rowTextBefore = (await targetRow.textContent())?.trim() ?? "";
    await editButtons.first().click();

    const panel = page.locator("text=CATEGORY").locator("..").locator("..");
    await expect(panel).toBeVisible();

    const categorySelect = panel.getByRole("button").nth(0);
    const tagSelect = panel.getByRole("button").nth(1);
    const doneBtn = panel.getByRole("button", { name: /done/i });
    const initialCategory = (await categorySelect.textContent())?.trim() ?? "";

    // Pick a different category — staged, NOT committed yet.
    await categorySelect.click();
    const newCategory = page
      .getByRole("option")
      .filter({ hasNotText: new RegExp(`^${initialCategory}$`) })
      .first();
    const newCategoryName = (await newCategory.textContent())?.trim() ?? "";
    await newCategory.click();

    // Editor reflects the staged value, but the row underneath has not changed.
    await expect(panel).toBeVisible();
    await expect(categorySelect).toHaveText(new RegExp(newCategoryName));
    expect((await targetRow.textContent())?.trim()).toBe(rowTextBefore);

    // Pick a tag (also staged).
    await tagSelect.click();
    const tagOption = page.getByRole("option").first();
    const tagName = (await tagOption.textContent())?.trim() ?? "";
    if (tagName) await tagOption.click();

    // Done commits and closes the editor; row label now reflects the new
    // category/tag and the panel is gone.
    await doneBtn.click();
    await expect(panel).toBeHidden();
    if (tagName) {
      await expect(targetRow).toContainText(
        new RegExp(`${newCategoryName} / ${tagName}`),
      );
    }

    // --- Mobile width: the editor stacks its two selects instead of squeezing
    // them beside Done, and each select's label stays inside its own trigger.
    // A long category name (e.g. "Entertainment") used to spill past the
    // trigger's border and shove the chevron out of the control entirely. ---
    await page.setViewportSize({ width: 390, height: 844 });
    // Below `sm` the row's inline action buttons are replaced by a tap-to-open
    // card, so the row can no longer be anchored on its edit button.
    const recentCard = page.locator('[data-card-id="recent"]');
    await recentCard.locator("div.cursor-pointer").first().click();
    await recentCard.getByRole("button", { name: /^Tag$/ }).click();

    const mobilePanel = page.locator("text=CATEGORY").locator("..").locator("..");
    await expect(mobilePanel).toBeVisible();
    const mobileCategory = mobilePanel.getByRole("button").nth(0);
    const mobileTag = mobilePanel.getByRole("button").nth(1);

    const categoryBox = (await mobileCategory.boundingBox())!;
    const tagBox = (await mobileTag.boundingBox())!;
    // Stacked, not side by side.
    expect(tagBox.y).toBeGreaterThanOrEqual(categoryBox.y + categoryBox.height);

    for (const trigger of [mobileCategory, mobileTag]) {
      // Geometry alone can't prove the fix when the current value happens to
      // be short, so also assert the label is allowed to clip.
      await expect(trigger.locator("span").first()).toHaveCSS(
        "text-overflow",
        "ellipsis",
      );
      const triggerBox = (await trigger.boundingBox())!;
      const labelBox = (await trigger.locator("span").first().boundingBox())!;
      const chevronBox = (await trigger.locator("svg").first().boundingBox())!;
      for (const child of [labelBox, chevronBox]) {
        expect(child.x).toBeGreaterThanOrEqual(triggerBox.x - 1);
        expect(child.x + child.width).toBeLessThanOrEqual(
          triggerBox.x + triggerBox.width + 1,
        );
      }
    }

    await page.setViewportSize({ width: 1280, height: 720 });
  });

  // Every "Needs you" row is handled over the dashboard: none may navigate
  // to another page. Account sync state is stubbed — demo accounts never go
  // stale on their own.
  test("each Needs you row opens its dialog on the dashboard", async ({ page }) => {
    await page.route("**/api/scraping/last-scrapes", async (route) => {
      const response = await route.fetch();
      const scrapes = (await response.json()) as { last_scrape_date: string | null }[];
      await route.fulfill({
        response,
        json: scrapes.map((s, i) => ({
          ...s,
          last_scrape_date: i < 2 ? "2020-01-01T00:00:00" : new Date().toISOString(),
        })),
      });
    });
    // Held, so the account's row stays "syncing" while it is asserted.
    const started: unknown[] = [];
    await page.route("**/api/scraping/start", async (route) => {
      started.push(route.request().postDataJSON());
      await route.fulfill({ json: 987654 });
    });
    await page.route("**/api/budget/alerts**", async (route) => {
      await route.fulfill({
        json: {
          year: 2026,
          month: 1,
          alerts: [
            {
              rule_id: 1,
              name: "Eating out",
              category: "Food",
              tags: [],
              amount: 100,
              spent: 120,
              percentage: 1.2,
              severity: "critical",
            },
          ],
        },
      });
    });
    await page.goto("/");
    const needsYou = page.getByTestId("needs-you");
    const row = (id: string) => needsYou.getByTestId(`needs-you-${id}`).getByRole("button");

    // --- To categorize: the queue tags a row in place, and Back closes it ---
    await row("uncategorized").click({ timeout: 45_000 });
    const queue = page.getByTestId("tag-review-queue");
    await expect(queue.getByTestId("tag-review-current")).toBeVisible({ timeout: 45_000 });
    await expect(page).toHaveURL(/\/$/);
    const tagged = page.waitForResponse(
      (res) => res.request().method() === "PUT" && /\/transactions\/.+\/tag/.test(res.url()),
    );
    await queue.getByTestId("tag-review-suggestion").first().click();
    expect((await tagged).ok()).toBeTruthy();
    await expect(queue.getByText("1 categorized")).toBeVisible();
    await page.goBack();
    await expect(queue).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);

    // --- Refunds: the view, with its own link dialog on top ---
    await row("refunds").click();
    const refunds = page.getByTestId("refunds-dialog");
    await expect(refunds.getByTestId("refunds-summary")).toBeVisible();
    await refunds.getByRole("button", { name: "More actions" }).first().click();
    const closeItem = page.getByRole("menuitem", { name: /Close refund/ });
    await expect(closeItem).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(closeItem).toHaveCount(0);
    await expect(refunds).toBeVisible();
    await refunds.getByRole("button", { name: "More actions" }).first().click();
    await closeItem.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await refunds.getByRole("button", { name: "Link a refund" }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(refunds).toHaveCount(0);

    // --- Budgets: the alerts, whose share is a fraction on the wire ---
    await expect(needsYou.getByTestId("needs-you-budgets")).toContainText("120%");
    await row("budgets").click();
    await expect(page.getByRole("button", { name: "Open budget" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Open budget" })).toHaveCount(0);

    // --- Accounts out of date: one is synced from its row ---
    await row("sources").click();
    const sources = page.getByTestId("stale-source");
    await expect(sources).toHaveCount(2);
    await sources.first().getByRole("button", { name: "Sync now" }).click();
    await expect(sources.first().getByRole("button")).toBeDisabled();
    await expect(sources.last().getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(started).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("stale-sources-dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });
});

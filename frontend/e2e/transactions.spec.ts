import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, expectPageTitle, resetDemoData } from "./helpers";

test.describe("Transactions", () => {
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

  // Pure read-only assertions (table smoke, pagination, column sizing, eraser
  // alignment, service-tab + text-search filtering) against one rendered page
  // — a single navigation covers all of them.
  test("table, pagination, column sizing, eraser alignment, and filters on one load", async ({
    page,
  }) => {
    await navigateTo(page, "/transactions");
    await expectPageTitle(page, /Transactions/);

    // Transaction table has rows.
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });

    // Pagination summary renders.
    await expect(page.getByText(/Showing/i)).toBeVisible({ timeout: 10_000 });

    // --- Description column width regression ---
    // The table is `table-fixed` and every column except the description had
    // an explicit pixel width. With the old `min-w-[800px]` the fixed columns
    // consumed almost the whole table, collapsing the description column to
    // ~20px (≈3 characters). It now has a 150px width floor.
    const descHeader = page
      .locator("thead th")
      .filter({ hasText: /Description/i })
      .first();
    await expect(descHeader).toBeVisible();
    const headerBox = await descHeader.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.width).toBeGreaterThan(110);

    // Sanity-check a body cell in the same column matches the header width,
    // so the data cell isn't independently squeezed.
    const firstRow = rows.first();
    const descCell = firstRow.locator("td").nth(
      await descHeader.evaluate((th) => {
        // Column index of the description header among its sibling <th> cells.
        return Array.from(th.parentElement!.children).indexOf(th);
      }),
    );
    const cellBox = await descCell.boundingBox();
    expect(cellBox).not.toBeNull();
    expect(cellBox!.width).toBeGreaterThan(110);

    // --- Row actions: every row ends in one "More actions" button, and the
    // occasional actions sit behind it with their names — not as a strip of
    // look-alike icons. Escape closes the menu.
    await page.waitForLoadState("networkidle");
    const rowCount = await rows.count();
    await expect(
      page.locator('table tbody button[aria-label="More actions"]'),
    ).toHaveCount(rowCount);
    await expect(
      page.locator('table tbody button[aria-label="Clear category and tag"]'),
    ).toHaveCount(0);
    await rows.first().getByRole("button", { name: "More actions" }).click();
    const rowMenu = page.getByTestId("row-actions-menu");
    await expect(rowMenu.getByRole("menuitem")).toHaveText([
      "Clear category and tag",
      "Split transaction",
      "Add a note",
      /savings goal/i,
    ]);
    // The menu's rounded panel clips and its inner block scrolls: a scrollbar
    // on the rounded element itself would be painted over its corners.
    const menuBox = await rowMenu.evaluate((panel) => {
      const body = panel.firstElementChild as HTMLElement;
      return {
        panelOverflow: getComputedStyle(panel).overflowY,
        bodyOverflow: getComputedStyle(body).overflowY,
        bodyOverhang: body.getBoundingClientRect().right - panel.getBoundingClientRect().right,
      };
    });
    expect(menuBox.panelOverflow).toBe("hidden");
    expect(menuBox.bodyOverflow).toBe("auto");
    expect(menuBox.bodyOverhang).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(rowMenu).toHaveCount(0);

    // --- Service tabs narrow the one cached list, never download another ---
    const listRequests: string[] = [];
    const recordList = (req: { method(): string; url(): string }) => {
      if (req.method() === "GET" && /\/api\/transactions\/(\?|$)/.test(req.url())) {
        listRequests.push(req.url());
      }
    };
    page.on("request", recordList);
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await expect(rows.first()).toContainText(/hapoalim|main account/i);
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(rows.first()).toBeVisible();

    // --- Service tab + text search narrow the list together ---
    await page.getByRole("button", { name: /Credit Card/i }).click();
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });
    page.off("request", recordList);
    expect(listRequests).toEqual([]);

    // Type a query that matches a known demo merchant.
    await page.getByPlaceholder(/search descriptions/i).fill("PAZ");
    await page.waitForTimeout(500); // debounced filter

    // Every visible row must now mention PAZ (0 rows is acceptable on a
    // stale dataset; the assertion that matters is no unrelated rows).
    const visibleRowCount = await rows.count();
    for (let i = 0; i < visibleRowCount; i++) {
      const text = (await rows.nth(i).textContent())?.toUpperCase() ?? "";
      expect(text).toContain("PAZ");
    }

    // --- "Without Rule" filter ---
    // The demo's fuel rule matches every "PAZ" description, so narrowing the
    // PAZ results to rows no rule matches leaves nothing; clearing the search
    // brings back the credit-card rows the rules don't cover.
    const withoutRule = page.getByRole("checkbox", { name: "Without rule" });
    await expect(withoutRule).toBeEnabled();
    await withoutRule.check();
    await expect(page.getByText(/^0 of \d+ transactions$/)).toBeVisible();
    await page.getByPlaceholder(/search descriptions/i).fill("");
    await expect(rows.first()).toBeVisible();
    await expect(page.getByText(/^[1-9][\d,]* of \d+ transactions$/)).toBeVisible();
    await withoutRule.uncheck();
  });

  // Read-only like the journey above, which is at its size cap.
  test("columns sort from the keyboard, and a selection is only what the list shows", async ({
    page,
  }) => {
    await navigateTo(page, "/transactions");
    const rows = page.locator('[data-testid^="transaction-row-"]');
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });

    // --- A header is a button, and says which way its column is sorted ---
    const amount = page.getByRole("columnheader", { name: "Amount" });
    await expect(amount).toHaveAttribute("aria-sort", "none");
    await amount.getByRole("button").focus();
    await page.keyboard.press("Enter");
    await expect(amount).toHaveAttribute("aria-sort", "ascending");
    await page.keyboard.press("Enter");
    await expect(amount).toHaveAttribute("aria-sort", "descending");

    // --- Amounts end where their header's label ends, two decimals each ---
    const edge = await page.evaluate(() => {
      const right = (node: Node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().right;
      };
      const header = document.querySelector('th[aria-sort="descending"] span')!;
      const cells = [...document.querySelectorAll('[data-testid="tx-amount"]')].slice(0, 5);
      return {
        header: right(header),
        cells: cells.map((cell) => right(cell)),
        texts: cells.map((cell) => cell.firstChild!.textContent ?? ""),
      };
    });
    for (const x of edge.cells) expect(Math.abs(x - edge.header)).toBeLessThan(2);
    for (const text of edge.texts) expect(text).toMatch(/\.\d{2}\D*$/);

    // --- The page buttons have names ---
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Page\s+2\s+of/)).toBeVisible();
    await page.getByRole("button", { name: "First page" }).click();
    await expect(page.getByText(/Page\s+1\s+of/)).toBeVisible();

    // --- A ticked row the search hides leaves the bulk bar with nothing to
    // act on, and is still ticked once it shows again ---
    const bulkBar = page.locator("div.fixed", { hasText: "selected" });
    const search = page.getByPlaceholder(/search descriptions/i);
    await rows.first().getByRole("checkbox", { name: /^Select / }).check();
    await expect(bulkBar).toBeVisible();
    await search.fill("zzz-nothing");
    await expect(page.getByText("No matching transactions.")).toBeVisible();
    await expect(bulkBar).toHaveCount(0);
    await page.getByRole("cell").getByRole("button", { name: "Clear all filters" }).click();
    await expect(search).toHaveValue("");
    await expect(bulkBar).toBeVisible();

    // --- With one row ticked the header box takes the rest of the page, and
    // the next press gives it back ---
    const selectPage = page.getByRole("checkbox", { name: "Select all rows on this page" });
    const boxes = rows.getByRole("checkbox", { name: /^Select / });
    await expect(selectPage).not.toBeChecked();
    await selectPage.check();
    await expect(bulkBar).toContainText(`${await boxes.count()}selected`);
    await selectPage.uncheck();
    await expect(bulkBar).toHaveCount(0);
    await rows.first().getByRole("checkbox", { name: /^Select / }).check();
    await expect(bulkBar).toBeVisible();

    // --- Another account type is another list: nothing stays selected ---
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await expect(rows.first()).toBeVisible();
    await expect(bulkBar).toHaveCount(0);
    await page.getByRole("button", { name: "All", exact: true }).click();
    await expect(rows.first()).toBeVisible();
    await expect(bulkBar).toHaveCount(0);
  });

  test("per-row eraser clears category and tag from a transaction", async ({
    page,
  }) => {
    await navigateTo(page, "/transactions");

    // Wait for the table to populate
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });
    // From the second page, where the refetch every write brings must leave
    // the reader rather than turn back to the first.
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Page\s+2\s+of/)).toBeVisible();

    // A row with a tag shows it as "<category> / <tag>" in its category badge.
    const row = rows.filter({ has: page.locator('td span[title*=" / "]') }).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    const rowTestId = await row.getAttribute("data-testid");
    expect(rowTestId).toBeTruthy();

    // Clear lives in the row's "More actions" menu.
    await row.getByRole("button", { name: "More actions" }).click();
    const refetched = page.waitForResponse(
      (r) => /\/api\/transactions\/\?/.test(r.url()) && r.request().method() === "GET" && r.ok(),
    );
    await page.getByRole("menuitem", { name: "Clear category and tag" }).click();
    await refetched;

    // The same row, re-located by its stable data-testid, now has nothing to
    // clear: its badge reads "-" and the menu entry is disabled.
    const updatedRow = page.locator(`[data-testid="${rowTestId}"]`);
    await expect(updatedRow.locator('td span[title="-"]')).toBeVisible();
    await updatedRow.getByRole("button", { name: "More actions" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Clear category and tag" }),
    ).toBeDisabled();
    await expect(page.getByText(/Page\s+2\s+of/)).toBeVisible();
  });

  test("a bulk retag shows on the row before the list is fetched again", async ({ page }) => {
    await navigateTo(page, "/transactions");
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });
    const row = rows.filter({ hasNotText: "Entertainment" }).first();
    const rowId = await row.getAttribute("data-testid");
    const target = page.locator(`[data-testid="${rowId}"]`);

    // Hold every refetch of the list: whatever the row shows now came from
    // the write's own patch, not from the server.
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/api\/transactions\/\?/, async (route) => {
      await held;
      // A held refetch may have been cancelled by a later write, or the
      // route removed below, by the time it is released — then there is
      // nothing left to continue.
      await route.continue().catch(() => undefined);
    });

    await target.locator('input[type="checkbox"]').check();
    const bulkBar = page.locator("div.fixed", { hasText: "selected" });
    await bulkBar.locator("button", { hasText: /^Category$/ }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Entertainment", exact: true }).click();
    await bulkBar.locator("button", { hasText: /^Tag$/ }).click();
    await page.getByRole("listbox").getByRole("option").first().click();
    const written = page.waitForResponse((r) => r.url().includes("/transactions/bulk-tag") && r.ok());
    await bulkBar.locator("button:has(svg.lucide-circle-check), button:has(svg.lucide-check-circle)").last().click();

    await expect(target).toContainText("Entertainment", { timeout: 3_000 });
    await written;
    release();
    await page.unroute(/\/api\/transactions\/\?/);
    await expect(target).toContainText("Entertainment");

    // --- A category picked alone does not keep the old category's tag ---
    await expect(bulkBar).toHaveCount(0);
    await target.locator('input[type="checkbox"]').check();
    await bulkBar.locator("button", { hasText: /^Category$/ }).click();
    await page.getByRole("listbox").getByRole("option", { name: "Food", exact: true }).click();
    await bulkBar.getByTitle("Apply changes").click();
    await expect(target.locator('td span[title="Food"]')).toBeVisible();
  });

  test("bulk eraser clears category and tag from selected transactions", async ({
    page,
  }) => {
    await navigateTo(page, "/transactions");

    // Wait for the table to populate.
    const rows = page.locator("table tbody tr");
    await expect(rows.first()).toBeVisible({ timeout: 10_000 });

    // Rows with a tag show it as "<category> / <tag>" in the category badge.
    // We need at least two such rows.
    const candidateRows = page
      .locator("table tbody tr")
      .filter({ has: page.locator('td span[title*=" / "]') });

    const firstRow = candidateRows.nth(0);
    const secondRow = candidateRows.nth(1);

    await expect(firstRow).toBeVisible({ timeout: 10_000 });
    await expect(secondRow).toBeVisible({ timeout: 10_000 });

    // Capture stable data-testid for both rows so we can re-locate them after
    // the query invalidation triggers a re-render.
    const firstRowId = await firstRow.getAttribute("data-testid");
    const secondRowId = await secondRow.getAttribute("data-testid");
    expect(firstRowId).toBeTruthy();
    expect(secondRowId).toBeTruthy();

    // Select both rows via their checkboxes. Checkboxes are hidden on mobile
    // (hidden md:table-cell) but Playwright uses the default desktop viewport
    // (1280 × 720), so the checkboxes are reachable.
    await firstRow.locator('input[type="checkbox"]').check();
    await secondRow.locator('input[type="checkbox"]').check();

    // BulkActionsBar appears as a fixed div at the bottom. The bulk eraser
    // button lives inside that bar — outside the <table> — and shares the
    // aria-label "Clear category and tag".
    // We target it by scoping to the bar's container div (identified by its
    // unique fixed-position styling class).
    const bulkBar = page
      .locator("div.fixed.bottom-4, div.fixed.md\\:bottom-8")
      .last();
    const bulkEraser = bulkBar.getByRole("button", {
      name: /clear category and tag/i,
    });
    await expect(bulkEraser).toBeVisible({ timeout: 5_000 });
    await bulkEraser.click();

    // A confirmation dialog opens (rendered by DialogContext / useConfirm).
    // The confirm button is labeled with transactions.clearConfirm.confirm = "Clear".
    const confirmButton = page.getByRole("button", { name: /^clear$/i }).last();
    await expect(confirmButton).toBeVisible({ timeout: 5_000 });
    await confirmButton.click();

    // The global MutationCache.onSuccess debounced invalidator fires ~200 ms
    // after the mutation succeeds, then React Query refetches the transactions.
    // Wait for the network to settle so the re-render completes.

    // Both rows' badges now read "-": the category and tag were cleared.
    await expect(
      page.locator(`[data-testid="${firstRowId}"]`).locator('td span[title="-"]'),
    ).toBeVisible();
    await expect(
      page.locator(`[data-testid="${secondRowId}"]`).locator('td span[title="-"]'),
    ).toBeVisible();
  });

  test("bulk-edit category dropdown does not scroll when hovering visible options", async ({
    page,
  }) => {
    // Regression: hovering options used to call scrollIntoView on every
    // mouseenter, which fed back on itself — items shifted under the cursor,
    // a new mouseenter fired, the list scrolled again, and so on until it
    // bottomed out.
    await navigateTo(page, "/transactions");
    await expect(page.locator("table tbody tr").first()).toBeVisible({
      timeout: 10_000,
    });

    // Select 3 transactions to surface the BulkActionsBar.
    const checkboxes = page.locator("table tbody tr input[type='checkbox']");
    for (let i = 0; i < 3; i++) {
      await checkboxes.nth(i).check();
    }

    // Open the bulk Category dropdown. Scoped to the bar: the table's Category
    // header is a sort button of the same name. Exact, because the bar's own
    // eraser ("Clear category and tag") contains the word too.
    await page
      .getByTestId("bulk-actions-bar")
      .getByRole("button", { name: "Category", exact: true })
      .click();
    const listbox = page.getByRole("listbox");
    await expect(listbox).toBeVisible();

    // Find the visible options inside the listbox.
    const visibleOptions = await page.evaluate(() => {
      const lb = document.querySelector('[role="listbox"]') as HTMLElement;
      if (!lb) return [];
      const rect = lb.getBoundingClientRect();
      return Array.from(lb.querySelectorAll('[role="option"]'))
        .map((el) => {
          const r = (el as HTMLElement).getBoundingClientRect();
          const fullyVisible = r.top >= rect.top && r.bottom <= rect.bottom;
          return { name: (el.textContent || "").trim(), fullyVisible };
        })
        .filter((o) => o.fullyVisible);
    });
    expect(visibleOptions.length).toBeGreaterThanOrEqual(3);

    const scrollTopBefore = await listbox.evaluate((el) => el.scrollTop);

    // Hover several fully-visible options. Each hover sets highlightIndex
    // via onMouseEnter; if the regression returns the listbox will scroll.
    for (const opt of visibleOptions.slice(0, 3)) {
      await page.getByRole("option", { name: opt.name, exact: true }).hover();
    }

    const scrollTopAfter = await listbox.evaluate((el) => el.scrollTop);
    expect(scrollTopAfter).toBe(scrollTopBefore);
  });
});

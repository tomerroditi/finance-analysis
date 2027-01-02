import { test, expect } from "@playwright/test";
import {
  confirmAllRecurring,
  enableDemoMode,
  navigateTo,
  expectPageTitle,
  resetDemoData,
} from "./helpers";

test.describe("Budget", () => {
  test.beforeAll(async () => {
    await resetDemoData();
    // The Overview's fixed and committed segments count *confirmed* recurring
    // charges only, and the reset above clears every verdict — so put the demo
    // data's subscriptions through the gate before asserting the month splits
    // four ways.
    await confirmAllRecurring();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  // Every check here is a read-only interaction (tab switches, month
  // navigation, collapse/expand toggles), so they run as one journey on a
  // single navigation — the /budget cold load is the expensive step and it
  // used to be paid once per assertion group (8×).
  test("tabs, month navigation, month strip, card toggles, and projects jump on one load", async ({
    page,
  }) => {
    await navigateTo(page, "/budget");
    await expectPageTitle(page, /Budget/);

    // Overview is the landing tab; this flow needs the monthly ledger.
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    await expect(page.getByTestId("budget-status-band")).toBeVisible({
      timeout: 30_000,
    });

    // --- The page fills the content column on wide screens ---
    // It used to sit in a `max-w-7xl` box, leaving wide empty margins on
    // either side that no other page has.
    await page.setViewportSize({ width: 1920, height: 1000 });
    const pageWidths = await page.getByTestId("budget-page").evaluate((el) => ({
      page: el.getBoundingClientRect().width,
      column: (el.parentElement as HTMLElement).clientWidth,
    }));
    expect(pageWidths.page).toBeGreaterThan(1400);
    expect(pageWidths.column - pageWidths.page).toBeLessThan(80);

    // --- Both tabs visible ---
    await expect(page.getByText(/Monthly Budget/i)).toBeVisible();
    await expect(page.getByText(/Project Budgets/i)).toBeVisible();

    // --- Tab switching: Projects hides the month header, Monthly restores it ---
    // The tab strip stays put across the switch: a selected project's actions
    // wrap the bar onto a second line, and the strip used to centre itself in
    // the taller bar and drop down.
    const stripBefore = await page.getByTestId("budget-tab-strip").boundingBox();
    await page.getByText(/Project Budgets/i).click();
    await expect(
      page.getByRole("button", { name: "Previous" }).first(),
    ).toBeHidden();
    await expect(page.getByTestId("project-delete")).toBeVisible();
    const stripAfter = await page.getByTestId("budget-tab-strip").boundingBox();
    expect(Math.abs(stripAfter!.y - stripBefore!.y)).toBeLessThan(2);
    expect(Math.abs(stripAfter!.x - stripBefore!.x)).toBeLessThan(2);

    await page.getByText(/Monthly Budget/i).click();
    const prevMonth = page.getByRole("button", { name: "Previous" }).first();
    const nextMonth = page.getByRole("button", { name: "Next" }).first();
    await expect(prevMonth).toBeVisible();

    // --- Month navigation ---
    const monthLabel = page
      .locator("h2")
      .filter({ hasText: /\w+ \d{4}/ })
      .first();
    const initialMonth = await monthLabel.textContent();

    await prevMonth.click();
    await expect(monthLabel).not.toHaveText(initialMonth ?? "");

    await nextMonth.click();
    await expect(monthLabel).toHaveText(initialMonth ?? "");

    // A month column in the band opens that month, and the strip follows.
    const stripColumns = page.getByTestId("month-trend-strip").getByRole("button");
    await expect(stripColumns.nth(1)).toBeVisible({ timeout: 30_000 });
    const currentIndex = await stripColumns.evaluateAll((cols) =>
      cols.findIndex((col) => col.getAttribute("aria-current") === "date"),
    );
    expect(currentIndex).toBeGreaterThan(0);
    await stripColumns.nth(currentIndex - 1).click();
    await expect(monthLabel).not.toHaveText(initialMonth ?? "");
    await expect(stripColumns.nth(currentIndex - 1)).toHaveAttribute("aria-current", "date");
    await nextMonth.click();
    await expect(monthLabel).toHaveText(initialMonth ?? "");

    // --- A month before any budget, opened in Demo Mode: its empty state
    // offers to add a rule, not to "try demo mode" — that's where we are ---
    await stripColumns.first().click();
    await expect(page.getByText("No budgets configured")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add rule" }).last()).toBeVisible();
    await expect(page.getByRole("button", { name: /Try demo mode/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Today" }).click();
    await expect(monthLabel).toHaveText(initialMonth ?? "");

    // --- The band carries the cap, days left and the month strip. No
    // over-budget count (the rows' own colours say it), no per-row sparkline,
    // and no "Biggest overspend" — sorted by % used, the list puts it first.
    const band = page.getByTestId("budget-status-band");
    await expect(band).toBeVisible();
    await expect(band.getByText(/Budget vs Actual/i)).toBeVisible();
    await expect(band.getByText(/Biggest overspend/i)).toHaveCount(0);
    await expect(band.getByText(/^Over budget$/i)).toHaveCount(0);
    await expect(page.getByTestId("rule-sparkline")).toHaveCount(0);

    // --- Days left rides the figures line; under the bar, the remaining /
    // over line reads like a rule card's, with the edit pencil at its end ---
    const bar = band.getByTestId("budget-total-bar");
    const daysLeft = bar.getByTestId("days-left");
    // The same count the Overview shows and divides its per-day figures by:
    // the days after today.
    const today = new Date();
    const daysAfterToday =
      new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
    await expect(daysLeft).toHaveText(
      daysAfterToday === 0
        ? "Last day of the month"
        : `${daysAfterToday} ${daysAfterToday === 1 ? "day" : "days"} left`,
    );
    const remainingLine = bar.getByTestId("budget-total-remaining");
    await expect(remainingLine).toHaveText(/(remaining|over)$/);
    const editTotal = bar.getByTestId("edit-total-budget");
    const remainingBox = (await remainingLine.boundingBox())!;
    const editBox = (await editTotal.boundingBox())!;
    const fillBox = (await bar.getByTestId("budget-total-bar-fill").boundingBox())!;
    expect(remainingBox.y).toBeGreaterThan(fillBox.y);
    expect(Math.abs(remainingBox.y + remainingBox.height / 2 - (editBox.y + editBox.height / 2))).toBeLessThan(8);
    expect(editBox.x).toBeGreaterThan(remainingBox.x + remainingBox.width);
    expect((await daysLeft.boundingBox())!.y).toBeLessThan(fillBox.y);

    // --- Budget vs actual: one column per month, the viewed one current ---
    const monthStrip = band.getByTestId("month-trend-strip");
    const monthColumns = monthStrip.getByRole("button");
    await expect(monthColumns.first()).toBeVisible();
    expect(await monthColumns.count()).toBeGreaterThan(1);
    const viewedColumn = monthStrip.locator('[aria-current="date"]');
    await expect(viewedColumn).toHaveCount(1);
    // Its accessible name carries the figures, so the bar is not colour alone.
    await expect(viewedColumn).toHaveAttribute("aria-label", /spent of/);
    // One budget mark per budgeted month, and none clipped to the top: the
    // scale always clears the highest budget.
    await expect(monthStrip.getByTestId("month-budget-mark").first()).toBeVisible();

    // --- Sorting the rule cards ---
    const ruleNames = async () =>
      (
        await page
          .locator("button[aria-expanded]")
          .filter({ has: page.getByTestId("ledger-figures") })
          .locator("span.md\\:hidden span.truncate")
          .allTextContents()
      ).filter((name) => name !== "Other Expenses");
    const sort = page.getByTestId("rule-sort");
    // The sort card spans the ledger like the rule cards under it, its label
    // inside it — not a small box parked at the end of an empty row.
    const sortBox = (await sort.boundingBox())!;
    const firstRuleCard = (await page
      .locator("button[aria-expanded]")
      .filter({ has: page.getByTestId("ledger-figures") })
      .first()
      .locator("xpath=../..")
      .boundingBox())!;
    expect(Math.abs(sortBox.width - firstRuleCard.width)).toBeLessThan(2);
    await expect(sort.getByText(/^Sort$/i)).toBeVisible();
    await sort.getByRole("button", { name: "A–Z" }).click();
    await expect(sort.getByRole("button", { name: "A–Z" })).toHaveAttribute("aria-pressed", "true");
    const alphabetical = await ruleNames();
    expect(alphabetical.length).toBeGreaterThan(1);
    expect(alphabetical).toEqual([...alphabetical].sort((a, b) => a.localeCompare(b)));
    await sort.getByRole("button", { name: "% used" }).click();
    await expect(sort.getByRole("button", { name: "% used" })).toHaveAttribute("aria-pressed", "true");
    const percents = (
      await page
        .locator("button[aria-expanded]")
        .filter({ has: page.getByTestId("ledger-figures") })
        .filter({ hasNotText: "Other Expenses" })
        .getByTestId("ledger-percent")
        .filter({ visible: true })
        .allTextContents()
    )
      .map((text) => Number(text.replace(/[^\d]/g, "")));
    expect(percents).toEqual([...percents].sort((a, b) => b - a));

    // --- The rule list is always shown; the band's label is no longer a toggle ---
    await expect(
      page.getByRole("button", { name: /^\s*Total Budget\s*$/i }),
    ).toHaveCount(0);
    await expect(band.getByText(/Total Budget/i).first()).toBeVisible();

    // "View month transactions" rides on the band's heading line and reveals
    // the month's transactions under the card.
    const viewMonth = page.getByRole("button", {
      name: /View month transactions/i,
    });
    if (
      await viewMonth
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await viewMonth.first().click();
      await expect(
        page.getByRole("button", { name: /Hide Transactions/i }).first(),
      ).toBeVisible();

      // --- The list is the dashboard's feed, not a paginated table: rows
      //     grouped by date in a capped region that scrolls in place ---
      const monthFeed = page.locator("[data-scroll-root]").filter({ visible: true }).first();
      await expect(monthFeed.getByTestId("recent-tx-row").first()).toBeVisible();
      await expect(monthFeed.getByTestId("recent-tx-date").first()).toBeVisible();
      // A split's parent counts for nothing in a month's pool, so there is no
      // control offering to list it here.
      await expect(page.getByRole("button", { name: "Show split parents" })).toHaveCount(0);
      if ((await monthFeed.getByTestId("recent-tx-row").count()) >= 20) {
        await expect(monthFeed).toHaveCSS("overflow-y", /^(auto|scroll)$/);
      }
    }

    // --- Pending Refunds section collapses from its header ---
    const refundsHeader = page.getByRole("button", {
      name: /Pending Refunds/i,
    });
    if (
      await refundsHeader
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      await refundsHeader.first().click();
      await page.waitForTimeout(300);
      await refundsHeader.first().click();
      await page.waitForTimeout(300);
      await expect(refundsHeader.first()).toBeVisible();
    }

    // --- Rule rows carry no chevron; the row itself is the toggle ---
    // The trailing chevron was a decorative <span>, not a control: it could
    // not be clicked and only restated what clicking the row already does,
    // so it took a column for nothing. Assert both halves — the icon is
    // gone, and the row still expands and collapses on click.
    const ruleRow = page
      .locator("button[aria-expanded]")
      .filter({ has: page.getByTestId("ledger-figures") })
      .first();
    await expect(ruleRow).toBeVisible();
    await expect(
      ruleRow
        .locator("xpath=..")
        .locator("svg.lucide-chevron-down, svg.lucide-chevron-up"),
    ).toHaveCount(0);
    await expect(ruleRow).toHaveAttribute("aria-expanded", "false");
    await ruleRow.click();
    await expect(ruleRow).toHaveAttribute("aria-expanded", "true");
    await ruleRow.click();
    await expect(ruleRow).toHaveAttribute("aria-expanded", "false");

    // --- "Other Expenses" splits by category on demand ---
    // The catch-all's first action slot toggles a per-category breakdown;
    // each category row expands to just its own transactions. The row renders
    // its actions twice (desktop inline, mobile row), so take the visible one.
    // Read on last month: in its first days a month may have no such spending.
    await prevMonth.click();
    await expect(monthLabel).not.toHaveText(initialMonth ?? "");
    const breakdownToggle = page
      .getByTestId("other-expenses-breakdown-toggle")
      .locator("visible=true");
    await expect(breakdownToggle).toBeVisible();
    await expect(breakdownToggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("other-expenses-breakdown")).toHaveCount(0);
    await breakdownToggle.click();
    await expect(breakdownToggle).toHaveAttribute("aria-pressed", "true");
    const categoryRows = page.getByTestId("other-expenses-category");
    await expect(categoryRows.first()).toBeVisible();
    const firstCategory = categoryRows.first().locator("button[aria-expanded]").first();
    await firstCategory.click();
    await expect(firstCategory).toHaveAttribute("aria-expanded", "true");
    await expect(categoryRows.first().getByTestId("budget-tx-list")).toBeVisible();
    await firstCategory.click();
    await expect(categoryRows.first().getByTestId("budget-tx-list")).toHaveCount(0);
    await breakdownToggle.click();
    await expect(page.getByTestId("other-expenses-breakdown")).toHaveCount(0);
    await nextMonth.click();
    await expect(monthLabel).toHaveText(initialMonth ?? "");

    await page.getByRole("button", { name: /^Yearly$/i }).click();
    const yearlySpark = page.getByTestId("rule-sparkline").first();
    if (await yearlySpark.isVisible().catch(() => false)) {
      await expect(yearlySpark.locator("polyline")).toHaveCount(1);
      await expect(yearlySpark.locator("rect")).toHaveCount(0);
    }
    // Same rows, same component — the yearly tab is chevron-free too.
    await expect(
      page
        .locator("button[aria-expanded]")
        .filter({ has: page.getByTestId("ledger-figures") })
        .first()
        .locator("xpath=..")
        .locator("svg.lucide-chevron-down, svg.lucide-chevron-up"),
    ).toHaveCount(0);
    await page.getByText(/Monthly Budget/i).click();
    await expect(prevMonth).toBeVisible();

    // --- 'View all projects' jumps to the Projects tab ---
    const viewAll = page.getByRole("button", { name: /View all projects/i });
    if (await viewAll.isVisible().catch(() => false)) {
      await viewAll.click();
      await page.waitForTimeout(400);
      // Projects tab content: the project selector label appears.
      await expect(page.getByText(/Select Project/i).first()).toBeVisible();
    }

    // --- Project rows carry no tag sub-label ---
    // A project rule always covers exactly one tag, so the sub-label only
    // repeated the rule name back at the reader (in all-caps, which hid the
    // case difference that let duplicate rules look identical).
    await page.getByText(/Project Budgets/i).click();
    const projectRows = page.getByTestId("ledger-figures");
    await expect(projectRows.first()).toBeVisible();
    await expect(page.getByTestId("ledger-sublabel")).toHaveCount(0);

    // --- Showing split parents keeps the project up while it is asked again ---
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const withParents = /\/api\/budget\/projects\/.*include_split_parents=true/;
    await page.route(withParents, async (route) => {
      await held;
      await route.continue();
    });
    const splitParents = page.getByRole("button", { name: "Show split parents" });
    await projectRows.first().click();
    const asked = page.waitForRequest(withParents);
    await splitParents.first().click();
    await asked;
    await expect(splitParents.first()).toHaveAttribute("aria-pressed", "true");
    await expect(projectRows.first()).toBeVisible();
    answer();
    await expect(projectRows.first()).toBeVisible();
  });

  // Its own test because the assertion is about layout at a mobile width.
  // The tab bar previously used `flex-1` + `whitespace-nowrap`, so the three
  // tabs could not shrink below their text and pushed the document 53px past
  // the viewport — the whole page scrolled sideways on a phone.
  test("overview tab: the month splits four ways, and a long rule's standing never moves with the month", async ({
    page,
  }) => {
    await navigateTo(page, "/budget");
    await page.getByRole("button", { name: "Overview" }).first().click();

    // --- The month is decomposed, not paced ---
    const bar = page.getByTestId("budget-commitment-bar").first();
    await expect(bar).toBeVisible();
    // A live month owes money it has not yet spent, so all four parts exist.
    // Attached, not visible: a segment's width is its shekels, and early in a
    // month (the 1st, before any recurring charge lands) "fixed, charged" is
    // 0 ₪ and draws no width at all — that is the bar being right, not missing.
    for (const key of ["fixed", "variable", "committed", "free"]) {
      await expect(page.getByTestId(`commitment-segment-${key}`).first()).toBeAttached();
    }
    // Both fixed parts are named as one pair: what was charged, what is still to come.
    await expect(bar.getByText("Bills paid")).toBeVisible();
    await expect(bar.getByText("Bills still due")).toBeVisible();

    // --- One answer leads the page, what has happened, not a forecast ---
    await expect(page.getByTestId("overview-headline")).toHaveText(/₪/);

    // --- Three pools, stated as three pools, under the month's true total ---
    await expect(page.getByTestId("budget-across-all-three")).toBeVisible();
    await expect(page.getByTestId("overview-total-out")).toHaveText(/₪/);
    await expect(page.getByTestId("overview-pool-monthly")).toBeVisible();

    // --- The attention header counts exactly the rows listed under it ---
    const attention = page.getByTestId("overview-attention");
    await expect(attention).toBeVisible();
    // The monthly rules join the list once the month's analysis is in.
    await expect(attention.getByTestId("loading-spinner")).toHaveCount(0);
    const attentionRows = await attention.getByTestId("overview-attention-row").count();
    if (attentionRows > 0) {
      const counted = (await attention.getByTestId("overview-attention-summary").innerText())
        .match(/\d+/g)!
        .reduce((sum, n) => sum + Number(n), 0);
      expect(counted).toBe(attentionRows);
    }

    // --- Bookkeeping rows lead to where they are fixed ---
    const uncategorized = page.getByTestId("overview-tidy-uncategorized");
    if (await uncategorized.count()) {
      await expect(uncategorized).toHaveAttribute("href", "/transactions?untagged=1");
    }

    // --- The trend is a readable chart: twelve labelled months, values on hover ---
    const trendBars = page.getByTestId("budget-trend-chart").locator(".recharts-bar-rectangle");
    await expect(trendBars).toHaveCount(12);
    await trendBars.last().hover();
    await expect(page.getByTestId("budget-trend-tooltip")).toContainText(/Spent/);

    // --- Long rules carry both figures, under separate headings ---
    const rows = page.getByTestId("long-rule-row");
    await expect(rows.first()).toBeVisible();
    const liveStanding = await page
      .getByTestId("long-rule-standing")
      .first()
      .textContent();
    const liveContribution = await page
      .getByTestId("long-rule-contribution")
      .first()
      .textContent();

    // --- Stepping back closes the month: nothing is still committed ---
    await page.getByRole("button", { name: /previous/i }).first().click();
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("commitment-segment-committed")).toHaveCount(0);

    // --- ...but the rule's standing is a fact about today, so it must not
    // move with the month. Only the contribution is scoped to the month. This
    // is the whole reason the card shows two columns. ---
    const pastStanding = await page
      .getByTestId("long-rule-standing")
      .first()
      .textContent();
    const pastContribution = await page
      .getByTestId("long-rule-contribution")
      .first()
      .textContent();
    expect(pastStanding).toBe(liveStanding);
    expect(pastContribution).not.toBe(liveContribution);

    // --- A settled month reads as closed, not as money still free to spend ---
    await expect(page.getByTestId("overview-hero")).toContainText(/closed/i);
    await expect(bar.getByText("Free to spend")).toHaveCount(0);

    // --- Clicking a month's bar opens that month ---
    const period = page.locator("h2").filter({ hasText: /\d{4}/ }).first();
    const before = await period.textContent();
    await trendBars.first().click();
    await expect(period).not.toHaveText(before!);

    // --- Every row is a way in: a long rule opens its own tab... ---
    const firstRule = rows.first();
    const isProject = /project/i.test((await firstRule.textContent()) ?? "");
    await firstRule.click();
    await expect(
      page.getByRole("button", { name: isProject ? "Project budgets" : "Yearly" }).first(),
    ).toHaveAttribute("aria-pressed", "true");

    // --- ...and a rule that needs attention opens the tab it lives on ---
    await page.getByRole("button", { name: "Overview" }).first().click();
    const firstAttention = page.getByTestId("overview-attention-row").first();
    await expect(page.getByTestId("overview-attention")).toBeVisible();
    if (await firstAttention.count()) {
      await firstAttention.click();
      await expect(page.getByTestId("budget-tab-strip").locator('[aria-pressed="true"]')).not.toHaveText(
        "Overview",
      );
    }

    // --- "Review" lands on the dashboard's recurring card, not just the dashboard ---
    await navigateTo(page, "/budget");
    const nudge = page.getByTestId("overview-recurring-nudge");
    await expect(page.getByTestId("overview-hero")).toBeVisible();
    if (await nudge.count()) {
      await nudge.click();
      const recurringCard = page.locator('[data-card-id="recurring"]');
      await expect(recurringCard).toBeInViewport({ timeout: 15_000 });
      await expect(page).toHaveURL(/\/$/);
      // It stays there once the cards above have finished loading.
      await page.waitForLoadState("networkidle");
      const top = await recurringCard.evaluate((el) => el.getBoundingClientRect().top);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(200);
    }
  });

  test("at mobile width the page does not scroll sideways, the active tab stays in view, and the picker fills its row", async ({
    page,
  }) => {
    await navigateTo(page, "/budget");
    await expect(page.getByRole("navigation").first()).toBeVisible();

    await page.setViewportSize({ width: 375, height: 812 });
    // Anchor on the tab bar so the measurement can't race an unlaid-out page.
    await expect(
      page.getByRole("button", { name: /Project Budgets/i }).first(),
    ).toBeVisible();

    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);

    // --- The tab strip scrolls, and says so: a fade marks the cut-off end ---
    await expect(page.getByTestId("budget-tab-strip-more")).toBeVisible();

    // --- An expanded rule's transactions sit inset from the card's start
    // edge (the dates side), while the amounts keep the rows' own padding
    // at the end ---
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    const mobileRule = page
      .locator("button[aria-expanded]")
      .filter({ has: page.getByTestId("ledger-figures") })
      .first();
    await mobileRule.click();
    await expect(mobileRule).toHaveAttribute("aria-expanded", "true");
    const ruleCard = mobileRule.locator("xpath=../..");
    const txList = ruleCard.getByTestId("budget-tx-list");
    await expect(txList).toBeVisible();
    const cardBox = (await ruleCard.boundingBox())!;
    const listBox = (await txList.boundingBox())!;
    expect(listBox.x - cardBox.x).toBeGreaterThanOrEqual(8);
    expect(cardBox.x + cardBox.width - (listBox.x + listBox.width)).toBeLessThan(4);

    // --- Its search rests as an icon beside the filters, clear of the card's
    // edge, and spreads over them to filter the rule's rows ---
    const searchBox = txList.getByTestId("recent-tx-search");
    const searchInput = txList.getByRole("textbox", { name: "Search descriptions and notes..." });
    const listRows = txList.getByTestId("recent-tx-row");
    const restingBox = (await searchBox.boundingBox())!;
    expect(restingBox.width).toBeLessThan(40);
    expect(cardBox.x + cardBox.width - (restingBox.x + restingBox.width)).toBeGreaterThanOrEqual(6);
    expect((await txList.getByTestId("recent-tx-filters").boundingBox())!.height).toBeLessThan(40);
    const rowCount = await listRows.count();
    expect(rowCount).toBeGreaterThan(0);
    await searchBox.click();
    await expect
      .poll(async () => (await searchBox.boundingBox())!.width)
      .toBeGreaterThan(cardBox.width * 0.8);
    await searchInput.fill("zzz-no-such-merchant");
    await expect(listRows).toHaveCount(0);
    await expect(txList.getByText("No transactions match the selected filters")).toBeVisible();
    await searchInput.press("Escape");
    await expect(listRows).toHaveCount(rowCount);

    // --- The month stepper, freshness chip and Add Rule share one row: the
    // chip and the button shrink to their icons, keeping their names ---
    const addRule = page.getByRole("button", { name: "Add rule" });
    const stepper = page.getByRole("button", { name: "Previous" }).first();
    const addBox = (await addRule.boundingBox())!;
    const stepperBox = (await stepper.boundingBox())!;
    expect(Math.abs(addBox.y + addBox.height / 2 - (stepperBox.y + stepperBox.height / 2))).toBeLessThan(4);
    // The month name fits whole.
    const monthHeading = page.locator("h2").filter({ hasText: /\d{4}/ }).first();
    expect(
      await monthHeading.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);

    // --- A rule card's edit/delete sit at the end of its remaining/over line ---
    const firstCard = page
      .locator("button[aria-expanded]")
      .filter({ has: page.getByTestId("ledger-figures") })
      .first()
      .locator("xpath=../..");
    const leftLabel = firstCard.getByTestId("ledger-left-label");
    const editIcon = firstCard.getByRole("button", { name: /Edit Rule/i }).filter({ visible: true });
    await expect(leftLabel).toHaveText(/remaining|over|refund/i);
    const labelBox = (await leftLabel.boundingBox())!;
    const editBox = (await editIcon.boundingBox())!;
    expect(Math.abs(labelBox.y + labelBox.height / 2 - (editBox.y + editBox.height / 2))).toBeLessThan(6);
    expect(editBox.x).toBeGreaterThan(labelBox.x + labelBox.width);

    // --- The month strip scrolls sideways inside the band, never the page.
    // It reaches back past the first month with a budget (months with only
    // spending get a column too), so the demo history overflows a phone. ---
    const monthStrip = page.getByTestId("month-trend-strip");
    // The steps above leave the page scrolled; bring the strip back without
    // touching its own sideways scroll, which is what this checks.
    await monthStrip.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(monthStrip.locator('[aria-current="date"]')).toBeInViewport();
    const overflow = await monthStrip.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeGreaterThan(0);
    const scrolledFrom = await monthStrip.evaluate((el) => el.scrollLeft);
    await monthStrip.evaluate((el) => el.scrollBy({ left: -200 }));
    await expect
      .poll(() => monthStrip.evaluate((el) => el.scrollLeft))
      .toBeLessThan(scrolledFrom);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
    ).toBe(true);

    // --- The tab bar scrolls at this width, so the tab you switch to is not
    // necessarily inside it: Projects is the last of four and starts out of
    // view, which left the page looking like it had opened on no tab at all.
    await page.getByRole("button", { name: /Project Budgets/i }).first().click();
    const strip = page.getByTestId("budget-tab-strip");
    const activeTab = strip.getByRole("button", { name: /Project Budgets/i });
    await expect(activeTab).toHaveAttribute("aria-pressed", "true");

    // Polled: the strip is scrolled from an effect that runs after the commit
    // the pressed state lands in, so a single read can catch it mid-flight.
    await expect
      .poll(async () => {
        const stripBox = await strip.boundingBox();
        const tabBox = await activeTab.boundingBox();
        if (!stripBox || !tabBox) return false;
        return (
          tabBox.x >= stripBox.x - 1 &&
          tabBox.x + tabBox.width <= stripBox.x + stripBox.width + 1
        );
      })
      .toBe(true);

    // --- The project picker takes the width its label leaves, rather than
    // truncating the name inside a fixed 160px box beside empty space. ---
    const stripBox = await strip.boundingBox();
    const pickerBox = await page.getByTestId("project-picker").boundingBox();
    expect(pickerBox!.width).toBeGreaterThan(stripBox!.width * 0.6);

    // --- A selected project's actions wrap inside the bar instead of running
    // off its edge: the page clips sideways overflow, so `scrollWidth` alone
    // would not catch the last buttons being cut off. ---
    await expect(page.getByTestId("project-delete")).toBeVisible();
    for (const testId of ["project-closed-toggle", "project-delete"]) {
      const box = await page.getByTestId(testId).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(stripBox!.x - 1);
      expect(box!.x + box!.width).toBeLessThanOrEqual(
        stripBox!.x + stripBox!.width + 1,
      );
    }
  });

  test("the alerts toggle gates the bell", async ({
    page,
  }) => {
    await navigateTo(page, "/budget");
    // Overview is the landing tab; this flow needs the monthly ledger.
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    await expect(page.getByTestId("budget-status-band")).toBeVisible({
      timeout: 30_000,
    });

    // The bell in the app shell is where budget alerts show, and the Settings
    // toggle gates it.
    const bell = page.getByRole("button", { name: /Budget Alerts/i }).first();
    await expect(bell).toBeVisible();

    await page.locator('aside a[href="/settings"]').click();
    await page.getByRole("tab", { name: "Alerts" }).click();
    const toggle = page.getByRole("switch", { name: "Budget alerts" });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    await expect(page.getByRole("button", { name: /Budget Alerts/i })).toHaveCount(0);
  });

  test("the month's total budget is editable from its band", async ({ page }) => {
    await navigateTo(page, "/budget");
    await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
    const band = page.getByTestId("budget-status-band");
    await expect(band).toBeVisible({ timeout: 30_000 });

    await band.getByTestId("edit-total-budget").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Edit total budget")).toBeVisible();
    // The cap has no real category or tags, so the dialog asks for neither.
    await expect(dialog.getByText(/^Category$/i)).toHaveCount(0);
    await expect(dialog.getByText(/^Tags$/i)).toHaveCount(0);

    // The dialog's entrance animation is one the stylesheet defines, and Save
    // is the blue that white text reads on (--primary-solid).
    await expect(dialog).toHaveCSS("animation-name", "enter");
    await expect(dialog.getByRole("button", { name: /Save Rule/i })).toHaveCSS(
      "background-color",
      "rgb(37, 99, 235)",
    );
    // A label focuses the field it names.
    const amount = dialog.locator('input[type="number"]');
    await dialog.locator("label", { hasText: /amount/i }).click();
    await expect(amount).toBeFocused();

    await amount.fill("987654");
    await dialog.getByRole("button", { name: /Save Rule/i }).click();

    await expect(dialog).toBeHidden();
    await expect(band.getByTestId("budget-total-bar")).toContainText("987,654");
  });
});

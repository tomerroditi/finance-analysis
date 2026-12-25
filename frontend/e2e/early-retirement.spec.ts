import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, resetDemoData } from "./helpers";

/**
 * Early retirement — the user's plan in the reverse-engineered reference
 * calculator, filled from tracked data.
 *
 * The journey covers one load: the form arrives filled from the demo
 * household (cash, investments, keren hishtalmut, pension, loans, and the old
 * retirement goal's age and spending), linked fields and sourced rows are
 * marked, conditional fields and rows behave, and Calculate returns the
 * verdict, goals and charts. The second test writes: it edits a linked field,
 * saves, reloads, and resets. The phone block checks the page never scrolls
 * sideways into empty space, in both directions.
 */
test.describe("Early retirement plan", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("filled from tracked data: sections, links, rows, results", async ({ page }) => {
    await navigateTo(page, "/early-retirement");

    // --- every input section renders, filled from the demo household ------
    const sections = page.locator('[data-testid^="fire-section-"]');
    await expect(sections.first()).toBeVisible();
    // The partner's pension appears only once a partner is included.
    await expect(sections).toHaveCount(12);
    // Only the sections that set the question start open; the account detail
    // is folded, each showing how many rows it holds.
    await expect(page.getByTestId("fire-toggle-problem")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("fire-toggle-keren")).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("fire-toggle-keren")).toContainText("3");
    await expect(page.locator('[data-testid^="fire-row-keren-"]')).toHaveCount(0);
    await page.getByTestId("fire-toggle-keren").click();
    await expect(page.locator('[data-testid^="fire-row-keren-"]')).toHaveCount(3);
    await page.getByTestId("fire-toggle-all").click();
    await expect(page.locator('[data-testid="fire-row-portfolio-1"]')).toBeVisible();
    await expect(page.locator('[data-testid^="fire-row-keren-"]')).toHaveCount(3);
    await expect(page.locator('[data-testid^="fire-row-loan-"]')).toHaveCount(3);
    await expect(page.getByTestId("fire-plan-unsaved")).toBeVisible();

    // --- tracked values are marked as following the data ------------------
    await expect(page.getByTestId("fire-linked-balance")).toBeVisible();
    await expect(page.getByTestId("fire-linked-pensionBalance")).toBeVisible();
    await expect(
      page.locator('[data-testid="fire-row-keren-1"]').getByText(/Keren|קרן/).first(),
    ).toBeVisible();

    // --- conditional fields follow the control that gates them ------------
    const partnerSection = page.locator('[data-testid="fire-section-partner"]');
    await expect(partnerSection.locator("select")).toHaveCount(0);
    const partnerPension = page.getByTestId("fire-section-partnerPension");
    await expect(partnerPension).toHaveCount(0);
    await partnerSection.getByRole("checkbox").check();
    await expect(partnerSection.locator("select").first()).toBeVisible();
    await expect(partnerPension).toBeVisible();
    await partnerSection.getByRole("checkbox").uncheck();
    await expect(partnerSection.locator("select")).toHaveCount(0);
    await expect(partnerPension).toHaveCount(0);

    // As on the reference, the maximum age belongs to "retire ASAP" alone.
    const problem = page.getByTestId("fire-section-problem");
    const hint = page.getByTestId("fire-hint-problem");
    const asapHint = await hint.textContent();
    await problem.locator("select").first().selectOption("retire_at_age");
    await expect(page.getByTestId("fire-help-base_problem_max_age")).toHaveCount(0);
    await expect(page.getByTestId("fire-help-wanted_retire_age")).toBeVisible();
    await expect(hint).not.toHaveText(asapHint ?? "");
    await problem.locator("select").first().selectOption("retire_asap");
    await expect(page.getByTestId("fire-help-base_problem_max_age")).toBeVisible();

    // --- every field explains itself behind an info icon ------------------
    const help = page.getByTestId("fire-help-balance");
    await help.getByRole("button").click();
    const panel = help.getByTestId("info-tooltip-panel");
    await expect(panel).toHaveCSS("opacity", "1");
    await expect(panel).toContainText(/checking account|עובר ושב/);

    // --- a one-time row asks for a date and an amount, nothing more -------
    const expenses = page.locator('[data-testid^="fire-row-expense-"]');
    const expenseRows = await expenses.count();
    const added = expenseRows + 1;
    await page
      .getByTestId("fire-section-expense")
      .getByRole("button", { name: /add|הוסף/i })
      .click();
    const oneTime = page.getByTestId(`fire-row-expense-${added}`);
    await expect(page.getByTestId(`fire-help-expenseEndType${added}`)).toBeVisible();
    await oneTime.locator("select").first().selectOption("one_time");
    await expect(page.getByTestId(`fire-help-expenseStartDate${added}`)).toBeVisible();
    await expect(page.getByTestId(`fire-help-expenseEndType${added}`)).toHaveCount(0);
    await expect(page.getByTestId(`fire-help-expenseRise${added}`)).toHaveCount(0);
    await page.getByTestId(`fire-remove-expense-${added}`).click();
    await expect(expenses).toHaveCount(expenseRows);

    // --- portfolios can be reordered: the order is the fill/draw order ----
    const portfolios = page.locator('[data-testid^="fire-row-portfolio-"]');
    const last = (await portfolios.count()) + 1;
    await page
      .getByTestId("fire-section-portfolio")
      .getByRole("button", { name: /add|הוסף/i })
      .click();
    const balanceOf = (row: number) =>
      page.getByTestId(`fire-row-portfolio-${row}`).getByLabel(/^(Balance|יתרה)$/);
    await balanceOf(last).fill("4242");
    await expect(page.getByTestId(`fire-move-down-portfolio-${last}`)).toBeDisabled();
    await page.getByTestId(`fire-move-up-portfolio-${last}`).click();
    await expect(balanceOf(last - 1)).toHaveValue("4242");
    await page.getByTestId(`fire-remove-portfolio-${last - 1}`).click();
    await expect(portfolios).toHaveCount(last - 1);

    // --- repeatable rows can be added and removed -------------------------
    const realEstate = page.locator('[data-testid="fire-section-realestate"]');
    await realEstate.getByRole("button", { name: /add|הוסף/i }).click();
    await expect(page.locator('[data-testid="fire-row-realestate-1"]')).toBeVisible();
    await page.getByTestId("fire-remove-realestate-1").click();
    await expect(page.locator('[data-testid="fire-row-realestate-1"]')).toHaveCount(0);

    // --- the plan's own projection, then a fresh calculation --------------
    await expect(page.getByTestId("fire-verdict")).toBeVisible({ timeout: 60_000 });
    // Calculate writes nothing, so it must not set off the refresh a write
    // does: the only data read it makes is the calculation itself.
    const afterCalculate: string[] = [];
    const recordRead = (req: { url: () => string }) => {
      const path = new URL(req.url()).pathname;
      if (/\/api\/(fire|analytics|budget|transactions|investments|savings-goals)/.test(path)) {
        afterCalculate.push(path);
      }
    };
    page.on("request", recordRead);
    await page.getByTestId("fire-calculate").click();
    await expect(page.getByTestId("fire-preview-note")).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(600);
    page.off("request", recordRead);
    expect(afterCalculate).toEqual(["/api/fire/calculate"]);
    const results = page.getByTestId("fire-results");
    await expect(page.getByTestId("fire-goal-living_expenses")).toBeVisible();
    for (const id of ["net-worth", "assets", "income", "spending"]) {
      await expect(page.getByTestId(`fire-chart-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId("fire-snapshot-now")).toBeVisible();
    await expect(page.getByTestId("fire-snapshot-retirement")).toBeVisible();
    await expect(results.locator("svg.recharts-surface").first()).toBeVisible();

    // Legends name each row rather than leaking the engine's keys.
    const incomeChart = page.getByTestId("fire-chart-income");
    await expect(incomeChart.locator(".recharts-legend-item-text").first()).toBeVisible();
    await expect(incomeChart.getByText(/portfolio\d|keren\d|state_pension|tax_refund/)).toHaveCount(0);
    // Selling a portfolio withholds tax that each January hands part of back.
    await expect(
      incomeChart
        .locator(".recharts-legend-item-text")
        .filter({ hasText: /^(Annual tax refund|החזר מס שנתי)$/ }),
    ).toBeVisible();
    const assetChart = page.getByTestId("fire-chart-assets");
    await expect(assetChart.locator(".recharts-legend-item-text").first()).toBeVisible();
    await expect(assetChart.getByText(/^(cash|portfolio\d|keren\d|pension\d|realestate\d)$/)).toHaveCount(0);

    // Hovering a chart shows the app's tooltip: the age, then what carries money there.
    const plot = incomeChart.locator(".recharts-wrapper").first();
    const size = await plot.boundingBox();
    if (!size) throw new Error("income chart has no box");
    await plot.hover({ position: { x: size.width * 0.6, y: size.height * 0.3 } });
    await expect(incomeChart.locator(".recharts-tooltip-wrapper")).toContainText(/Age \d+|גיל \d+/);

    // Annuities and the drawdown read as tables.
    await expect(page.getByTestId("fire-annuities").locator("thead th")).toHaveCount(3);
    const drawdown = page.getByTestId("fire-withdrawal-row");
    await expect(drawdown.first()).toBeVisible();
    // One row per account: a January refund does not cut an account's stretch in two.
    const sources = await drawdown.locator("td:first-child").allTextContents();
    expect(new Set(sources).size).toBe(sources.length);

    // --- a partner with no date of birth asks for setup, not an error -----
    await partnerSection.getByRole("checkbox").check();
    await page.getByTestId("fire-calculate").click();
    await expect(page.getByTestId("fire-needs-setup")).toBeVisible();
    await expect(page.getByText(/calculation failed|החישוב נכשל/)).toHaveCount(0);
  });

  test("typing over a linked value unlinks it; save keeps it; reset restores it", async ({
    page,
  }) => {
    await navigateTo(page, "/early-retirement");
    await page.getByTestId("fire-toggle-all").click();
    const cash = page
      .locator('[data-testid="fire-section-cash"]')
      .getByRole("spinbutton")
      .nth(1);
    await expect(page.getByTestId("fire-linked-balance")).toBeVisible();
    const tracked = await cash.inputValue();

    await cash.fill("12345");
    await expect(page.getByTestId("fire-linked-balance")).toHaveCount(0);
    await expect(page.getByTestId("fire-relink-balance")).toBeVisible();

    await page.getByTestId("fire-plan-save").click();
    await expect(page.getByTestId("fire-plan-unsaved")).toHaveCount(0, { timeout: 30_000 });

    await page.reload();
    await expect(cash).toHaveValue("12345");
    await expect(page.getByTestId("fire-relink-balance")).toBeVisible();

    const resetButton = page.getByRole("button", { name: /^(Reset|איפוס)$/ }).first();
    const question = page.getByRole("alertdialog");
    await resetButton.click();
    // Escape is a "no": the plan keeps what was typed.
    await expect(question).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question).toBeHidden();
    await expect(cash).toHaveValue("12345");

    await resetButton.click();
    await question.getByRole("button", { name: /^(Reset|איפוס)$/ }).click();
    await expect(cash).toHaveValue(tracked);
    await expect(page.getByTestId("fire-linked-balance")).toBeVisible();
  });

  test("a property from the investments page stays linked to it through a save", async ({
    page,
  }) => {
    // The demo household owns no property, so the plan is given one.
    const saved: Record<string, string>[] = [];
    let plan: { fields: Record<string, string>; tracked: { rows: Record<string, unknown[]> } };
    await page.route("**/api/fire/plan", async (route) => {
      if (route.request().method() === "PUT") {
        const { fields } = route.request().postDataJSON() as { fields: Record<string, string> };
        saved.push(fields);
        await route.fulfill({ json: { ...plan, saved: true, fields } });
        return;
      }
      const response = await route.fetch();
      plan = await response.json();
      plan.fields = {
        ...plan.fields,
        num_realestate_fields: "1",
        realestateValue1: "1500000",
        realestateRise1: "0.0",
        realestateSource1: "investment:9001",
      };
      plan.tracked.rows.realestate = [
        {
          source: "investment:9001",
          label: "Haifa apartment",
          fields: { realestateValue: "1500000" },
          seed: { realestateRise: "0.0" },
        },
      ];
      await route.fulfill({ response, json: plan });
    });

    await navigateTo(page, "/early-retirement");
    await page.getByTestId("fire-toggle-realestate").click();
    await expect(page.getByTestId("fire-row-realestate-1")).toContainText("Haifa apartment");

    await page.getByTestId("fire-plan-save").click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].realestateSource1).toBe("investment:9001");

    // --- advice that lets a pinned age work says so, with no months to save ---
    await page.route("**/api/fire/calculate", async (route) => {
      const response = await route.fetch();
      const projection = await response.json();
      projection.recommendation = {
        action: "open_living_portfolio",
        reason: "no_living_portfolio",
        outcome: "improved_amazingly",
        months_saved: 0,
        missing_piece: 1000,
        token: "",
      };
      await route.fulfill({ response, json: projection });
    });
    await page.getByTestId("fire-calculate").click();
    await expect(page.getByText("With this change, your plan meets every goal.")).toBeVisible({
      timeout: 60_000,
    });
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("the page never scrolls sideways, with field help closed or open", async ({ page }) => {
      const overflow = () =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
      // Names what sticks out, so a failure says which element to look at.
      const sticksOut = () =>
        page.evaluate(() => {
          const edge = document.documentElement.clientWidth;
          return [...document.querySelectorAll("body *")]
            .filter((el) => {
              const box = el.getBoundingClientRect();
              return box.width > 0 && (box.right > edge + 0.01 || box.left < -0.01);
            })
            .map((el) => {
              const box = el.getBoundingClientRect();
              const text = (el.textContent ?? "").slice(0, 30);
              return `${el.tagName} "${el.getAttribute("class") ?? ""}" [${text}] ${box.left}..${box.right}`;
            })
            .join("\n");
        });

      for (const lang of ["en", "he"]) {
        await page.addInitScript((l) => localStorage.setItem("language", l), lang);
        await navigateTo(page, "/early-retirement");
        await expect(page.getByTestId("fire-verdict")).toBeVisible({ timeout: 60_000 });
        // The folded sections stay open across the reload into the second
        // language, so open them only when they are closed.
        if ((await page.getByTestId("fire-toggle-cash").getAttribute("aria-expanded")) === "false") {
          await page.getByTestId("fire-toggle-all").tap();
        }
        // Closed help panels used to keep their full width in layout, so every
        // icon near the end edge pushed the page wider than the screen.
        expect(await overflow(), `${lang}: closed help\n${await sticksOut()}`).toBe(0);

        for (const id of ["balance", "base_problem_max_age"]) {
          const help = page.getByTestId(`fire-help-${id}`);
          await help.getByRole("button").tap();
          const panel = help.getByTestId("info-tooltip-panel");
          await expect(panel).toBeVisible();
          const box = await panel.boundingBox();
          if (!box) throw new Error(`${id} help has no box`);
          expect(box.x, `${lang}: ${id} start`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${lang}: ${id} end`).toBeLessThanOrEqual(390);
          expect(await overflow(), `${lang}: ${id} open`).toBe(0);
          await help.getByRole("button").tap();
          await expect(panel).toBeHidden();
        }
      }
    });
  });
});

import { test, expect } from "@playwright/test";
import { chooseCardAction, enableDemoMode, expectPageTitle, navigateTo } from "./helpers";

test.describe("Liabilities", () => {
  // Demo Mode lives in the browser context's localStorage, so it must be
  // seeded per-test (a fresh context per test) rather than once in
  // beforeAll. enableDemoMode's demo/prepare call is idempotent, so this
  // is still cheap and order-independent when sharded alongside mutating
  // specs.
  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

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
    await expect(page.getByText("Fixed rate").first()).toBeVisible();
    await expect(page.getByText(/% interest/).first()).toBeVisible();

    // --- a loan against a pension policy, synced from the clearing house ---
    // The demo's Keren Hishtalmut loan is mirrored as its own liability.
    const badge = page.getByTestId("liability-clearing-house-badge");
    await expect(badge).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "Keren Hishtalmut - Tech Company — loan" }),
    ).toBeVisible();

    // --- it shows what the fund says is still owed, not what was borrowed ---
    const pensionLoan = page.locator("div.group", { has: badge });
    await expect(pensionLoan).toContainText("40,000");
    await expect(pensionLoan).toContainText("31,867");
    await pensionLoan.getByRole("button", { name: "Analysis" }).click();
    const loanAnalysis = page.getByRole("dialog", { name: /Tech Company/ });
    await expect(loanAnalysis.getByTestId("loan-headline")).toContainText("31,867");
    await page.keyboard.press("Escape");
    await expect(loanAnalysis).toBeHidden();

    // --- headline and monthly payments ---
    await expect(page.getByTestId("debt-overview")).toContainText("Debt-free by");
    await expect(page.getByTestId("debt-payments").locator(".recharts-wrapper")).toBeVisible();

    // --- a loan's analysis: its own name, payments, then the plan by year ---
    const mortgage = page.locator("div.group", {
      has: page.getByRole("heading", { name: "Home Mortgage" }),
    });
    await mortgage.getByRole("button", { name: "Analysis" }).click();
    const analysis = page.getByRole("dialog", { name: "Home Mortgage" });
    await expect(analysis.getByTestId("loan-headline")).toBeVisible();
    await analysis.getByRole("tab", { name: "Amortization schedule" }).click();
    const thisYear = analysis.getByRole("button", {
      name: String(new Date().getFullYear()),
      exact: true,
    });
    await expect(thisYear).toHaveAttribute("aria-expanded", "true");
    await thisYear.click();
    await expect(thisYear).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(analysis).toBeHidden();

    // --- a fixed loan can be switched to follow prime (not saved here) ---
    await chooseCardAction(page, mortgage, "Edit");
    const edit = page.getByRole("dialog", { name: "Edit liability" });
    await edit.getByRole("button", { name: "Fixed rate" }).click();
    await page.getByRole("option", { name: "Prime-linked" }).click();
    await edit.getByLabel("Spread vs prime").fill("-0.5");
    await expect(edit.getByText(/This loan's rate today: [\d.]+%/)).toBeVisible();
    await edit.getByRole("button", { name: "Cancel" }).click();
    await expect(edit).toBeHidden();

    // --- closing a loan starts from its last payment ---
    const loans = page.waitForResponse((r) => /\/api\/liabilities\/\?/.test(r.url()));
    await page.reload();
    const listed: { name: string; last_payment_date: string }[] = await (await loans).json();
    const today = new Date().toLocaleDateString("en-CA");
    const last = listed.find((l) => l.name === "Home Mortgage")!.last_payment_date;
    await chooseCardAction(page, mortgage, "Mark paid off");
    await expect(
      page.getByRole("dialog", { name: "Mark paid off" }).locator('input[type="date"]'),
    ).toHaveValue(last < today ? last : today);
  });

  // Separate test: the loan list is stubbed before the page boots.
  test("with every loan paid off, the page sums them up instead of zeros", async ({ page }) => {
    await page.route(/\/api\/liabilities\/\?/, async (route) => {
      const response = await route.fetch();
      const loans = await response.json();
      await route.fulfill({
        json: loans.map((loan: object) => ({
          ...loan,
          is_paid_off: 1,
          paid_off_date: "2026-01-15",
          remaining_balance: 0,
        })),
      });
    });
    await navigateTo(page, "/liabilities");

    await expect(page.getByTestId("debt-free-overview")).toContainText("No open loans");
    await expect(page.getByTestId("debt-payments")).toBeVisible();
    await expect(page.getByText("No liabilities tracked")).toHaveCount(0);
  });

  // Separate test: it needs two free tags and a held and a failing lookup,
  // all stubbed before the page boots.
  test("a new loan's form follows the tag it is on, and survives a failed lookup", async ({
    page,
  }) => {
    await page.route("**/api/tagging/categories", async (route) => {
      const response = await route.fetch();
      const categories = await response.json();
      categories.Liabilities = [...categories.Liabilities, "E2E-Slow", "E2E-Broken"];
      await route.fulfill({ json: categories });
    });
    let answerSlow = () => {};
    const slowMayAnswer = new Promise<void>((resolve) => {
      answerSlow = resolve;
    });
    await page.route(/\/api\/liabilities\/detect-transactions/, async (route) => {
      if (!route.request().url().includes("E2E-Slow")) {
        await route.fulfill({ status: 500, json: { detail: "boom" } });
        return;
      }
      await slowMayAnswer;
      await route.fulfill({
        json: {
          has_receipt: true,
          receipt: { date: "2025-05-01", amount: 50000 },
          payments: [],
        },
      });
    });

    await navigateTo(page, "/liabilities");
    await page.getByRole("button", { name: "Add liability" }).click();
    const dialog = page.getByRole("dialog", { name: "Add liability" });

    await dialog.getByRole("button", { name: "Select tag" }).click();
    await page.getByRole("option", { name: "E2E-Slow" }).click();
    await dialog.getByRole("button", { name: "E2E-Slow" }).click();
    await page.getByRole("option", { name: "E2E-Broken" }).click();

    // --- The failed lookup says so and opens the fields it could not fill ---
    await expect(dialog.getByText(/Couldn't look up/)).toBeVisible();
    await expect(dialog.locator('input[type="date"]')).toBeVisible();

    // --- The first tag's late answer does not land on the second one ---
    const lateAnswer = page.waitForResponse((r) => r.url().includes("E2E-Slow"));
    answerSlow();
    await lateAnswer;
    await expect(dialog.getByText(/Couldn't look up/)).toBeVisible();
    await expect(dialog.getByText(/Detected loan receipt/)).toHaveCount(0);
  });
});

import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, resetDemoData } from "./helpers";
import { openMonthly } from "./budgetHelpers";

/**
 * A future month follows the month before it until it is edited; the notice
 * on an edited one makes it follow again.
 */
test.describe("Future budget months", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test("an edited future month can follow the previous month again", async ({ page }) => {
    await enableDemoMode(page);
    await navigateTo(page, "/budget");
    await openMonthly(page);

    const label = page.getByText(/^\w+ \d{4}$/).first();
    const thisMonth = (await label.textContent()) ?? "";
    const today = new Date();
    const next = new Date(today.getFullYear(), today.getMonth() + 1);
    const nextPath = `/budget/analysis/${next.getFullYear()}/${next.getMonth() + 1}`;
    const filled = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith(nextPath));
    await page.getByRole("button", { name: "Next", exact: true }).first().click();
    await expect(label).not.toHaveText(thisMonth);
    await filled;

    const notice = page.getByTestId("own-budget-notice");
    const band = page.getByTestId("budget-status-band");
    const dialog = page.getByRole("dialog");
    await band.getByTestId("edit-total-budget").click();
    const amount = dialog.getByRole("spinbutton");
    const original = Number(await amount.inputValue());
    await amount.fill(String(original + 1234));
    await dialog.getByRole("button", { name: /Save Rule/i }).click();
    await expect(dialog).toBeHidden();
    await expect(notice).toContainText("has its own budget");

    // Hold the write: the button is busy until the server answers.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/budget/rules/*/*/copy", async (route) => {
      await held;
      await route.continue();
    });
    const follow = notice.getByRole("button", { name: `Follow ${thisMonth}` });
    await follow.click();
    await page.getByRole("button", { name: "Replace rules" }).click();
    await expect(follow).toHaveAttribute("aria-busy", "true");
    release();
    await expect(notice).toBeHidden();

    await band.getByTestId("edit-total-budget").click();
    await expect(dialog.getByRole("spinbutton")).toHaveValue(String(original));
  });
});

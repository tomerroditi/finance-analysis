import { test, expect } from "@playwright/test";
import { enableDemoMode, API_BASE, resetDemoData } from "./helpers";

/**
 * The tagging review queue: untagged transactions one at a time, with the
 * merchant's earlier tags offered as one-key suggestions and an option to
 * save the choice as an auto-tagging rule.
 */
test.describe("tag review queue", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  const demo = { headers: { "X-FAD-Demo": "1" } };

  test("a suggestion key tags the row and moves on; 'always' saves a rule; skip leaves the row", async ({
    page,
    request,
  }) => {
    const before = await (
      await request.get(`${API_BASE}/transactions/uncategorized-count`, demo)
    ).json();
    expect(before.count).toBeGreaterThan(2);
    const rulesBefore = await (
      await request.get(`${API_BASE}/tagging-rules/rules`, demo)
    ).json();

    // The dashboard's "to categorize" row opens the queue directly.
    await page.goto("/transactions?untagged=1&review=1");
    const queue = page.getByTestId("tag-review-queue");
    const progress = page.getByTestId("tag-review-progress");
    await expect(progress).toHaveText(`1 of ${before.count}`, { timeout: 45_000 });

    // --- Skip: nothing is written, the queue moves on ---
    await page.keyboard.press("s");
    await expect(progress).toHaveText(`2 of ${before.count}`);
    await queue.getByRole("button", { name: "Back" }).click();
    await expect(progress).toHaveText(`1 of ${before.count}`);

    // --- A suggestion's number key applies it outright ---
    const firstSuggestion = queue.getByTestId("tag-review-suggestion").first();
    await expect(firstSuggestion).toBeVisible();
    const tagged = page.waitForResponse(
      (res) => res.request().method() === "PUT" && /\/transactions\/.+\/tag/.test(res.url()),
    );
    await page.keyboard.press("1");
    expect((await tagged).ok()).toBeTruthy();
    await expect(queue.getByText("1 categorized")).toBeVisible();
    await expect
      .poll(async () =>
        (await (await request.get(`${API_BASE}/transactions/uncategorized-count`, demo)).json())
          .count,
      )
      .toBe(before.count - 1);

    // --- "Always tag this merchant like this" is offered only where no rule
    // matches the row yet. Skip to such a row, pick by hand, and the choice
    // is saved as a rule ---
    const always = queue.getByRole("checkbox");
    for (let i = 0; i < before.count && !(await always.isVisible()); i += 1) {
      await page.keyboard.press("s");
    }
    await expect(always).toBeVisible();
    await queue.getByRole("button", { name: "Select Category" }).click();
    await page.getByRole("option", { name: /Transportation/ }).click();
    await queue.getByRole("button", { name: "Select Tag" }).click();
    await page.getByRole("listbox").getByRole("option").first().click();
    await queue.getByRole("checkbox").check();

    // What the rule matches on starts as the whole description and can be
    // trimmed to the merchant. It must stay part of this description: text
    // that is not blocks Apply and says why.
    const matchOn = queue.getByTestId("tag-review-match");
    const note = queue.getByTestId("tag-review-match-note");
    const description = await matchOn.inputValue();
    expect(description.length).toBeGreaterThan(0);
    await matchOn.fill("zzz-not-in-it");
    await expect(note).toHaveText("Must be part of this transaction's description");
    await expect(queue.getByRole("button", { name: /Apply/ })).toBeDisabled();
    const merchant = description.split(" ")[0];
    await matchOn.fill(merchant.toLowerCase());
    await expect(note).toHaveText(/Matches \d+ transactions, \d+ still untagged/);
    await expect(queue.getByRole("button", { name: /Apply/ })).toBeEnabled();
    const ruleSaved = page.waitForResponse(
      (res) =>
        ["POST", "PUT"].includes(res.request().method()) &&
        /\/tagging-rules\/rules(\/\d+)?$/.test(res.url()),
    );
    await queue.getByRole("button", { name: /Apply/ }).click();
    expect((await ruleSaved).ok()).toBeTruthy();
    await expect(queue.getByText("2 categorized")).toBeVisible();
    const rulesAfter = await (
      await request.get(`${API_BASE}/tagging-rules/rules`, demo)
    ).json();
    expect(JSON.stringify(rulesAfter)).not.toBe(JSON.stringify(rulesBefore));
    // The saved condition is the trimmed text, not the whole description.
    expect(JSON.stringify(rulesAfter)).toContain(`"value": "${merchant.toLowerCase()}"`.replace(": ", ":"));

    // --- Closing returns to the table, whose banner shows the new count ---
    await page.keyboard.press("Escape");
    await expect(queue).toHaveCount(0);
    await expect(page.getByTestId("uncategorized-banner")).toContainText(
      /\d+ transactions? to categorize/,
    );
  });
});

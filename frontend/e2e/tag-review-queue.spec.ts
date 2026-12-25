import { test, expect } from "@playwright/test";
import { API_BASE, DEMO_HEADERS, enableDemoMode, resetDemoData } from "./helpers";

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

  const demo = { headers: DEMO_HEADERS };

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

    // --- Skip / Back: nothing is written, the queue moves both ways ---
    // The first row has nowhere to go back to, so Back is hidden, not dimmed.
    const back = queue.getByRole("button", { name: "Back" });
    await expect(back).toBeHidden();
    await queue.getByRole("button", { name: /^Skip/ }).click();
    await expect(progress).toHaveText(`2 of ${before.count}`);
    await back.click();
    await expect(progress).toHaveText(`1 of ${before.count}`);
    await page.keyboard.press("s");
    await expect(progress).toHaveText(`2 of ${before.count}`);
    await back.click();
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
    // The only row behind this one is done, so there is nothing to go back to.
    await expect(back).toBeHidden();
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
    await queue.getByRole("button", { name: "Select category" }).click();
    await page.getByRole("option", { name: /Transportation/ }).click();
    await queue.getByRole("button", { name: "Select tag" }).click();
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

    // A text broad enough to overlap another rule is called out by name,
    // blocks Apply, and offers the full description as a way back.
    await matchOn.fill("a");
    const conflict = queue.getByTestId("tag-review-conflict");
    await expect(conflict).toContainText("conflict with a rule you already have");
    await expect(conflict.locator("li").first()).toContainText(/\d+ transactions? match(es)? both/);
    await expect(queue.getByRole("button", { name: /Apply/ })).toBeDisabled();
    await conflict.getByTestId("tag-review-resolve-full").click();
    await expect(conflict).toHaveCount(0);
    await expect(matchOn).toHaveValue(description);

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

    // --- A conflict is settled by a fix that leaves the two rules apart on
    // their filters. "RAANANA" overlaps the groceries rule (SHUFERSAL DEAL
    // RAANANA); excluding that rule's text means no charge, present or
    // future, can match both ---
    const currentCard = queue.getByTestId("tag-review-current");
    for (let i = 0; i < before.count && !(await currentCard.innerText()).includes("FOX HOME"); i += 1) {
      await page.keyboard.press("s");
    }
    await expect(currentCard).toContainText("FOX HOME");
    // "Always" is a per-transaction choice: moving on starts it unticked.
    await expect(always).not.toBeChecked();
    await always.check();
    await matchOn.fill("RAANANA");
    await queue.getByRole("button", { name: "Select category" }).click();
    await page.getByRole("option", { name: /Shopping/ }).click();
    await queue.getByRole("button", { name: "Select tag" }).click();
    await page.getByRole("listbox").getByRole("option").first().click();
    await expect(conflict).toContainText("Food / Groceries");
    await expect(queue.getByRole("button", { name: /Apply/ })).toBeDisabled();
    const byExclusion = conflict.getByTestId("tag-review-resolve-exclude");
    await expect(byExclusion).toContainText(/but not descriptions containing/i);
    await byExclusion.click();
    await expect(byExclusion).toHaveAttribute("aria-pressed", "true");
    const restricted = page.waitForResponse(
      (res) =>
        ["POST", "PUT"].includes(res.request().method()) &&
        /\/tagging-rules\/rules(\/\d+)?$/.test(res.url()),
    );
    await queue.getByRole("button", { name: /Apply/ }).click();
    // The backend accepts it: the filters themselves now rule out an overlap.
    expect((await restricted).ok()).toBeTruthy();
    const rulesWithSplit = JSON.stringify(
      await (await request.get(`${API_BASE}/tagging-rules/rules`, demo)).json(),
    );
    expect(rulesWithSplit).toContain("RAANANA");
    expect(rulesWithSplit).toMatch(/"field":\s*"description",\s*"operator":\s*"not_contains"/);

    // --- Closing returns to the table, whose banner shows the new count ---
    await page.keyboard.press("Escape");
    await expect(queue).toHaveCount(0);
    await expect(page.getByTestId("uncategorized-banner")).toContainText(
      /\d+ transactions? to categorize/,
    );
  });

  test("a conflict settled by an amount split narrows both rules", async ({ page, request }) => {
    await resetDemoData();
    const rules = async (): Promise<{ category: string; tag: string; conditions: unknown }[]> =>
      (await request.get(`${API_BASE}/tagging-rules/rules`, demo)).json();
    const gymBefore = (await rules()).find((rule) => rule.tag === "Gym");
    expect(JSON.stringify(gymBefore)).not.toContain('"amount"');

    await page.goto("/transactions?untagged=1&review=1");
    const queue = page.getByTestId("tag-review-queue");
    const currentCard = queue.getByTestId("tag-review-current");
    await expect(currentCard).toBeVisible({ timeout: 45_000 });
    for (let i = 0; i < 20 && !(await currentCard.innerText()).includes("CASTRO"); i += 1) {
      await page.keyboard.press("s");
    }
    await expect(currentCard).toContainText("CASTRO");

    // "SHI" (faSHIon) is also in the gym's "memberSHIp" charges, which are
    // all larger than this one — so the amount tells the two rules apart.
    await queue.getByRole("checkbox").check();
    await queue.getByTestId("tag-review-match").fill("SHI");
    await queue.getByRole("button", { name: "Select category" }).click();
    await page.getByRole("option", { name: /Shopping/ }).click();
    await queue.getByRole("button", { name: "Select tag" }).click();
    await page.getByRole("listbox").getByRole("option").first().click();
    const conflict = queue.getByTestId("tag-review-conflict");
    await expect(conflict).toContainText("Health / Gym");
    const byAmount = conflict.getByTestId("tag-review-resolve-amount");
    await expect(byAmount).toContainText("Health / Gym");
    await byAmount.click();

    const saves: number[] = [];
    page.on("response", (res) => {
      if (res.request().method() !== "GET" && /\/tagging-rules\/rules(\/\d+)?$/.test(res.url())) {
        saves.push(res.status());
      }
    });
    await queue.getByRole("button", { name: /Apply/ }).click();
    // Two writes, both accepted: the gym rule narrowed, then the new rule.
    await expect.poll(() => saves).toEqual([200, 200]);

    const after = await rules();
    const gym = JSON.stringify(after.find((rule) => rule.tag === "Gym"));
    expect(gym).toContain("HOLMES PLACE");
    expect(gym).toMatch(/"field":\s*"amount"/);
    const shopping = JSON.stringify(after.filter((rule) => rule.category === "Shopping"));
    expect(shopping).toContain("SHI");
    expect(shopping).toMatch(/"field":\s*"amount"/);
  });

  test("a row two rules disagree about offers both rules' tags", async ({ page }) => {
    // Rules that overlap today are refused on save, so the second rule is
    // added to the list the browser reads: the state a later scrape leaves.
    await page.route("**/api/tagging-rules/rules", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const rules = await response.json();
      rules.push({
        id: 9001,
        name: "Deals",
        category: "Shopping",
        tag: "Online",
        conditions: { type: "CONDITION", field: "description", operator: "contains", value: "DEAL" },
      });
      await route.fulfill({ response, json: rules });
    });

    await page.goto("/transactions?untagged=1&review=1");
    const queue = page.getByTestId("tag-review-queue");
    const currentCard = queue.getByTestId("tag-review-current");
    await expect(currentCard).toBeVisible({ timeout: 45_000 });
    for (let i = 0; i < 20 && !(await currentCard.innerText()).includes("SHUFERSAL DEAL"); i += 1) {
      await page.keyboard.press("s");
    }
    await expect(currentCard).toContainText("SHUFERSAL DEAL");

    await expect(queue.getByTestId("tag-review-rules-disagree")).toContainText("2 of your rules");
    const offered = queue.getByTestId("tag-review-suggestion");
    await expect(offered.nth(0)).toContainText("Groceries");
    await expect(offered.nth(1)).toContainText("Online");
  });
});

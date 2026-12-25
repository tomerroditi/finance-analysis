import { test, expect } from "@playwright/test";
import { navigateTo, enableDemoMode, resetDemoData } from "./helpers";

/**
 * E2E coverage for the auto-tagging rules manager + rule editor, consolidated
 * onto as few (expensive) page loads as possible:
 *
 *  1. Rule management lives in a full-screen manager opened from the
 *     "Auto-Tagging Rules" launcher on the Categories page (not a cramped
 *     inline section).
 *  2. A new rule's conditions group (and any nested group) defaults to OR.
 *  3. The editor's matching-transactions preview is not capped at 50 rows.
 *  4. The `service` rule-condition field used to offer text operators
 *     (contains, starts_with, ends_with) that the backend silently ignores —
 *     it only honors `service` with `equals`. The field is now restricted to a
 *     single `equals` operator and defaults to it on selection.
 *  5. The apply-rules success message goes through i18n with a {{count}}
 *     interpolation — the flow must surface a localized toast with no raw
 *     translation-key leak.
 *
 * The rule editor renders the condition form in two layout variants
 * (mobile + desktop), so option locators are filtered to the visible one.
 */

test.describe("Auto-tagging rules manager + editor", () => {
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

  test("manager opens full-screen; editor defaults to OR, previews uncapped, restricts the service operator", async ({
    page,
  }) => {
    await navigateTo(page, "/categories");

    // The launcher card opens the full-screen rules manager.
    await page.getByRole("button", { name: /Auto-Tagging Rules/i }).click();
    const manager = page.locator(
      '[role="dialog"][aria-labelledby="rules-manager-title"]',
    );
    await expect(manager).toBeVisible({ timeout: 10_000 });

    // It opens full-screen, not as a cramped inline section.
    const managerBox = await manager.boundingBox();
    expect(managerBox?.height ?? 0).toBeGreaterThan(500);

    // The "New Rule" button in the manager opens the rule editor.
    await manager.getByRole("button", { name: /^New rule$/ }).click();
    const modal = page.locator(".modal-overlay").last();
    await expect(modal).toBeVisible();

    // Top-level conditions group defaults to "OR (Any match)".
    await expect(
      modal.getByRole("button", { name: /OR \(Any match\)/i }).first(),
    ).toBeVisible({ timeout: 5_000 });

    // --- Preview is not capped at 50 ---
    // Pick the visible Value input (there can be a duplicate hidden one for
    // the mobile layout) and type a merchant with many demo transactions.
    const valueInput = modal
      .locator('input[placeholder="Value"]:visible')
      .first();
    await expect(valueInput).toBeVisible();
    await valueInput.fill("WOLT");

    // Debounce in the modal is 300ms; wait for the preview query.
    await page.waitForResponse(
      (res) =>
        res.url().includes("/api/tagging-rules/rules/preview") &&
        res.request().method() === "POST",
    );

    // The matches count and the rendered row count should both exceed 50,
    // proving the previous 50-row cap is gone.
    const matchesLabel = modal.getByText(/\d+\s*matches/).first();
    await expect(matchesLabel).toBeVisible();
    const labelText = await matchesLabel.textContent();
    const matchCount = parseInt(labelText?.match(/(\d+)/)?.[1] ?? "0", 10);
    expect(matchCount).toBeGreaterThan(50);

    // The modal's preview table should render every match.
    const previewRows = modal.locator("table tbody tr");
    await expect(previewRows).toHaveCount(matchCount);

    // --- Other rules this one runs into are named before saving ---
    // Nothing is said until the rule has a pair to disagree with.
    await expect(modal.getByTestId("rule-possible-overlap")).toHaveCount(0);
    await modal.getByRole("button", { name: /^Category/ }).click();
    await page.getByRole("option", { name: /Shopping/ }).click();
    await modal.getByRole("button", { name: /^Tag/ }).click();
    await page.getByRole("option").filter({ visible: true }).first().click();
    // A text no charge carries yet, but that shares a word with the gas
    // rule's "PAZ": likely to collide later, so a note — not a block.
    await valueInput.fill("PAZ YELLOW");
    const likely = modal.getByTestId("rule-possible-overlap");
    await expect(likely).toContainText("Transportation / Gas");
    await expect(modal.getByTestId("rule-current-conflict")).toHaveCount(0);
    // The gas rule's own text matches its charges today: a conflict.
    await valueInput.fill("PAZ");
    await expect(modal.getByTestId("rule-current-conflict")).toContainText(
      "Transportation / Gas",
    );
    await expect(likely).toHaveCount(0);

    // --- Adding a nested group also defaults to OR (consistency) ---
    await modal
      .getByRole("button", { name: /^\+ Group$|^Group$/ })
      .first()
      .click();
    await expect(
      modal.getByRole("button", { name: /OR \(Any match\)/i }),
    ).toHaveCount(2, { timeout: 5_000 });

    // --- Service field exposes only the Equals operator ---
    // The first condition row defaults to field=Description, operator=Contains.
    // Switch the field dropdown to "Service".
    await modal
      .getByRole("button", { name: /^Description$/ })
      .first()
      .click();
    await page
      .getByRole("option", { name: /^Service$/ })
      .filter({ visible: true })
      .first()
      .click();

    // After selecting Service, the operator must reset to "Equals" — the only
    // operator the backend honors for the service field.
    const operatorTrigger = modal
      .getByRole("button", { name: /^Equals$/ })
      .first();
    await expect(operatorTrigger).toBeVisible();

    // The operator dropdown must offer exactly one option: Equals. The old
    // behavior also exposed contains / starts_with / ends_with.
    await operatorTrigger.click();
    const options = page.getByRole("option").filter({ visible: true });
    await expect(options).toHaveCount(1);
    await expect(options.first()).toHaveText(/Equals/);

    await page.keyboard.press("Escape");

    // --- Amount takes a negative value without a minus key ---
    // Android's decimal keypad has no "-", so the amount input carries a ±
    // button that flips the sign of what was typed.
    await modal.getByRole("button", { name: /^Service$/ }).first().click();
    await page
      .getByRole("option", { name: /^Amount$/ })
      .filter({ visible: true })
      .first()
      .click();
    const amountInput = modal
      .locator('input[placeholder="Value"]:visible')
      .first();
    await expect(amountInput).toHaveAttribute("inputmode", "decimal");
    await amountInput.fill("100");
    const signToggle = modal
      .getByRole("button", { name: "Flip sign (+/−)" })
      .first();
    await signToggle.click();
    await expect(amountInput).toHaveValue("-100");
    await expect(signToggle).toHaveAttribute("aria-pressed", "true");
    await signToggle.click();
    await expect(amountInput).toHaveValue("100");
  });

  test("applying rules says it is running and what it tagged; a new category stays picked", async ({
    page,
  }) => {
    await navigateTo(page, "/categories");

    // Open the rules manager, then apply all rules.
    await page.getByRole("button", { name: /Auto-Tagging Rules/i }).click();
    await page.getByRole("button", { name: /^Apply rules$/ }).click();

    // The success toast goes through i18n: "Applied rules! N tagged." It must
    // render real copy, never the raw key path.
    await expect(page.getByText(/Applied rules!/).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/transactions\.autoTagging\./)).toHaveCount(0);

    // --- One rule's Apply is busy until the server answers, so a second
    // click cannot send the same bulk retag again ---
    const manager = page.getByRole("dialog", { name: "Auto-tagging rules" });
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(/\/api\/tagging-rules\/rules\/\d+\/apply/, async (route) => {
      await held;
      await route.continue();
    });
    const applyOne = manager.getByTestId("rule-card").first().getByTitle("Apply rule");
    await applyOne.click();
    await expect(applyOne).toHaveAttribute("aria-busy", "true");
    await expect(applyOne).toBeDisabled();
    answer();
    await expect(applyOne).toBeEnabled();

    // --- A category created in the editor has no tag yet, and still shows
    // as the one picked ---
    await manager.getByRole("button", { name: "New rule" }).click();
    const editor = page.getByRole("dialog", { name: "Create rule" });
    const picker = editor.getByRole("button", { name: /^Category/ }).filter({ visible: true });
    await picker.click();
    const listbox = page.getByRole("listbox");
    await listbox.getByRole("button", { name: "Create new" }).click();
    await listbox.getByPlaceholder("Enter name...").fill("Rule Hobby");
    await listbox.getByRole("button", { name: "Save" }).click();
    await expect(picker).toContainText("Rule Hobby");
  });
});

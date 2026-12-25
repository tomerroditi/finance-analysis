import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { API_BASE, enableDemoMode, navigateTo, resetDemoData } from "./helpers";

const NAME = "E2E Unsaved";
const DEMO = { "X-FAD-Demo": "1" };

interface AccountRow {
  account_name: string;
  storage_mode: string;
  needs_reentry: boolean;
}

async function savedAccount(page: Page) {
  const rows: AccountRow[] = await (
    await page.request.get(`${API_BASE}/credentials/accounts`, { headers: DEMO })
  ).json();
  return rows.find((r) => r.account_name === NAME);
}

async function savedDetails(page: Page) {
  return (
    await page.request.get(`${API_BASE}/credentials/banks/leumi/${encodeURIComponent(NAME)}`, {
      headers: DEMO,
    })
  ).json();
}

test.describe("Accounts that do not save their whole login", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });
  test.afterAll(async () => {
    await resetDemoData();
  });

  test("the password is asked for at each sync, then every detail is", async ({ page }) => {
    await enableDemoMode(page);
    await navigateTo(page, "/data-sources");

    // --- connect without saving the password ---
    await page.getByRole("button", { name: "Connect account", exact: true }).click();
    await page.getByRole("button", { name: /Bank account/ }).click();
    await page.getByRole("img", { name: "Leumi" }).last().click();
    const form = page.locator(".modal-overlay");
    await form.getByLabel("Display name").fill(NAME);
    await expect(form.getByLabel("Password", { exact: true })).toBeVisible();
    await form.getByRole("radio", { name: /Don't save the password/ }).check();
    await expect(form.getByLabel("Password", { exact: true })).toHaveCount(0);
    await form.getByLabel("Username").fill("leumi-user");
    await form.getByRole("button", { name: "Finish setup" }).click();

    const card = page.locator(".group", { has: page.getByRole("heading", { name: NAME }) });
    await expect(card.getByTestId("asks-at-sync-chip")).toBeVisible();
    await expect(card.getByTestId("auto-sync-chip")).toHaveCount(0);
    await expect(card.getByTestId("needs-reentry-badge")).toHaveCount(0);
    expect(await savedDetails(page)).toEqual({ username: "leumi-user", password: "" });

    // --- a sync asks for it, sends it once, and saves nothing ---
    await card.getByRole("button", { name: "Sync this source" }).click();
    const prompt = page.getByTestId("credential-prompt");
    await expect(prompt.getByLabel("Password", { exact: true })).toBeFocused();
    await expect(prompt.getByLabel("Username")).toHaveCount(0);
    const start = page.waitForRequest("**/api/scraping/start");
    await page.keyboard.type("typed-pw");
    await page.keyboard.press("Enter");
    expect((await start).postDataJSON()).toMatchObject({
      account: NAME,
      credentials: { password: "typed-pw" },
    });
    await expect(prompt).toHaveCount(0);
    await expect(card.getByText("Synced", { exact: true })).toBeVisible({ timeout: 30_000 });
    expect(await savedDetails(page)).toEqual({ username: "leumi-user", password: "" });

    // --- the next sync asks again; Escape drops it ---
    await card.getByRole("button", { name: "Sync this source" }).click();
    await expect(prompt.getByLabel("Password", { exact: true })).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);

    // --- switch to saving nothing: the username goes too ---
    await card.getByRole("button", { name: "Edit account" }).click();
    await expect(form.getByRole("radio", { name: /Don't save the password/ })).toBeChecked();
    await form.getByRole("radio", { name: /Don't save any login details/ }).check();
    await expect(form.getByLabel("Username")).toHaveCount(0);
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form).toHaveCount(0);
    expect(await savedDetails(page)).toEqual({ password: "" });
    expect(await savedAccount(page)).toMatchObject({
      storage_mode: "nothing",
      needs_reentry: false,
    });
    await card.getByRole("button", { name: "Sync this source" }).click();
    await expect(prompt.getByLabel("Username")).toBeVisible();
    await prompt.getByRole("button", { name: "Cancel" }).click();

    // --- going back to saving everything needs every detail ---
    await card.getByRole("button", { name: "Edit account" }).click();
    await form.getByRole("radio", { name: /Save everything/ }).check();
    const save = form.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    await form.getByLabel("Username").fill("leumi-user");
    await form.getByLabel("Password", { exact: true }).fill("kept-pw");
    await save.click();
    await expect(card.getByTestId("asks-at-sync-chip")).toHaveCount(0);
    expect(await savedDetails(page)).toEqual({
      username: "leumi-user",
      password: "__unchanged__",
    });
  });
});

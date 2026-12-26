import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, resetDemoData } from "./helpers";

const WAITING_PROCESS_ID = 7101;

test.describe("Automatic sync and the notification code prompt", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("every account follows the default schedule unless it has its own", async ({
    page,
  }) => {
    await navigateTo(page, "/data-sources");

    // --- default: weekly on every account ---
    const chips = page.getByTestId("auto-sync-chip");
    await expect(chips.first()).toBeVisible();
    await expect(chips.first()).toContainText("Weekly");

    // --- give one account a schedule of its own ---
    await chips.first().click();
    const dialog = page.getByTestId("sync-schedule-modal");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Default \(Weekly, from 09:00\)/ }).click();
    await page.getByRole("option", { name: "Daily" }).click();

    const save = page.waitForResponse(
      (r) => r.url().includes("/api/sync-schedules") && r.request().method() === "PUT",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await save).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();
    await expect(chips.first()).toContainText("Daily");

    // --- persisted server-side ---
    await page.reload();
    await expect(chips.first()).toContainText("Daily");

    // --- a new default moves the other accounts, not that one ---
    const defaultButton = page.getByTestId("default-schedule");
    const defaultDialog = page.getByTestId("default-schedule-modal");
    const pickDefault = async (from: string, to: string) => {
      await defaultButton.click();
      await defaultDialog.getByRole("button", { name: from }).click();
      await page.getByRole("option", { name: to }).click();
    };
    await pickDefault("Weekly", "Every 2 weeks");
    await defaultDialog.getByRole("button", { name: "Save" }).click();
    await expect(defaultDialog).toBeHidden();
    await expect(defaultButton).toContainText("Every 2 weeks");
    await expect(chips.nth(1)).toContainText("Every 2 weeks");
    await expect(chips.first()).toContainText("Daily");

    // --- back to the default from the account's own dialog ---
    await chips.first().click();
    await dialog.getByRole("button", { name: "Daily" }).click();
    await page.getByRole("option", { name: /^Default/ }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(chips.first()).toContainText("Every 2 weeks");

    // --- or every account at once, from the default's ---
    await chips.first().click();
    await dialog.getByRole("button", { name: /Default \(Every 2 weeks, from 09:00\)/ }).click();
    await page.getByRole("option", { name: "Monthly" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(chips.first()).toContainText("Monthly");
    await pickDefault("Every 2 weeks", "Every 3 days");
    await defaultDialog.getByRole("checkbox").check();
    await defaultDialog.getByRole("button", { name: "Save" }).click();
    await expect(chips.filter({ hasText: "Every 3 days" })).toHaveCount(await chips.count());
  });

  test("an open page refreshes when an account synced while nobody was looking", async ({
    page,
  }) => {
    // An automatic sync that starts and ends while the phone is asleep is
    // never live in this tab; the accounts' last sync times are the only
    // sign of it.
    let lastSync = "2026-01-05T09:00:00";
    await page.route("**/api/scraping/last-scrapes", (route) =>
      route.fulfill({
        json: [
          {
            service: "banks",
            provider: "hapoalim",
            account_name: "E2E Asleep Account",
            last_scrape_date: lastSync,
          },
        ],
      }),
    );
    const firstLook = page.waitForResponse("**/api/scraping/last-scrapes");
    await navigateTo(page, "/transactions");
    await firstLook;
    await expect(page.locator("table tbody tr").first()).toBeVisible();
    // Everything the page asks for on its own must be in, or one of those
    // reads would pass for the refresh.
    await page.waitForLoadState("networkidle");

    lastSync = "2026-01-06T09:00:00";
    const refreshed = page.waitForRequest(
      (r) => r.method() === "GET" && new URL(r.url()).pathname === "/api/transactions/",
    );
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await refreshed;
  });

  test("a notification link opens the code dialog and submits the code", async ({ page }) => {
    // Demo scrapers never park on an OTP prompt, so the waiting scrape is
    // stubbed — as in scrape-all-dedupe.spec.ts.
    await page.route("**/api/scraping/active", (route) =>
      route.fulfill({
        json: [
          {
            process_id: WAITING_PROCESS_ID,
            service: "banks",
            provider: "onezero",
            account_name: "E2E OTP Account",
            status: "waiting_for_2fa",
          },
        ],
      }),
    );
    await page.route("**/api/scraping/status*", (route) =>
      route.fulfill({ json: { status: "waiting_for_2fa" } }),
    );
    let submitted: { code?: string } | null = null;
    let refuse = true;
    await page.route("**/api/scraping/2fa", (route) => {
      submitted = route.request().postDataJSON() as { code?: string };
      return refuse
        ? route.fulfill({ status: 500, json: { detail: "Internal server error" } })
        : route.fulfill({ json: { status: "ok" } });
    });

    await navigateTo(page, `/data-sources?otp=${WAITING_PROCESS_ID}`);
    const prompt = page.getByTestId("otp-prompt");
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("E2E OTP Account");

    const input = prompt.getByRole("textbox", { name: "Verification code" });
    await expect(input).toHaveAttribute("autocomplete", "one-time-code");
    await input.fill("123456");
    await prompt.getByRole("button", { name: "Verify" }).click();

    // --- a refused submit keeps the dialog and the typed code ---
    await expect(page.getByText(/Couldn't send the code/)).toBeVisible();
    await expect(input).toHaveValue("123456");

    refuse = false;
    submitted = null;
    await prompt.getByRole("button", { name: "Verify" }).click();
    await expect(prompt).toBeHidden();
    await expect.poll(() => submitted?.code).toBe("123456");
  });

  test("a stale code link says so, and Settings offers notifications", async ({ page }) => {
    await navigateTo(page, "/data-sources?otp=99999");
    const prompt = page.getByTestId("otp-prompt");
    await expect(prompt).toContainText("no longer waiting");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(prompt).toBeHidden();

    await navigateTo(page, "/settings?tab=alerts");
    const section = page.getByTestId("settings-notifications");
    await expect(section).toBeVisible();
    await expect(section).toContainText("Notifications");
    // The dev server registers no service worker, so the section explains
    // what the device needs instead of offering a switch that cannot work.
    await expect(section.getByTestId("push-unavailable")).toBeVisible();
  });
});

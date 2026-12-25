import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { chooseCardAction, enableDemoMode, navigateTo, resetDemoData } from "./helpers";

const FIXTURE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "import-sample.csv",
);
const NAME = "E2E travel card";

test.describe("Import from a file", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("adds an account from a file, skips what it already has, and deletes it", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await navigateTo(page, "/data-sources");

    // --- the connect wizard leads to it, and Back closes it ---
    await page.getByRole("button", { name: "Connect account", exact: true }).click();
    await page.getByRole("button", { name: /^Import from a file/ }).click();
    const dialog = page.getByRole("dialog", { name: "Import from a file" });
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/data-sources$/);

    // --- name it, give it a file, say what the columns are ---
    await page.getByRole("button", { name: "Connect account", exact: true }).click();
    await page.getByRole("button", { name: /^Import from a file/ }).click();
    await dialog.getByRole("button", { name: "Bank account" }).click();
    await dialog.getByLabel("Bank or company").fill("Revolut");
    await dialog.getByLabel("Account name").fill(NAME);
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByLabel("File to import").setInputFiles(FIXTURE);
    await dialog.getByLabel("Date column").selectOption("date");
    await dialog.getByLabel("Description column").selectOption("description");
    await dialog.getByLabel("Amount column").selectOption("amount");
    await expect(dialog.getByRole("cell", { name: "Coffee shop" })).toBeVisible();
    await dialog.getByRole("button", { name: "Import transactions" }).click();

    // --- its card is there, dated today ---
    await expect(page.getByText(/^3 new transactions imported/)).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toHaveCount(0);
    const card = page.getByTestId("imported-account-card").filter({ hasText: NAME });
    await expect(card.getByText("Last import: Today")).toBeVisible();

    // --- a bank balance can be set without a sync ---
    await card.getByRole("button", { name: "Set balance" }).click();
    const balance = page.getByRole("dialog");
    await balance.getByRole("spinbutton").fill("4321");
    await balance.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText(/4,321/)).toBeVisible({ timeout: 30_000 });

    // --- the same file again adds nothing ---
    await card.getByLabel("File to import").setInputFiles(FIXTURE);
    await expect(page.getByText(/^0 new transactions imported\. Already here: 3/)).toBeVisible({
      timeout: 30_000,
    });

    // --- deleting it takes its transactions ---
    await chooseCardAction(page, card, "Delete account");
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText(/3 transactions were deleted/)).toBeVisible({ timeout: 30_000 });
    await expect(card).toHaveCount(0);
  });
});

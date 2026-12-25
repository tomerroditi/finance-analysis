import { test, expect } from "@playwright/test";
import { enableDemoMode, navigateTo, resetDemoData } from "./helpers";

/**
 * Payments a loan has no transaction for: filled in from its plan, or added
 * by hand. Writes to the demo database, so it stays out of READ_ONLY_SPECS.
 */
test.describe("Loan payments recorded by hand", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test("a loan's missing payments are reviewed, filled in, changed and removed", async ({
    page,
  }) => {
    await enableDemoMode(page);
    await navigateTo(page, "/liabilities");

    // The clearing-house loan: its balance is reported, no payment is on file.
    const card = page.locator("div.group", {
      has: page.getByTestId("liability-clearing-house-badge"),
    });
    await expect(card).toContainText("0 of 60 payments");
    await expect(card).toContainText("31,867");
    await card.getByRole("button", { name: "Analysis" }).click();
    const analysis = page.getByRole("dialog", { name: /Tech Company/ });
    const offer = analysis.getByTestId("missing-payments");
    await expect(offer).toContainText(/\d+ scheduled payments have nothing on file/);
    const offered = Number((await offer.textContent())!.match(/\d+/)![0]);

    // --- the fill is a preview: rows can be changed or left out ---
    await offer.getByRole("button", { name: "Review and fill" }).click();
    const fill = page.getByRole("dialog", { name: "Fill in missing payments" });
    const rows = fill.getByTestId("fill-payment-row");
    await expect(rows).toHaveCount(offered);
    const save = fill.getByRole("button", { name: /^Save \d+ payments?$/ });
    await expect(save).toHaveText(`Save ${offered} payments`);

    await rows.nth(0).getByRole("checkbox").uncheck();
    await expect(save).toHaveText(`Save ${offered - 1} payments`);
    const secondAmount = rows.nth(1).getByLabel("Amount paid");
    await secondAmount.fill("");
    await expect(rows.nth(1).getByRole("alert")).toBeVisible();
    await expect(save).toBeDisabled();
    await secondAmount.fill("700");

    // --- one write saves them all, and touches the loan reads alone ---
    const writes: string[] = [];
    const reads: string[] = [];
    page.on("request", (request) => {
      if (!request.url().includes("/api/")) return;
      const path = new URL(request.url()).pathname;
      (request.method() === "GET" ? reads : writes).push(path);
    });
    await save.click();
    await expect(fill).toBeHidden();
    await expect(offer).toContainText("1 scheduled payment has nothing on file");
    expect(writes).toHaveLength(1);
    expect(reads.filter((path) => !/liabilities|fire/.test(path))).toEqual([]);

    // --- they are marked as the user's, and the reported balance stands ---
    const added = analysis.getByTestId("recorded-payments");
    await expect(added).toContainText("Payments you added");
    await expect(analysis.getByText("Added by you").first()).toBeVisible();
    await expect(analysis.getByTestId("loan-headline")).toContainText(
      `${offered - 1} of 60 payments`,
    );

    // --- a payment by hand takes the month that is still empty ---
    await added.getByRole("button", { name: "Add a payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a payment" });
    await dialog.getByLabel("Payment date").fill("2001-01-01");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await offer.getByRole("button", { name: "Review and fill" }).click();
    const firstDate = await fill.getByLabel("Payment date").inputValue();
    await fill.getByRole("button", { name: "Cancel" }).click();

    await added.getByRole("button", { name: "Add a payment" }).click();
    await dialog.getByLabel("Payment date").fill(firstDate);
    await dialog.getByLabel("Amount paid").fill("650");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(offer).toHaveCount(0);
    await added.getByRole("button", { name: `Show all ${offered}` }).click();
    const byHand = added.getByRole("listitem").filter({ hasText: "650" });
    await expect(byHand).toHaveCount(1);

    // --- it can be corrected and removed ---
    await byHand.getByRole("button", { name: "Edit payment" }).click();
    const edit = page.getByRole("dialog", { name: "Edit payment" });
    await expect(edit.getByLabel("Payment date")).toHaveValue(firstDate);
    await edit.getByLabel("Amount paid").fill("655");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden();
    const corrected = added.getByRole("listitem").filter({ hasText: "655" });
    await corrected.getByRole("button", { name: "Remove payment" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(corrected).toHaveCount(0);
    await expect(offer).toContainText("1 scheduled payment has nothing on file");

    // --- the card behind the dialog follows ---
    await page.keyboard.press("Escape");
    await expect(analysis).toBeHidden();
    await expect(card).toContainText(`${offered - 1} of 60 payments`);
  });
});

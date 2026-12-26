import { test, expect } from "@playwright/test";
import {
  addBankAccount,
  API_BASE,
  chooseCardAction,
  demoApi,
  enableDemoMode,
  expectPageTitle,
  navigateTo,
  removeBankAccount,
  resetDemoData,
  sourceCard,
} from "./helpers";

test.describe("DataSources", () => {
  test.beforeAll(async () => {
    await resetDemoData();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("a card marked canceled leaves the list until it is restored from the same menu", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await navigateTo(page, "/data-sources");
    const row = sourceCard(page, "Family Card").getByTestId("card-billing-row");
    await expect(row).toContainText(/Next bill /);

    // The write is held, so what shows is the answer to the click itself.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/card-billing/canceled", async (route) => {
      await held;
      await route.continue();
    });
    await chooseCardAction(page, sourceCard(page, "Family Card"), /as canceled$/);
    await expect(row).toHaveCount(0);
    const saved = page.waitForResponse("**/api/card-billing/canceled");
    release();
    expect((await saved).ok()).toBe(true);

    const listed = page.waitForResponse("**/api/card-billing/");
    await page.reload();
    await listed;
    await expect(sourceCard(page, "Family Card")).toBeVisible();
    await expect(row).toHaveCount(0);

    await chooseCardAction(page, sourceCard(page, "Family Card"), /^Restore canceled/);
    await expect(row).toContainText(/Next bill /);
  });

  // Read-only page smoke + provider logos + the Connect Account chooser, all
  // against one rendered page — a single navigation covers all of them.
  test("page, account-card logos, and the connect-account modal on one load", async ({
    page,
  }) => {
    await navigateTo(page, "/data-sources");
    await expectPageTitle(page, /Data sources/);
    await expect(page.locator("main")).toBeVisible();

    // The four demo accounts (Hapoalim, Max, Visa Cal, Pension Clearing House) each render
    // a <ProviderLogo> with alt text set to the humanized provider name. We
    // verify the image actually loaded — naturalWidth > 0 only holds once the
    // browser has decoded a real image, so a broken/missing logo would fail
    // here even with width/height set in HTML. (Vite inlines small SVGs as
    // data: URIs and emits larger ones as hashed assets, so checking the src
    // attribute itself isn't portable.)
    for (const alt of ["Hapoalim", "Max", "Visa Cal", "Pension Clearing House"]) {
      const img = page.getByRole("img", { name: alt }).first();
      await expect(img).toBeVisible();
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }

    // Step 1: open the connect-account modal — the chooser surfaces all
    // three top-level service types.
    await page
      .getByRole("button", { name: "Connect account", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: /connect new account/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /bank account/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /credit card/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^pension savings/i }),
    ).toBeVisible();

    // Step 2: a representative subset of banks should appear with their logos.
    // We don't enumerate all 11 — the goal is to lock in that the grid actually
    // renders ProviderLogo and the images aren't broken.
    await page.getByRole("button", { name: /Bank account/ }).click();
    for (const provider of ["Hapoalim", "Leumi", "Discount", "Mizrahi"]) {
      const img = page.getByRole("img", { name: provider }).last();
      await expect(img).toBeVisible();
    }

    // OneZero's OTP API only accepts +9725XXXXXXXX: the phone field carries a
    // fixed +972 prefix, folds a typed local 05X number into it, and blocks
    // saving anything that is not a full Israeli mobile number. Nothing is
    // submitted — Back leaves the form untouched.
    await page.getByRole("img", { name: "One Zero" }).last().click();
    const phoneInput = page.locator("#credential-phone");
    await expect(phoneInput).toBeVisible();
    await expect(page.getByText("+972", { exact: true })).toBeVisible();
    await page.getByPlaceholder(/My investment account/).fill("E2E OneZero");
    const finishButton = page.getByRole("button", { name: "Finish setup" });
    await phoneInput.fill("050123");
    await phoneInput.blur();
    await expect(phoneInput).toHaveValue("50123");
    await expect(page.getByText(/Enter an Israeli mobile number/)).toBeVisible();
    await expect(finishButton).toBeDisabled();
    await phoneInput.fill("050-1234567");
    await expect(phoneInput).toHaveValue("501234567");
    await expect(page.getByText(/Enter an Israeli mobile number/)).toHaveCount(0);
    await expect(finishButton).toBeEnabled();

    // The palette opened over the wizard takes its own Escape: what was typed
    // into the wizard is still there.
    await page.keyboard.press("Control+k");
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(phoneInput).toHaveValue("501234567");

    await page.getByRole("button", { name: "Back" }).click();

    // --- another provider starts from an empty form ---
    // Leumi and Mizrahi both ask for a username, so a login typed for one
    // used to show up, and be saved, under the other. The display name is
    // the first box and the username the second.
    const usernameInput = page.locator(".modal-overlay").getByRole("textbox").nth(1);
    await page.getByRole("img", { name: "Leumi" }).last().click();
    await expect(page.getByText(/Enter details for/)).toContainText("Leumi");
    await usernameInput.fill("leumi-user");
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("img", { name: "Mizrahi" }).last().click();
    await expect(page.getByText(/Enter details for/)).toContainText("Mizrahi");
    await expect(usernameInput).toHaveValue("");
    await page.getByRole("button", { name: "Back" }).click();

    // Bounce back to step 1 and try credit cards to make sure that grid wires
    // up too (different service key, different filename mappings — e.g. visa
    // cal has a space and Beyahad Bishvilha is a PNG instead of SVG).
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: /Credit card/ }).click();
    for (const provider of ["Max", "Visa Cal", "Isracard", "Amex"]) {
      const img = page.getByRole("img", { name: provider }).last();
      await expect(img).toBeVisible();
    }

    // Pension Savings offers the Pension Clearing House, and no longer HaPhoenix —
    // it is deprecated for new accounts. The check is on the chooser's
    // provider buttons, which no account card button names.
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByRole("button", { name: /^pension savings/i }).click();
    const clearingHouse = page.getByRole("button", { name: /Pension Clearing House/ });
    await expect(clearingHouse).toBeVisible();
    await expect(
      clearingHouse.getByRole("img", { name: "Pension Clearing House" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /HaPhoenix/ })).toHaveCount(0);
  });

  // An account whose stored details are unreadable on this machine (a data
  // dir moved from another device) must still be listed, carry a badge, and
  // open straight into the edit form with an explanation. Stubbed so no
  // backend write is needed to fake a broken keyring. Runs at phone size,
  // where the edit form is taller than the screen.
  test("flags an account needing re-entry and opens its edit form from the badge", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 480 });
    await page.route("**/api/credentials/accounts", async (route) => {
      const response = await route.fetch();
      const accounts: { provider: string; needs_reentry: boolean }[] =
        await response.json();
      await route.fulfill({
        response,
        json: accounts.map((a) => ({
          ...a,
          needs_reentry: a.provider === "hapoalim",
        })),
      });
    });

    await navigateTo(page, "/data-sources");

    const badge = page.getByTestId("needs-reentry-badge");
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveText("Re-enter details");

    await badge.click();
    await expect(
      page.getByRole("heading", { name: /edit connection/i }),
    ).toBeVisible();
    await expect(page.getByRole("status")).toContainText(
      "can't be read on this machine",
    );

    // On a short phone screen the edit form is taller than the viewport and
    // the page behind is scroll-locked, so the card itself must scroll —
    // it used to overflow off-screen, leaving the save button unreachable.
    const card = page
      .getByRole("heading", { name: /edit connection/i })
      .locator("xpath=ancestor::div[contains(@class, 'rounded-3xl')][1]");
    const box = await card.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(480);
    const save = page.getByRole("button", { name: "Save changes" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
  });

  test("the count in the navigation leads to the accounts that need a sync", async ({
    page,
  }) => {
    let lastFailed: string | null = null;
    await page.route("**/api/scraping/last-scrapes", async (route) => {
      const response = await route.fetch();
      const scrapes: { provider: string }[] = await response.json();
      const now = new Date().toISOString();
      await route.fulfill({
        response,
        json: scrapes.map((s) => ({
          ...s,
          last_scrape_date: s.provider === "hapoalim" ? "2020-01-01T00:00:00" : now,
          last_failed_date: s.provider === "hapoalim" ? lastFailed : null,
        })),
      });
    });
    const started: { provider: string }[] = [];
    await page.route("**/api/scraping/start", async (route) => {
      started.push(route.request().postDataJSON());
      await route.fulfill({ status: 500, json: { detail: "Internal server error" } });
    });
    await navigateTo(page, "/data-sources");

    await expect(
      page.locator("aside").getByRole("link", { name: /Data sources/ }),
    ).toContainText("1");
    const notice = page.getByTestId("stale-sources-notice");
    await expect(notice).toContainText("1 account needs a sync");
    await expect(notice).toContainText("Main Account (Hapoalim)");
    await expect(page.getByTestId("needs-sync-badge")).toHaveCount(1);

    // The button syncs the account that needs it, and only that one.
    await notice.getByRole("button", { name: "Sync now" }).click();
    await expect.poll(() => started.map((s) => s.provider)).toEqual(["hapoalim"]);
    // The server refused, and the page says which account did not start.
    await expect(page.getByRole("alert")).toContainText(
      "Couldn't start the sync: Main Account",
    );

    // Dismissing it clears the navigation's count too, and a reload does not
    // bring it back. The account itself stays marked.
    await notice.getByRole("button", { name: "Dismiss this reminder" }).click();
    const navLink = page.locator("aside").getByRole("link", { name: /Data sources/ });
    await expect(notice).toHaveCount(0);
    await expect(navLink).not.toContainText(/\d/);
    await page.reload();
    await expect(page.getByTestId("needs-sync-badge")).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    await expect(navLink).not.toContainText(/\d/);

    // A sync that fails after the dismissal brings the reminder back.
    lastFailed = new Date().toISOString();
    await page.reload();
    await expect(notice).toContainText("1 account needs a sync");
    await expect(navLink).toContainText("1");
  });

  test("pension savings wait a month before they count as overdue", async ({ page }) => {
    let days = 20;
    await page.route("**/api/scraping/last-scrapes", async (route) => {
      const response = await route.fetch();
      const scrapes: { service: string }[] = await response.json();
      const ago = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
      await route.fulfill({
        response,
        json: scrapes.map((s) => ({
          ...s,
          last_scrape_date: ago(s.service === "insurances" ? days : 0),
        })),
      });
    });
    await navigateTo(page, "/data-sources");
    await expect(page.getByRole("heading", { name: /The Cohens/ })).toBeVisible();
    await expect(page.getByTestId("auto-sync-chip").first()).toBeVisible();
    await expect(page.getByTestId("needs-sync-badge")).toHaveCount(0);

    days = 40;
    await page.reload();
    const notice = page.getByTestId("stale-sources-notice");
    await expect(notice).toContainText("The Cohens");
    await expect(notice).toContainText("over a month");
    await expect(page.getByTestId("needs-sync-badge")).toHaveCount(1);

    await navigateTo(page, "/");
    await expect(page.getByText("Not synced in over a month")).toBeVisible();
  });

  test("account details that fail to load say so and leave the page usable", async ({
    page,
  }) => {
    await page.route("**/api/credentials/banks/hapoalim/*", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 500, json: { detail: "Internal server error" } })
        : route.continue(),
    );
    await navigateTo(page, "/data-sources");

    await chooseCardAction(page, page.locator("div.group").first(), "View details");
    await expect(page.getByText(/Couldn't load this account's details/)).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/modal-open/);

    // The wizard opens as a new account, not as the one that failed.
    await page.getByRole("button", { name: "Connect account", exact: true }).click();
    await expect(page.getByRole("heading", { name: /connect new account/i })).toBeVisible();
    await expect(page.getByText("Choose service type")).toBeVisible();
  });

  test("opens the shared balance modal from the $ button and saves", async ({
    page,
  }) => {
    const provider = "onezero";
    const accountName = "E2E Balance Bank";
    const today = new Date().toISOString();

    // Seed a throwaway bank credential so a bank row (with the $ button) renders.
    await addBankAccount(accountName);

    try {
      // Deterministic scrape status + balance for the seeded account.
      await page.route("**/api/scraping/last-scrapes", async (route) => {
        await route.fulfill({
          json: [
            {
              service: "banks",
              provider,
              account_name: accountName,
              last_scrape_date: today,
            },
          ],
        });
      });
      await page.route("**/api/bank-balances/", async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            json: [
              {
                id: 99,
                provider,
                account_name: accountName,
                balance: 1000,
                prior_wealth_amount: 0,
                last_manual_update: null,
                last_scrape_update: today,
                balance_source: "scraped",
                last_drift: -2333.17,
              },
            ],
          });
        } else {
          await route.fulfill({
            json: {
              id: 99,
              provider,
              account_name: accountName,
              balance: 7777,
              prior_wealth_amount: 0,
              last_manual_update: today,
              last_scrape_update: today,
            },
          });
        }
      });

      await navigateTo(page, "/data-sources");

      // The bank reported this balance, and it was off from the transactions:
      // the card says where it came from and by how much the bank differed.
      await expect(page.getByTestId("bank-balance").first()).toHaveAttribute(
        "title",
        /Reported by the bank/,
      );
      await expect(page.getByTestId("balance-drift")).toContainText(
        /2,333.*less than the transactions/,
      );

      // Manual entry stays available over a scraped balance.
      // The seeded bank row's amber "$" button (enabled because scraped today).
      const setBtn = page
        .getByRole("button", { name: /^Set balance$/ })
        .first();
      await expect(setBtn).toBeEnabled();
      await setBtn.click();

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/net worth/i)).toBeVisible();

      const [req] = await Promise.all([
        page.waitForRequest(
          (r) =>
            r.url().includes("/api/bank-balances/") && r.method() === "POST",
        ),
        (async () => {
          await dialog.getByRole("spinbutton").fill("7777");
          await dialog.getByRole("button", { name: /^Save$/ }).click();
        })(),
      ]);
      expect(req.postDataJSON()).toEqual({
        provider,
        account_name: accountName,
        balance: 7777,
      });
      await expect(dialog).toBeHidden();
    } finally {
      await removeBankAccount(accountName);
    }
  });

  test("disconnecting an account forces an explicit keep-or-delete data choice", async ({
    page,
  }) => {
    // Two throwaway accounts so each branch gets a fresh card — confirming
    // consumes the account it was opened for.
    const keepAccount = "E2E Disconnect Keep";
    const wipeAccount = "E2E Disconnect Wipe";

    await addBankAccount(keepAccount);
    await addBankAccount(wipeAccount);

    try {
      await navigateTo(page, "/data-sources");

      // ---- Branch 1: the default must be non-destructive ----
      await chooseCardAction(page, sourceCard(page, keepAccount), "Disconnect account");

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const keepRadio = dialog.getByRole("radio", { name: /Keep my data/ });
      const wipeRadio = dialog.getByRole("radio", {
        name: /Delete everything/,
      });
      await expect(keepRadio).toBeChecked();
      await expect(wipeRadio).not.toBeChecked();
      // The irreversible-action warning belongs to the destructive branch only.
      await expect(dialog.getByRole("alert")).toHaveCount(0);

      // Hold back the refreshed list, so the next menu opens before it lands.
      let releaseList = () => {};
      const listHeld = new Promise<void>((resolve) => (releaseList = resolve));
      await page.route("**/api/credentials/accounts*", async (route) => {
        await listHeld;
        await route.continue();
      });

      const [keepReq] = await Promise.all([
        page.waitForRequest(
          (r) =>
            r.url().includes("/api/credentials/banks/") &&
            r.method() === "DELETE",
        ),
        dialog.getByRole("button", { name: "Disconnect, keep data" }).click(),
      ]);
      expect(new URL(keepReq.url()).searchParams.get("delete_data")).toBe(
        "false",
      );
      await expect(dialog).toBeHidden();

      // A menu open on a card below the disconnected one stays open when the
      // list refreshes, and follows its button up the page.
      const moreButton = sourceCard(page, wipeAccount).getByRole("button", {
        name: "More actions",
      });
      await moreButton.click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      releaseList();
      await expect(page.getByRole("heading", { name: keepAccount })).toHaveCount(0);
      await expect(menu).toBeVisible();
      await expect
        .poll(async () => {
          const button = (await moreButton.boundingBox())!;
          const panel = (await menu.boundingBox())!;
          const below = panel.y - (button.y + button.height);
          const above = button.y - (panel.y + panel.height);
          return Math.round(Math.max(below, above));
        })
        .toBe(4);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await page.unroute("**/api/credentials/accounts*");

      // ---- Branch 2: opting in flips the copy and the wire contract ----
      // Driven at phone height on purpose: the warning is revealed *below* the
      // scroll container's fold there, and used to stay clipped in half with
      // nothing prompting the user to scroll.
      await page.setViewportSize({ width: 375, height: 700 });
      await chooseCardAction(page, sourceCard(page, wipeAccount), "Disconnect account");
      await expect(dialog).toBeVisible();
      // A fresh open must not remember the previous session's choice.
      await expect(
        dialog.getByRole("radio", { name: /Keep my data/ }),
      ).toBeChecked();

      await dialog.getByRole("radio", { name: /Delete everything/ }).check();
      const warning = dialog.getByRole("alert");
      await expect(warning).toContainText(/cannot be undone/i);
      // 0.99, not 1: `scrollIntoView({ block: "nearest" })` aligns the element
      // flush with the container edge, and subpixel rounding leaves ~0.25px
      // out. Before the fix the ratio here was ~0.65 (clipped mid-sentence).
      await expect(warning).toBeInViewport({ ratio: 0.99 });

      const [wipeReq] = await Promise.all([
        page.waitForRequest(
          (r) =>
            r.url().includes("/api/credentials/banks/") &&
            r.method() === "DELETE",
        ),
        dialog
          .getByRole("button", { name: "Disconnect and delete data" })
          .click(),
      ]);
      expect(new URL(wipeReq.url()).searchParams.get("delete_data")).toBe(
        "true",
      );
      await expect(dialog).toBeHidden();

      // Both cards are gone from the list.
      await expect(
        page.getByRole("heading", { name: keepAccount }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: wipeAccount }),
      ).toHaveCount(0);
    } finally {
      await removeBankAccount(keepAccount);
      await removeBankAccount(wipeAccount);
    }
  });

  test("credential details API never returns plaintext secrets", async ({
    page,
  }) => {
    // Regression guard: GET /api/credentials/{service}/{provider}/{account}
    // used to return the keyring password as plaintext JSON. It must now be
    // masked with the __unchanged__ sentinel (or empty when nothing stored).
    const ctx = await demoApi();
    const res = await ctx.get(
      `${API_BASE}/credentials/banks/hapoalim/${encodeURIComponent("Main Account")}`,
    );
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(["__unchanged__", ""]).toContain(body.password);
    await ctx.dispose();

    // The edit form prefills from the masked payload: the password input must
    // hold the sentinel (rendered as a password field), never the real value,
    // and the reveal-password eye button must not be offered for it.
    await navigateTo(page, "/data-sources");
    await chooseCardAction(page, page.locator("div.group").first(), "Edit account");
    const passwordInput = page.locator('input[type="password"]').first();
    await expect(passwordInput).toBeVisible();
    const value = await passwordInput.inputValue();
    expect(["__unchanged__", ""]).toContain(value);
  });

  // Card anatomy at phone width. Every service must read the same way: an
  // identity row, then a metadata line, then the action buttons. Credit-card
  // and insurance cards used to let the last-scrape chip ride along beside
  // the buttons, because only bank cards had a balance filling that line.
  test("every card stacks metadata above its buttons, and the balance says what it is", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await navigateTo(page, "/data-sources");

    const cardFor = (name: string) => sourceCard(page, name);

    // The bank balance is a bare number without a word for what it counts.
    const bankCard = cardFor("Main Account");
    await expect(bankCard).toBeVisible();
    await expect(bankCard.getByText(/^Balance$|^יתרה$/)).toBeVisible();

    // One card per service: a bank (has a balance), a credit card and an
    // insurance account (both have none, which is what used to change the
    // layout).
    for (const name of ["Main Account", "Family Card", "The Cohens"]) {
      const card = cardFor(name);
      await expect(card).toBeVisible();
      // The heading over the group names the kind of account; a card doesn't.
      await expect(card.getByText(/(bank|credit card|insurance) account$/i)).toHaveCount(0);

      const status = card
        .getByText(/Yesterday|Never synced|אתמול|לא סונכרן/)
        .first();
      const actions = card.getByTitle(/Sync this source|שלוף מקור זה/);
      await expect(status).toBeVisible();
      await expect(actions).toBeVisible();

      const statusBox = await status.boundingBox();
      const actionsBox = await actions.boundingBox();
      expect(statusBox, `${name}: status box`).not.toBeNull();
      expect(actionsBox, `${name}: actions box`).not.toBeNull();
      // Separate rows: the status chip ends before the buttons begin.
      expect(
        statusBox!.y + statusBox!.height,
        `${name}: status must sit above the action buttons`,
      ).toBeLessThanOrEqual(actionsBox!.y);
    }

    // The select-source checkbox sits after the provider logo, not in a
    // column of its own ahead of it.
    const checkbox = bankCard.getByTestId("select-source");
    const logo = bankCard.getByRole("img").first();
    const checkboxBox = await checkbox.boundingBox();
    const logoBox = await logo.boundingBox();
    expect(checkboxBox!.x).toBeGreaterThan(logoBox!.x + logoBox!.width);

    // --- a credit card says when it bills, when next, and who pays it ---
    // Demo Mode moves every date by the days since the snapshot was built,
    // so the day itself and the bill match vary; the line's shape does not.
    const billing = cardFor("Family Card").getByTestId("card-billing-row");
    await expect(billing).toHaveCount(1);
    await expect(billing.getByTestId("card-billing-day")).toHaveText(/^Billing day: ~?\d{1,2}/);
    await expect(billing).toContainText(/Next bill /);
    await expect(billing.getByTestId("card-paid-from")).toHaveText(
      /^(Paid from Hapoalim · Main Account|Paying account not found)$/,
    );
    await expect(bankCard.getByTestId("card-billing")).toHaveCount(0);
  });
});

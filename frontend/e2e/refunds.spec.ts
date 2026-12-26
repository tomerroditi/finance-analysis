import { test, expect } from "@playwright/test";
import { API_BASE, demoApi, enableDemoMode, navigateTo, resetDemoData } from "./helpers";

/**
 * The Refunds view — a to-do list of the money still owed back.
 *
 * Three journeys:
 * 1. A waiting refund carries the incoming transaction that looks like its
 *    money ("This may be your refund") and links it in one click — asking
 *    first when the link would move the refund under the purchase's tag, and
 *    answering before the server does (the write is held). History keeps what
 *    is done: the linked lines with the "of <transaction amount>" hint
 *    (enrichment regression guard), the request note (PATCH) and the note on
 *    the money itself (PUT). A refund retagged after linking surfaces as the
 *    "tagged differently" notice, fixed from its preview.
 * 2. Everything else a card offers: money linked for only part of its amount
 *    is listed for linking to another purchase — or dismissed as not a refund
 *    and restored — the link dialog folds pay and
 *    transfers away and keeps the amount beside its button, and closing a
 *    refund lives in the card's labelled menu — after which the purchase's
 *    own row says it is closed, with nothing left to cancel there.
 * 3. A closed refund in History is not final: its amount can be edited, it
 *    can be reopened, and it can be removed.
 *
 * Mutating spec: seeds its own pending refunds via the API in beforeAll, on a
 * freshly reset demo database.
 */

interface ApiTxn {
  unique_id: number;
  source: string;
  amount: number;
  date?: string;
  category?: string | null;
  tag?: string | null;
  description?: string;
  desc?: string;
}

const descOf = (t: ApiTxn) => t.description ?? t.desc ?? "";

test.describe("Refunds view", () => {
  let expense1: ApiTxn;
  let expense2: ApiTxn;
  let expense3: ApiTxn;
  let income1: ApiTxn; // shared source funding p1, with leftover
  let income2: ApiTxn; // untouched txn whose amount exactly matches p2
  let p1Id: number;
  let p2Id: number;

  test.beforeAll(async () => {
    await resetDemoData();
    const request = await demoApi();

    const txns: ApiTxn[] = await (
      await request.get(`${API_BASE}/transactions/`)
    ).json();
    const pendings: { source_table: string; source_id: number }[] = await (
      await request.get(`${API_BASE}/pending-refunds/`)
    ).json();
    const sources: {
      refund_source: string;
      refund_transaction_id: number;
      total_allocated: number;
    }[] = await (
      await request.get(`${API_BASE}/pending-refunds/refund-sources`)
    ).json();

    const marked = new Set(
      pendings.map((p) => `${p.source_table}_${p.source_id}`),
    );
    const allocated = new Map(
      sources.map((s) => [
        `${s.refund_source}_${s.refund_transaction_id}`,
        s.total_allocated,
      ]),
    );
    const availOf = (t: ApiTxn) =>
      t.amount - (allocated.get(`${t.source}_${t.unique_id}`) ?? 0);

    const incomes = txns.filter(
      (t) => t.amount >= 20 && descOf(t).length > 2 && t.date,
    );
    // income1: has ≥20 available (funds p1's 7 with leftover to spare)
    income1 = incomes
      .filter((t) => availOf(t) >= 20)
      .sort((a, b) => a.amount - b.amount)[0];
    // income2: completely unallocated, distinct from income1 — its exact
    // amount becomes p2's expectation so it must surface as SUGGESTED.
    income2 = incomes
      .filter(
        (t) =>
          availOf(t) === t.amount &&
          t.unique_id !== income1.unique_id &&
          Math.abs(t.amount - 7) > 1,
      )
      .sort((a, b) => a.amount - b.amount)[0];
    expect(
      income1,
      "demo data must contain an available income txn",
    ).toBeTruthy();
    expect(
      income2,
      "demo data must contain an unallocated income txn",
    ).toBeTruthy();

    const expenses = txns.filter(
      (t) =>
        t.amount < -20 &&
        descOf(t).length > 2 &&
        !marked.has(`${t.source}_${t.unique_id}`) &&
        // The suggestion date rule only proposes refunds dated on/after the
        // expense — keep both seeds compatible with our chosen incomes.
        (!t.date || !income2.date || t.date <= income2.date),
    );
    expense1 = expenses[0];
    // p2's expectation is income2's exact amount, and a pending refund may
    // not expect back more than its source transaction was worth, so
    // expense2 has to be at least that large.
    expense2 = expenses.find(
      (t) =>
        descOf(t) !== descOf(expense1) &&
        Math.abs(t.amount) >= income2.amount &&
        // Tagged apart from income2, so linking them asks to retag.
        t.category !== income2.category,
    )!;
    expense3 = expenses.find(
      (t) => ![descOf(expense1), descOf(expense2)].includes(descOf(t)),
    )!;
    expect(
      expense1,
      "demo data must contain expense transactions",
    ).toBeTruthy();
    expect(
      expense2,
      "demo data must contain a second expense at least as large as income2",
    ).toBeTruthy();

    const r1 = await request.post(`${API_BASE}/pending-refunds/`, {
      data: {
        source_type: "transaction",
        source_id: expense1.unique_id,
        source_table: expense1.source,
        expected_amount: 7,
      },
    });
    expect(r1.ok()).toBeTruthy();
    p1Id = (await r1.json()).id;

    const r2 = await request.post(`${API_BASE}/pending-refunds/`, {
      data: {
        source_type: "transaction",
        source_id: expense2.unique_id,
        source_table: expense2.source,
        expected_amount: income2.amount,
      },
    });
    expect(r2.ok()).toBeTruthy();
    p2Id = (await r2.json()).id;

    const l1 = await request.post(`${API_BASE}/pending-refunds/${p1Id}/link`, {
      data: {
        refund_transaction_id: income1.unique_id,
        refund_source: income1.source,
        amount: 7,
        retag: true,
      },
    });
    expect(l1.ok()).toBeTruthy();
    await request.dispose();
  });

  test.beforeEach(async ({ page }) => {
    await enableDemoMode(page);
  });

  test("a waiting refund links its suggested money in one click; History keeps what is done", async ({
    page,
  }) => {
    // --- a page of its own in the navigation, no longer a Transactions filter ---
    await navigateTo(page, "/transactions");
    await expect(page.getByRole("button", { name: "All", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /Refunds/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Refunds" }).first().click();
    await expect(page).toHaveURL(/\/refunds$/);

    // --- what is owed, and how much of it is back ---
    const summary = page.getByTestId("refunds-summary");
    await expect(summary.getByText("Still owed to you")).toBeVisible();
    await expect(summary.getByText("Came back so far")).toBeVisible();

    // --- p2 waits, with the transfer of exactly its amount on the card ---
    const search = page.getByPlaceholder(/Search refunds/);
    await search.fill(descOf(expense2));
    const row2 = page.getByTestId("refund-row").first();
    await expect(row2.getByTestId("remaining-cell")).toContainText("still owed");
    const suggestion = row2.getByTestId("refund-suggestion");
    await expect(suggestion).toContainText("same amount");

    // --- one click links it; held, so the answer on screen is the client's ---
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/pending-refunds/${p2Id}/link`, async (route) => {
      await held;
      await route.continue();
    });
    await suggestion.getByRole("button", { name: /^Link / }).click();
    // The transfer is tagged apart from expense2: linking asks to move it first.
    await expect(
      page.getByText("Move the refund under the purchase's tag?"),
    ).toBeVisible();
    const linkResponse = page.waitForResponse(
      (r) =>
        r.url().includes(`/pending-refunds/${p2Id}/link`) &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Move and link" }).click();
    const inHistory = page.getByRole("button", { name: "1 match in History" });
    await expect(inHistory).toBeVisible();
    await expect(page.getByTestId("refund-row")).toHaveCount(0);
    release();
    const linkResp = await linkResponse;
    expect(linkResp.ok()).toBeTruthy();
    const linked = linkResp.request().postDataJSON();
    expect(linked.retag).toBe(true);
    expect(linked.amount).toBe(Math.round(income2.amount * 100) / 100);
    await expect(page.getByText(/is fully refunded — moved to History/)).toBeVisible();

    await inHistory.click();
    await expect(
      page.getByTestId("refund-row").first().getByTestId("remaining-cell"),
    ).toContainText("refunded in full");

    // --- p1 in History: the allocated amount + "of <txn>" hint ---
    await search.fill(descOf(expense1));
    const row1 = page.getByTestId("refund-row").first();
    await row1.getByRole("button").first().click(); // expand
    const received = row1.getByTestId("refund-received").first();
    await expect(received.getByText(/^of\s/)).toBeVisible();

    // --- the request's own note (PATCH) ---
    await row1.getByTestId("inline-note").first().click();
    const noteInput = row1.getByPlaceholder(/Add a short note/);
    await noteInput.fill("e2e recall note");
    const [patchResp] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes(`/pending-refunds/${p1Id}`) &&
          r.request().method() === "PATCH",
      ),
      noteInput.press("Enter"),
    ]);
    expect(patchResp.ok()).toBeTruthy();
    await expect(row1.getByText("e2e recall note")).toBeVisible();

    // --- a note on the money that came back: that transaction's own note ---
    await received.hover();
    await received.getByTestId("inline-note").click();
    const srcNoteInput = received.getByPlaceholder(/Add a short note/);
    await srcNoteInput.fill("shared source note");
    const [putResp] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith(`/transactions/${income1.unique_id}`) &&
          r.request().method() === "PUT",
      ),
      srcNoteInput.press("Enter"),
    ]);
    expect(putResp.ok()).toBeTruthy();
    await expect(received.getByText("shared source note")).toBeVisible();
    const noted = await page.request.get(`${API_BASE}/transactions/${income1.unique_id}`, {
      headers: { "X-FAD-Demo": "1" },
      params: { source: income1.source },
    });
    expect(((await noted.json()) as { note: string | null }).note).toBe("shared source note");

    // --- a refund retagged after linking shows up as a mismatch; fix all ---
    const retag = await page.request.put(
      `${API_BASE}/transactions/${linked.refund_transaction_id}`,
      {
        headers: { "X-FAD-Demo": "1" },
        data: { source: linked.refund_source, category: "Other Income" },
      },
    );
    expect(retag.ok()).toBeTruthy();
    await page.reload();
    const notice = page.getByTestId("refund-tag-mismatch-chip");
    await expect(notice).toContainText("tagged differently");
    await notice.getByRole("button", { name: "Review" }).click();
    const preview = page.getByRole("dialog", {
      name: "Refunds tagged apart from their purchase",
    });
    await expect(
      preview.getByTestId("refund-tag-mismatch-list").getByText(descOf(expense2)),
    ).toBeVisible();
    const [fixResp] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/pending-refunds/tag-mismatches/fix") &&
          r.request().method() === "POST",
      ),
      preview.getByRole("button", { name: /^Fix \d+ refunds?$/ }).click(),
    ]);
    expect(fixResp.ok()).toBeTruthy();
    await expect(notice).toHaveCount(0);
  });

  test("leftover refund money, the link dialog, and closing from the card's menu", async ({
    page,
  }) => {
    await navigateTo(page, "/refunds");

    // --- income1 was linked for 7 of its amount: the rest is offered ---
    const leftover = page
      .getByTestId("refund-leftover-item")
      .filter({ hasText: descOf(income1) })
      .first();
    await expect(leftover).toBeVisible();

    // --- dismissing it folds it away at once; the verdict can be undone ---
    const dismissal = (dismissed: boolean) =>
      page.waitForResponse(
        (r) =>
          r.url().includes("/pending-refunds/refund-sources/dismissed") &&
          r.request().method() === "PUT" &&
          r.request().postDataJSON().dismissed === dismissed,
      );
    const [dismissResp] = await Promise.all([
      dismissal(true),
      leftover.getByRole("button", { name: "Dismiss — not a refund" }).click(),
    ]);
    expect(dismissResp.ok()).toBeTruthy();
    const dismissedToggle = page.getByRole("button", {
      name: /1 leftover amount dismissed as not a refund/,
    });
    await expect(dismissedToggle).toBeVisible();
    await expect(page.getByTestId("refund-leftover-item")).toHaveCount(0);

    // --- the dashboard card stops counting it as unallocated refund money ---
    await navigateTo(page, "/");
    const refundsCard = page.locator('[data-card-id="refunds"]');
    await refundsCard.scrollIntoViewIfNeeded();
    await expect(refundsCard.getByTestId("refunds-card-unallocated")).toHaveText(/^\D*0\D*$/);
    await navigateTo(page, "/refunds");

    await dismissedToggle.click();
    const [restoreResp] = await Promise.all([
      dismissal(false),
      page
        .getByTestId("refund-leftover-dismissed")
        .filter({ hasText: descOf(income1) })
        .getByRole("button", { name: "Restore" })
        .click(),
    ]);
    expect(restoreResp.ok()).toBeTruthy();

    await leftover.getByRole("button", { name: "Link to a purchase" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Pick the purchase this money pays back.")).toBeVisible();
    await expect(
      dialog.getByTestId("candidate").or(dialog.getByTestId("suggested-candidate")).first(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // --- a card with no suggestion opens the pick list ---
    const row = page
      .getByTestId("refund-row")
      .filter({ has: page.getByRole("button", { name: "Link a refund" }) })
      .first();
    const name = (await row.getAttribute("aria-label"))!;
    await row.getByRole("button", { name: "Link a refund" }).click();
    await expect(
      dialog.getByText("Pick the incoming transaction that paid this back."),
    ).toBeVisible();
    // Pay and own transfers are folded away until asked for.
    await expect(
      dialog.getByRole("button", { name: /^Show \d+ more — salary/ }),
    ).toBeVisible();
    await dialog.getByTestId("candidate").first().click();
    // The amount sits in the footer, in view beside the button it feeds.
    const amount = dialog.getByLabel(/Amount to link/);
    await expect(amount).toBeInViewport();
    expect(Number(await amount.inputValue())).toBeGreaterThan(0);
    await expect(dialog.getByRole("button", { name: "Link refund" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // --- closing lives in the labelled menu, and says what it does ---
    await row.getByRole("button", { name: "More actions" }).click();
    const closeItem = page.getByRole("menuitem", { name: /Close refund/ });
    await expect(closeItem).toContainText("as spent");
    await closeItem.click();
    const [closeResp] = await Promise.all([
      page.waitForResponse(
        (r) => /\/pending-refunds\/\d+\/close$/.test(r.url()) && r.request().method() === "POST",
      ),
      page.getByRole("alertdialog").getByRole("button", { name: "Close refund" }).click(),
    ]);
    expect(closeResp.ok()).toBeTruthy();
    await page.getByRole("button", { name: /^History/ }).click();
    await expect(
      page
        .getByTestId("refund-row")
        .filter({ hasText: name })
        .filter({ hasText: /(partly|not) refunded/ })
        .filter({ hasText: "never came" })
        .first(),
    ).toBeVisible();

    // --- the purchase's own row: closed, and no way to drop the record ---
    const closedId = Number(/\/(\d+)\/close$/.exec(closeResp.url())![1]);
    const refunds: { id: number; source_table: string; source_id: number }[] = await (
      await page.request.get(`${API_BASE}/pending-refunds/`, { headers: { "X-FAD-Demo": "1" } })
    ).json();
    const closed = refunds.find((refund) => refund.id === closedId)!;
    await navigateTo(page, "/transactions");
    await page.getByPlaceholder(/search descriptions/i).fill(name);
    const purchase = page.getByTestId(
      `transaction-row-${closed.source_table}_${closed.source_id}`,
    );
    await expect(purchase.getByTestId("refund-closed")).toBeVisible();
    await expect(purchase.getByTitle("Cancel pending refund request")).toHaveCount(0);
  });

  test("a refund closed as not refunded can be edited, reopened and removed", async ({ page }) => {
    const cost = Math.abs(expense3.amount);
    const api = await demoApi();
    const created = await api.post(`${API_BASE}/pending-refunds/`, {
      data: {
        source_type: "transaction",
        source_id: expense3.unique_id,
        source_table: expense3.source,
        expected_amount: cost,
      },
    });
    expect(created.ok()).toBeTruthy();
    const { id } = (await created.json()) as { id: number };
    expect((await api.post(`${API_BASE}/pending-refunds/${id}/close`)).ok()).toBeTruthy();
    await api.dispose();

    await navigateTo(page, "/refunds");
    const waitingTab = page.getByRole("button", { name: /^Waiting/ });
    const historyTab = page.getByRole("button", { name: /^History/ });
    await historyTab.click();
    await page.getByPlaceholder(/Search refunds/).fill(descOf(expense3));
    const row = page.getByTestId("refund-row").filter({ hasText: "not refunded" }).first();
    await row.getByRole("button").first().click();

    // --- the amount: capped at the purchase, saved without reopening it ---
    await row.getByRole("button", { name: "Edit amount" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit amount" });
    const amount = dialog.getByLabel("Amount you expect back");
    await amount.fill(String(cost + 1));
    await expect(dialog.getByRole("alert")).toContainText(
      cost.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    );
    await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await amount.fill("11");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row.getByTestId("remaining-cell")).toContainText(/11\D*never came/);

    // --- reopening answers before the server does (the write is held) ---
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/pending-refunds/${id}/reopen`, async (route) => {
      await held;
      await route.continue();
    });
    await row.getByRole("button", { name: "Reopen" }).click();
    await expect(page.getByTestId("refund-row")).toHaveCount(0);
    release();
    await expect(page.getByText(/is waiting for its refund again/)).toBeVisible();
    await waitingTab.click();
    const waiting = page.getByTestId("refund-row").first();
    await expect(waiting.getByTestId("remaining-cell")).toContainText(/11\D*still owed/);

    // --- closed again, then removed for good ---
    await waiting.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /Close refund/ }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Close refund" }).click();
    await historyTab.click();
    await row.getByRole("button").first().click();
    await row.getByRole("button", { name: "Stop tracking" }).click();
    await expect(confirm).toContainText("removes the refund from your history");
    const [removed] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().endsWith(`/pending-refunds/${id}`) && r.request().method() === "DELETE",
      ),
      confirm.getByRole("button", { name: "Stop tracking" }).click(),
    ]);
    expect(removed.ok()).toBeTruthy();
    await expect(page.getByTestId("refund-row")).toHaveCount(0);
  });
});

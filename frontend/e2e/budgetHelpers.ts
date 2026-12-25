import { type APIRequestContext, type Page, expect } from "@playwright/test";
import { API_BASE, currentMonthPath } from "./helpers";

export interface LedgerTx {
  unique_id: number | string;
  source: string;
  category: string | null;
  tag: string | null;
  amount: number;
  date: string;
  split_id?: number | null;
  parent_unique_id?: number | null;
}

export interface AnalysisRule {
  rule: { name: string };
  data: LedgerTx[];
}

/** The key a transaction's row carries in `data-tx-key`. */
export const rowKey = (tx: Pick<LedgerTx, "source" | "unique_id">) => `${tx.source}_${tx.unique_id}`;

/** The current month's rules with the rows each claims, as the backend has them. */
export async function monthRules(ctx: APIRequestContext): Promise<AnalysisRule[]> {
  const res = await ctx.get(`${API_BASE}/budget/analysis/${currentMonthPath()}`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { rules: AnalysisRule[] }).rules;
}

/** The figures cell of one monthly rule row, e.g. "120 ₪ / 800 ₪". */
export const ruleFigures = (page: Page, name: string) =>
  page
    .locator("div.rounded-xl", { has: page.getByText(name, { exact: true }) })
    .getByTestId("ledger-figures")
    .filter({ visible: true })
    .first();

/** Switch to the Monthly tab and wait for its month. */
export async function openMonthly(page: Page) {
  await page.getByRole("button", { name: /^Monthly Budget$/i }).click();
  await expect(page.getByTestId("budget-status-band")).toBeVisible({ timeout: 30_000 });
}

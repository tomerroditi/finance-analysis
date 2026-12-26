import axios from "axios";
import { readOrCreateDemoSessionId, readStoredDemoMode } from "./demoMode";
import type { Transaction } from "../types/transaction";
import type {
  ColumnMapping,
  ImportedAccount,
  ImportPreview,
  ImportService,
  ImportSummary,
} from "../types/importedAccount";
import type { MoneyBasis } from "../hooks/useMoneyBasis";
import { writableAddress, type RowIdentity } from "../utils/rowAddress";

const api = axios.create({
  baseURL: "/api",
  headers: {
    "Content-Type": "application/json",
  },
});

// Where builds before the session cookie kept the remote-access token. The
// server now swaps the token in a `/?apiToken=` link for an HttpOnly cookie
// (backend/middleware/security.py), which no script on this page can read.
const LEGACY_API_TOKEN_KEY = "fad_api_token";

/**
 * Trade a token an earlier build left in localStorage for the cookie, then
 * forget it. Until that has worked the token is still sent as a header, so a
 * browser that is offline at its first start after the update keeps access.
 */
export async function exchangeStoredApiToken(): Promise<void> {
  if (typeof window === "undefined") return;
  const token = localStorage.getItem(LEGACY_API_TOKEN_KEY);
  if (!token) return;
  try {
    const response = await fetch(`/?${new URLSearchParams({ apiToken: token })}`);
    if (response.ok) localStorage.removeItem(LEGACY_API_TOKEN_KEY);
  } catch {
    // Offline: the next start tries again.
  }
}

void exchangeStoredApiToken();

api.interceptors.request.use((config) => {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem(LEGACY_API_TOKEN_KEY)
      : null;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  // Demo Mode is per-client and declared per request. Without this header
  // the backend serves the real database, which is the correct default for
  // curl, the desktop app, and Playwright's request context.
  if (readStoredDemoMode()) {
    config.headers["X-FAD-Demo"] = "1";
  }
  // Sent unconditionally rather than only in Demo Mode: on the shared
  // Vercel deployment the mode is forced server-side, so the stored flag is
  // off there even though every request is a demo request. The backend
  // ignores the id unless it serves per-visitor sandboxes.
  const demoSessionId = readOrCreateDemoSessionId();
  if (demoSessionId) {
    config.headers["X-FAD-Demo-Session"] = demoSessionId;
  }
  return config;
});

// Response interceptor: log only safe metadata about failures so raw server
// payloads (which may include stack traces, SQL fragments, or file paths)
// never land in the browser console where browser extensions or screenshots
// could exfiltrate them. When the request never reached the server (no
// `response`), also dispatches an `api-network-failed` window event so the
// global NetworkStatusToast can surface a single transient toast.
// A tag write that carried linked refunds along with the purchase reports how
// many in `refunds_retagged`; an `api-refunds-retagged` event lets one global
// listener tell the user, whichever of the many tag editors made the write.
api.interceptors.response.use(
  (response) => {
    const retagged = response.data?.refunds_retagged;
    if (typeof window !== "undefined" && typeof retagged === "number" && retagged > 0) {
      window.dispatchEvent(
        new CustomEvent("api-refunds-retagged", { detail: { count: retagged } }),
      );
    }
    return response;
  },
  (error) => {
    const safeError = {
      method: error.config?.method,
      url: error.config?.url,
      status: error.response?.status,
      statusText: error.response?.statusText,
      message: error.message,
    };
    console.error("API Error:", safeError);
    if (typeof window !== "undefined" && !error.response) {
      window.dispatchEvent(
        new CustomEvent("api-network-failed", { detail: safeError }),
      );
    }
    return Promise.reject(error);
  },
);

// Transactions API
/** A tag write's reply: how many linked refunds followed the purchase's new tag. */
export interface TagWriteResult {
  status: string;
  refunds_retagged?: number;
}

export const transactionsApi = {
  getAll: (service?: string, includeSplitParents = false) =>
    api.get("/transactions/", {
      params: { service, include_split_parents: includeSplitParents },
    }),
  getUncategorizedCount: () =>
    api.get<{ count: number }>("/transactions/uncategorized-count"),
  create: (data: Record<string, unknown>) => api.post("/transactions/", data),
  update: (uniqueId: string, data: Record<string, unknown>) =>
    api.put<TagWriteResult>(`/transactions/${encodeURIComponent(uniqueId)}`, data),
  delete: (uniqueId: string, source: string) =>
    api.delete(`/transactions/${encodeURIComponent(uniqueId)}`, { params: { source } }),
  updateTag: (id: string, category: string, tag: string, service: string) =>
    api.put<TagWriteResult>(`/transactions/${encodeURIComponent(id)}/tag`, null, {
      params: { category, tag, service },
    }),
  /** Retag one part of a split transaction; `""` clears a field. */
  updateSplit: (splitId: number, data: { category?: string; tag?: string }) =>
    api.put<TagWriteResult>(`/transactions/splits/${splitId}`, data),
  /** `split_ids` names parts of split transactions in the same `source`. */
  bulkTag: (data: {
    transaction_ids: (string | number)[];
    split_ids?: number[];
    source: string;
    category?: string;
    tag?: string;
    description?: string;
    account_name?: string;
    date?: string;
    amount?: number;
  }) => api.post<TagWriteResult>("/transactions/bulk-tag", data),
  split: (
    uniqueId: string | number,
    data: {
      source: string;
      splits: { amount: number; category: string; tag: string }[];
    },
  ) => api.post(`/transactions/${encodeURIComponent(String(uniqueId))}/split`, data),
  revertSplit: (uniqueId: string | number, source: string) =>
    api.delete(`/transactions/${encodeURIComponent(String(uniqueId))}/split`, { params: { source } }),
};

/**
 * Write a category and tag on one listed row, a split part included: a part
 * is tagged through its own route, a whole transaction through its table's.
 *
 * @param row - The row as it is listed.
 * @param category - The new category; `""` clears it.
 * @param tag - The new tag; `""` clears it.
 */
export async function tagRow(row: RowIdentity, category: string, tag: string) {
  const address = writableAddress(row);
  return address.split_id != null
    ? transactionsApi.updateSplit(address.split_id, { category, tag })
    : transactionsApi.updateTag(String(address.unique_id), category, tag, address.source);
}

// Budget API
export const budgetApi = {
  createRule: (rule: object) => api.post("/budget/rules", rule),
  updateRule: (id: number, rule: object) =>
    api.put(`/budget/rules/${id}`, rule),
  deleteRule: (id: number) => api.delete(`/budget/rules/${id}`),
  /** Replace a month's rules with the previous month's; a future month then follows it. */
  copyPreviousMonth: (year: number, month: number) =>
    api.post(`/budget/rules/${year}/${month}/copy`),
  getAnalysis: (year: number, month: number, includeSplitParents = false) =>
    api.get(`/budget/analysis/${year}/${month}`, {
      params: { include_split_parents: includeSplitParents },
    }),
  getTrend: (
    year: number,
    month: number,
    months = 12,
    includeSplitParents = false,
  ) =>
    api.get<BudgetTrendPointResponse[]>(`/budget/trend/${year}/${month}`, {
      params: { months, include_split_parents: includeSplitParents },
    }),
  getProjectsStatus: () =>
    api.get<ProjectStatus[]>("/budget/projects/status"),
  getAvailableProjects: () => api.get("/budget/projects/available"),
  createProject: (project: { category: string; total_budget: number }) =>
    api.post("/budget/projects", project),
  updateProject: (name: string, data: { total_budget: number }) =>
    api.put(`/budget/projects/${encodeURIComponent(name)}`, data),
  getProjectDetails: (name: string, includeSplitParents = false) =>
    api.get(`/budget/projects/${encodeURIComponent(name)}`, {
      params: { include_split_parents: includeSplitParents },
    }),
  deleteProject: (name: string) =>
    api.delete(`/budget/projects/${encodeURIComponent(name)}`),
  setProjectClosed: (name: string, closed: boolean) =>
    api.put(`/budget/projects/${encodeURIComponent(name)}/closed`, { closed }),
  getCurrentAlerts: (threshold?: number) =>
    api.get("/budget/alerts", {
      params: threshold !== undefined ? { threshold } : undefined,
    }),
  getYearlyAnalysis: (year: number, includeSplitParents = false) =>
    api.get(`/budget/yearly/${year}/analysis`, {
      params: { include_split_parents: includeSplitParents },
    }),
  createYearlyRule: (rule: {
    name: string;
    amount: number;
    category: string;
    tags: string[];
    year: number;
  }) => api.post("/budget/yearly/rules", rule),
  updateYearlyRule: (id: number, rule: object) =>
    api.put(`/budget/yearly/rules/${id}`, rule),
  deleteYearlyRule: (id: number) => api.delete(`/budget/yearly/rules/${id}`),
  setYearlyRuleClosed: (id: number, closed: boolean) =>
    api.put(`/budget/yearly/rules/${id}/closed`, { closed }),
  getCategoryConflicts: () => api.get("/budget/category-conflicts"),
  getOverview: (year: number, month: number, includeSplitParents = false) =>
    api.get<BudgetOverview>(`/budget/overview/${year}/${month}`, {
      params: { include_split_parents: includeSplitParents },
    }),
};

/**
 * How the Income & Expenses breakdowns treat refunds linked in the app:
 * `none` counts a refund and its purchase each in their own month, `linked`
 * nets them, `pending` also drops a purchase still awaiting its refund.
 */
export type RefundMode = "none" | "linked" | "pending";

/**
 * Per series, the money in it that a split carried over from a parent tagged
 * otherwise: `{ "Salary / Bonus": { "Other Income / Bit": 1000 } }`.
 */
export type SplitFrom = Record<string, Record<string, number>>;

/** One month of `GET /budget/trend/{year}/{month}`. */
export interface BudgetTrendPointResponse {
  year: number;
  month: number;
  /** The month's "Total Budget" cap. */
  budget: number;
  /** That row's spend, already sign-normalised by the backend. */
  actual: number;
  /** Spend per rule name — names, not ids, because an auto-filled month
   *  creates fresh rows for the same rule. */
  rules: Record<string, number>;
  /** The cap each rule carried *that* month, keyed the same way. A rule
   *  missing from the map had no rule that month. */
  limits: Record<string, number>;
}

export interface BudgetChargeDue {
  label: string;
  amount: number;
  expected_date: string;
}

/**
 * A project budget and whether it has been closed.
 *
 * A closed project is finished, not deleted: it keeps its rules, its history
 * and its own tab, and only drops out of the budget Overview.
 */
export interface ProjectStatus {
  name: string;
  closed: boolean;
}

/**
 * A yearly or project rule: what the viewed month put in, and where the
 * rule stands overall. The two are never interchangeable — ``spent`` always
 * describes today, whichever month is being viewed.
 */
export interface BudgetLongRule {
  name: string;
  kind: "yearly" | "project";
  category: string;
  month_contribution: number;
  spent: number;
  budget: number;
}

/** Cross-kind roll-up of one month — see ``GET /budget/overview``. */
export interface BudgetOverview {
  year: number;
  month: number;
  is_current_month: boolean;
  days_in_month: number;
  days_elapsed: number;
  days_left: number;
  monthly_budget: number;
  monthly_spent: number;
  fixed_spent: number;
  /** Transactions on the fixed side. Not ``charges_due.length``, which is what is still owed. */
  fixed_charge_count: number;
  variable_spent: number;
  committed_remaining: number;
  free_to_spend: number;
  variable_per_day: number;
  charges_due: BudgetChargeDue[];
  projects_month_spent: number;
  yearly_month_spent: number;
  total_out: number;
  long_envelopes: BudgetLongRule[];
}

export interface CategoryConflict {
  category: string;
  kinds: ("monthly" | "yearly")[];
}

export interface BudgetAlert {
  rule_id: number;
  name: string;
  category: string;
  tags: string[];
  amount: number;
  spent: number;
  percentage: number;
  severity: "warning" | "critical";
}

export interface BudgetAlertsResponse {
  year: number;
  month: number;
  alerts: BudgetAlert[];
}

export interface YearlyRollup {
  total_allocated: number;
  total_spent: number;
  remaining: number;
  on_track: number;
  over: number;
  /** Rules the user has marked settled — counted apart from the health above. */
  closed: number;
  biggest_overspend: { name: string; percentage: number } | null;
}

export interface YearlyAnalysis {
  rules: {
    rule: {
      id: number;
      name: string;
      amount: number;
      category: string;
      tags: string[];
      year: number;
    };
    current_amount: number;
    /** The year's transactions behind this rule — what the row expands to show. */
    data: Transaction[];
    allow_edit: boolean;
    allow_delete: boolean;
    /**
     * Whether the rule has been closed.
     *
     * A closed yearly rule is settled, not deleted: it keeps its allocation,
     * its spend and its row here, and it still claims its tags against the
     * monthly budget. It only stops appearing in the budget Overview.
     */
    closed: boolean;
  }[];
  summary: YearlyRollup;
  alerts: BudgetAlert[];
  carried_from: number | null;
  skipped_conflicts: string[];
}

// Tagging API
export type Operator =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "starts_with"
  | "ends_with"
  | "gt"
  | "lt"
  | "gte"
  | "lte"
  | "between";

export type ConditionType = "AND" | "OR" | "CONDITION";

export interface ConditionNode {
  type: ConditionType;
  subconditions?: ConditionNode[];
  field?: string;
  operator?: Operator;
  value?: string | number | boolean | null | (string | number)[];
}

export interface TaggingRule {
  id: number;
  name: string;
  conditions: ConditionNode;
  category: string;
  tag: string;
}

export const taggingApi = {
  // Category & Tag Management (Legislated in routes/tagging.py)
  getCategories: () => api.get("/tagging/categories"),
  getCategoryUsage: () => api.get("/tagging/categories/usage"),
  createCategory: (name: string, tags?: string[]) =>
    api.post("/tagging/categories", { name, tags }),
  deleteCategory: (name: string) =>
    api.delete(`/tagging/categories/${encodeURIComponent(name)}`),
  createTag: (category: string, name: string) =>
    api.post("/tagging/tags", { category, name }),
  deleteTag: (category: string, name: string) =>
    api.delete("/tagging/tags", { params: { category, name } }),
  renameCategory: (name: string, newName: string) =>
    api.put(`/tagging/categories/${encodeURIComponent(name)}`, { new_name: newName }),
  renameTag: (category: string, name: string, newName: string) =>
    api.put("/tagging/tags", { category, name, new_name: newName }),
  relocateTag: (oldCategory: string, newCategory: string, tag: string) =>
    api.post("/tagging/tags/relocate", {
      old_category: oldCategory,
      new_category: newCategory,
      tag,
    }),
  getIcons: () => api.get("/tagging/icons"),
  updateIcon: (category: string, icon: string) =>
    api.put(`/tagging/icons/${encodeURIComponent(category)}`, null, {
      params: { icon },
    }),

  // Rules Management (New routes/tagging_rules.py)
  getRules: () =>
    api.get<TaggingRule[]>("/tagging-rules/rules"),
  createRule: (rule: Omit<TaggingRule, "id">) =>
    api.post("/tagging-rules/rules", rule),
  updateRule: (id: number, rule: Partial<TaggingRule>) =>
    api.put(`/tagging-rules/rules/${id}`, rule),
  deleteRule: (id: number) => api.delete(`/tagging-rules/rules/${id}`),
  applyRules: (overwrite = false) =>
    api.post("/tagging-rules/rules/apply", null, { params: { overwrite } }),
  applyRule: (id: number, overwrite = false) =>
    api.post(`/tagging-rules/rules/${id}/apply`, null, {
      params: { overwrite },
    }),
  previewRule: (conditions: ConditionNode, limit?: number) =>
    api.post<{ matches: Record<string, unknown>[]; count: number }>("/tagging-rules/rules/preview", {
      conditions,
      ...(limit !== undefined ? { limit } : {})
    }),
};

// Credentials API
/** Which of an account's login details are saved between syncs. */
export type CredentialStorageMode = "all" | "no_password" | "nothing";

/** A login detail an account does not save, typed at every sync. */
export interface AskedField {
  name: string;
  required: boolean;
}

export interface CredentialAccount {
  service: string;
  provider: string;
  account_name: string;
  /** Stored details are unreadable on this machine or the keyring has no
   * password — the account cannot scrape until they are re-entered. */
  needs_reentry?: boolean;
  storage_mode?: CredentialStorageMode;
  /** Empty when everything is saved; otherwise the account never syncs by itself. */
  ask_at_sync?: AskedField[];
}

export interface CredentialDeleteResult {
  status: string;
  /** 0 when the caller kept the account's data. */
  transactions_deleted: number;
}

export const credentialsApi = {
  getAccounts: () => api.get<CredentialAccount[]>("/credentials/accounts"),
  getProviders: () => api.get<Record<string, string[]>>("/credentials/providers"),
  getFields: (provider: string) =>
    api.get<{ fields: string[]; optional?: string[] }>(`/credentials/fields/${encodeURIComponent(provider)}`),
  create: (data: {
    service: string;
    provider: string;
    account_name: string;
    credentials: Record<string, string>;
    /** Left out, an existing account keeps its mode. */
    storage_mode?: CredentialStorageMode;
  }) => api.post("/credentials/", data),
  getAccountDetails: (service: string, provider: string, accountName: string) =>
    api.get(
      `/credentials/${encodeURIComponent(service)}/${encodeURIComponent(provider)}/${encodeURIComponent(accountName)}`,
    ),
  /**
   * Remove a connection.
   *
   * `deleteData` defaults to `false`: only the credential row and its saved
   * password go away, so the account's transactions, bank balance (and the
   * prior wealth derived from it) and scrape history survive and a
   * reconnection resumes where it left off. Pass `true` to additionally wipe
   * the account's transactions and everything referencing them — that is
   * irreversible and makes a reconnection start a fresh two-year backfill.
   */
  delete: (
    service: string,
    provider: string,
    account_name: string,
    options?: { deleteData?: boolean },
  ) =>
    api.delete<CredentialDeleteResult>(
      `/credentials/${encodeURIComponent(service)}/${encodeURIComponent(provider)}/${encodeURIComponent(account_name)}`,
      { params: { delete_data: options?.deleteData ?? false } },
    ),
};

/** A file's form post: the browser writes its Content-Type, boundary included. */
const FORM_POST = { headers: { "Content-Type": undefined } };

// Accounts fed by CSV or XLSX files
export const importedAccountsApi = {
  getAll: () => api.get<ImportedAccount[]>("/imported-accounts/"),
  create: (data: {
    service: ImportService;
    provider: string;
    account_name: string;
    mapping: ColumnMapping;
  }) => api.post<ImportedAccount>("/imported-accounts/", data),
  updateMapping: (id: number, mapping: ColumnMapping) =>
    api.put<ImportedAccount>(`/imported-accounts/${id}`, { mapping }),
  /** Removes the account with every transaction imported into it. */
  delete: (id: number) =>
    api.delete<{ transactions_deleted: number }>(`/imported-accounts/${id}`),
  /** Adds the file's transactions that are not stored yet. */
  upload: (id: number, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.post<ImportSummary>(`/imported-accounts/${id}/upload`, form, FORM_POST);
  },
  /** Reads a file through a mapping, finished or not; stores nothing. */
  preview: (file: File, mapping: ColumnMapping) => {
    const form = new FormData();
    form.append("file", file);
    form.append("mapping", JSON.stringify(mapping));
    return api.post<ImportPreview>("/imported-accounts/preview", form, FORM_POST);
  },
  templateUrl: "/api/imported-accounts/template",
};

// Scraping API
export const scrapingApi = {
  getStatus: (processId: number) =>
    api.get("/scraping/status", { params: { scraping_process_id: processId } }),
  start: (payload: {
    service: string;
    provider: string;
    account: string;
    /** Details the account does not save, for this scrape alone. */
    credentials?: Record<string, string>;
  }) => {
    return api.post("/scraping/start", payload);
  },
  submit2fa: (
    service: string,
    provider: string,
    account: string,
    code: string,
  ) => api.post("/scraping/2fa", { service, provider, account, code }),
  resend2fa: (service: string, provider: string, account: string) =>
    api.post<{ status: "resent" | "restarted"; process_id: number }>(
      "/scraping/resend-2fa",
      { service, provider, account },
    ),
  abort: (processId: number) =>
    api.post("/scraping/abort", { process_id: processId }),
  /**
   * Scrapes still in flight on the backend for this client.
   *
   * Lets `useScraping` re-hydrate after its component unmounts (navigating
   * away from Data Sources and back, a reload, a second tab) instead of
   * losing track of a running scrape.
   */
  getActive: () =>
    api.get<
      {
        process_id: number;
        service: string;
        provider: string;
        account_name: string;
        status: string;
      }[]
    >("/scraping/active"),
  getLastScrapes: () =>
    api.get<
      {
        service: string;
        provider: string;
        account_name: string;
        last_scrape_date: string | null;
        last_failed_date?: string | null;
        sync_interval_days?: number;
      }[]
    >("/scraping/last-scrapes"),
};

// Insurance Accounts API
export interface InsuranceAccount {
  id: number;
  provider: string;
  policy_id: string;
  policy_type: string;
  pension_type: string | null;
  account_name: string;
  custom_name: string | null;
  balance: number | null;
  balance_date: string | null;
  investment_tracks: string | null;
  commission_deposits_pct: number | null;
  commission_savings_pct: number | null;
  insurance_covers: string | null;
  /** Provider's year-to-date movement statement, not a cost list — read only via `utils/insuranceStatement.ts`. */
  insurance_costs: string | null;
  liquidity_date: string | null;
  /** JSON object of provider facts (forecasts, profit, agent, loans) — read via `utils/policyDetails.ts`. */
  details: string | null;
}

/** One monthly household summary from the pension clearing house. */
export interface ClearingHouseReport {
  provider: string;
  account_name: string;
  calc_date: string;
  total_savings: number | null;
  forecast_total_balance: number | null;
  forecast_monthly_pension: number | null;
  forecast_lump_sum: number | null;
  disability_monthly: number | null;
  survivor_spouse_monthly: number | null;
  survivor_child_monthly: number | null;
  death_lump_sum: number | null;
  report_number: number | null;
  report_count: number | null;
  subscription_expires: string | null;
  subscription_months_left: number | null;
  license_holder: string | null;
}

export const insuranceAccountsApi = {
  getAll: () => api.get<InsuranceAccount[]>("/insurance-accounts/"),
  getClearingHouseReports: () =>
    api.get<ClearingHouseReport[]>("/insurance-accounts/clearing-house-reports"),
  rename: (policyId: string, customName: string | null) =>
    api.patch<InsuranceAccount>(
      `/insurance-accounts/${encodeURIComponent(policyId)}/rename`,
      { custom_name: customName },
    ),
};

// Investments API
export interface Investment {
  id: number;
  name: string;
  category: string;
  tag: string;
  type: string;
  is_closed: boolean;
  closed_date?: string;
  interest_rate?: number;
  interest_rate_type?: string;
  rate_spread?: number | null;
  notes?: string;
  insurance_policy_id?: string | null;
  liquidity_date?: string | null;
  commission_deposit?: number | null;
  commission_management?: number | null;
  latest_snapshot_date?: string;
  latest_snapshot_balance?: number;
  current_balance?: number;
  sparkline?: number[];
  first_transaction_date?: string;
  created_date?: string;
}

export interface InvestmentMetrics {
  total_deposits: number;
  total_withdrawals: number;
  opening_balance: number;
  net_invested: number;
  current_balance: number;
  absolute_profit_loss: number;
  roi_percentage: number;
  total_years: number;
  /** `null` for a holding younger than a year, or with no return to annualise. */
  cagr_percentage: number | null;
  first_transaction_date: string | null;
}

export interface InvestmentAnalysis {
  metrics: InvestmentMetrics;
  history: { date: string; balance: number }[];
  flows: { date: string; deposits: number; withdrawals: number }[];
}

export const investmentsApi = {
  getAll: (includeClosed = false) =>
    api.get<Investment[]>("/investments/", { params: { include_closed: includeClosed } }),
  create: (investment: object) => api.post("/investments/", investment),
  update: (id: number, investment: object) =>
    api.put(`/investments/${id}`, investment),
  close: (id: number, closedDate: string) =>
    api.post(`/investments/${id}/close`, null, {
      params: { closed_date: closedDate },
    }),
  reopen: (id: number) => api.post(`/investments/${id}/reopen`),
  delete: (id: number) => api.delete(`/investments/${id}`),
  getPortfolioAnalysis: () => api.get("/investments/analysis/portfolio"),
  getPortfolioBalanceHistory: (includeClosed?: boolean) =>
    api.get("/investments/analysis/balance-history", {
      params: { include_closed: includeClosed },
    }),
  getInvestmentAnalysis: (id: number, startDate?: string, endDate?: string) =>
    api.get<InvestmentAnalysis>(`/investments/${id}/analysis`, {
      params: { start_date: startDate, end_date: endDate },
    }),
  // Balance snapshots
  getBalanceSnapshots: (id: number) =>
    api.get(`/investments/${id}/balances`),
  createBalanceSnapshot: (id: number, data: { date: string; balance: number }) =>
    api.post(`/investments/${id}/balances`, data),
  updateBalanceSnapshot: (investmentId: number, snapshotId: number, data: { date?: string; balance?: number }) =>
    api.put(`/investments/${investmentId}/balances/${snapshotId}`, data),
  deleteBalanceSnapshot: (investmentId: number, snapshotId: number) =>
    api.delete(`/investments/${investmentId}/balances/${snapshotId}`),
  calculateFixedRateSnapshots: (id: number, endDate?: string) =>
    api.post(`/investments/${id}/balances/calculate`, null, {
      params: endDate ? { end_date: endDate } : {},
    }),
};

// Liabilities API
export type LoanType = "fixed_unlinked" | "prime_linked" | "variable_unlinked";
export type AmortizationMethod = "shpitzer" | "equal_principal" | "balloon";

export interface Liability {
  id: number;
  name: string;
  lender?: string;
  category: string;
  tag: string;
  principal_amount: number;
  interest_rate: number;
  loan_type: LoanType;
  amortization_method: AmortizationMethod;
  rate_spread?: number | null;
  rate_reset_months?: number | null;
  term_months: number;
  start_date: string;
  is_paid_off: number;
  paid_off_date?: string;
  notes?: string;
  created_date: string;
  monthly_payment: number;
  total_interest: number;
  remaining_balance: number;
  total_paid: number;
  percent_paid: number;
  payments_made: number;
  /** The date of the latest payment on file, if any. */
  last_payment_date: string | null;
  /** Its payments cleared the balance, so it is paid off whether or not marked. */
  fully_repaid: boolean;
  current_rate: number;
  /** Set when the liability mirrors a loan against a pension/KH policy. */
  insurance_loan_key?: string | null;
}

/** A payment to record on a loan. */
export interface NewLoanPayment {
  date: string;
  /** Positive, in shekels. */
  amount: number;
  /** The scheduled payment it fills in, when it comes from the plan. */
  payment_number?: number;
}

export const liabilitiesApi = {
  getAll: (includePaidOff = false) =>
    api.get<Liability[]>("/liabilities/", { params: { include_paid_off: includePaidOff } }),
  getDebtOverTime: () => api.get("/liabilities/debt-over-time"),
  create: (liability: object) => api.post("/liabilities/", liability),
  update: (id: number, liability: object) =>
    api.put(`/liabilities/${id}`, liability),
  payOff: (id: number, paidOffDate: string) =>
    api.post(`/liabilities/${id}/pay-off`, {
      paid_off_date: paidOffDate,
    }),
  reopen: (id: number) => api.post(`/liabilities/${id}/reopen`),
  delete: (id: number) => api.delete(`/liabilities/${id}`),
  getAnalysis: (id: number) => api.get(`/liabilities/${id}/analysis`),
  detectTransactions: (tag: string) =>
    api.get("/liabilities/detect-transactions", { params: { tag } }),
  addPayments: (id: number, payments: NewLoanPayment[]) =>
    api.post(`/liabilities/${id}/payments`, { payments }),
  updatePayment: (id: number, paymentId: number, payment: { date: string; amount: number }) =>
    api.put(`/liabilities/${id}/payments/${paymentId}`, payment),
  deletePayment: (id: number, paymentId: number) =>
    api.delete(`/liabilities/${id}/payments/${paymentId}`),
};

// Interest rates API
export interface CurrentRates {
  boi_rate: number | null;
  prime: number | null;
  as_of: string | null;
}

export const ratesApi = {
  getCurrent: () => api.get<CurrentRates>("/rates/current"),
};

// Analytics API
export const analyticsApi = {
  getDebtPaymentsOverTime: () =>
    api.get<{ month: string; amount: number; tags: Record<string, number> }[]>(
      "/analytics/debt-payments-over-time"
    ),
  getExpensesByCategoryOverTime: (
    refunds: RefundMode = "pending",
    excludeProjects = false,
    excludeLiabilities = false,
    basis: MoneyBasis = "net_cost",
  ) =>
    api.get<{ month: string; categories: Record<string, number>; split_from?: SplitFrom }[]>(
      "/analytics/expenses-by-category-over-time",
      {
        params: {
          refunds,
          exclude_projects: excludeProjects,
          exclude_liabilities: excludeLiabilities,
          basis,
        },
      }
    ),
  getNetWorthOverTime: () =>
    api.get<{ month: string; bank_balance: number; investment_value: number; cash: number; net_worth: number }[]>(
      "/analytics/net-worth-over-time"
    ),
  getIncomeBySourceOverTime: (
    refunds: RefundMode = "pending",
    excludeLiabilities = false,
    excludeProjects = false,
    basis: MoneyBasis = "net_cost",
  ) =>
    api.get<{ month: string; sources: Record<string, number>; total: number; split_from?: SplitFrom }[]>(
      "/analytics/income-by-source-over-time",
      {
        params: {
          refunds,
          exclude_liabilities: excludeLiabilities,
          exclude_projects: excludeProjects,
          basis,
        },
      }
    ),
  getCashFlowForecast: () =>
    api.get<CashFlowForecast>("/analytics/cash-flow-forecast"),
  getRecurring: (includeDismissed = false) =>
    api.get<RecurringSummary>("/analytics/recurring", {
      params: { include_dismissed: includeDismissed },
    }),
  setRecurringPriceDecision: (decision: RecurringPriceDecisionInput) =>
    api.post("/analytics/recurring/price-decisions", decision),
  setRecurringDecisions: (decisions: RecurringDecisionInput[]) =>
    api.post<{ updated: RecurringDecisionInput[] }>(
      "/analytics/recurring/decisions",
      { decisions },
    ),
  getInsights: () => api.get<Insight[]>("/analytics/insights"),
  dismissInsight: (key: string) =>
    api.post<InsightDismissal>("/analytics/insights/dismiss", { key }),
  restoreInsight: (key: string) =>
    api.post<InsightDismissal>("/analytics/insights/restore", { key }),
};

export interface RecurringItem {
  label: string;
  normalized: string;
  /** What one charge costs now, not what it averaged over the years. */
  amount: number;
  last_amount: number;
  /** The price before the latest charge. */
  previous_amount: number;
  /** A confirmed flat price moved: ask whether it is there to stay. */
  needs_price_answer: boolean;
  /**
   * Money coming back against an expense (a flatmate's half of the rent).
   * `amount` stays positive; `monthly_equivalent` is negative.
   */
  is_payback: boolean;
  cadence: RecurringCadence;
  period_days: number;
  monthly_equivalent: number;
  occurrences: number;
  category: string | null;
  first_date: string;
  last_date: string;
  next_expected_date: string;
  status: "active" | "new" | "price_changed" | "ended";
  price_change: number;
  confirmation: RecurringConfirmation;
  /** How much evidence backs the detection, 0..1. */
  confidence: number;
  /** ``fixed`` for a flat subscription, ``metered`` for a consumption bill. */
  amount_kind: "fixed" | "metered";
}

export type RecurringCadence =
  | "monthly"
  | "bimonthly"
  | "quarterly"
  | "semiannual"
  | "annual";

/** Where a detected candidate stands with the user. */
export type RecurringConfirmation = "confirmed" | "pending" | "dismissed";

/** One verdict to store; ``pending`` undoes a previous one. */
export interface RecurringDecisionInput {
  normalized: string;
  decision: RecurringConfirmation;
  /**
   * What the candidate read as on screen when the user ruled. Stored beside
   * the verdict for audit and read by nothing — sent because the card
   * already has it, where deriving it server-side would cost a full
   * detection pass per verdict.
   */
  label?: string;
  amount?: number;
  cadence?: RecurringCadence;
}

/** The answer to "is this the new price?", about one charge. */
export interface RecurringPriceDecisionInput {
  normalized: string;
  decision: "new_price" | "one_off";
  /** The item's `last_date` and `last_amount` when the user answered. */
  charge_date: string;
  amount: number;
  /** The item's `previous_amount` then: what a one-time charge leaves standing. */
  previous_amount: number;
}

export interface RecurringSummary {
  items: RecurringItem[];
  /** Monthly equivalent of confirmed, still-running charges only. */
  total_monthly: number;
  /** The same sum over candidates still awaiting a verdict. */
  pending_monthly: number;
  pending_count: number;
  confirmed_count: number;
  dismissed_count: number;
}

export interface Insight {
  code: string;
  /** Stable identity of this card — what a dismissal is keyed by. */
  key: string;
  severity: "positive" | "info" | "warning";
  data: Record<string, string | number>;
}

export interface InsightDismissal {
  key: string;
  dismissed: boolean;
}

export interface RecurringIncomeDue {
  label: string;
  normalized: string;
  amount: number;
  cadence: string;
  expected_date: string;
}

export interface CashFlowForecast {
  month: string;
  days_in_month: number;
  day_of_month: number;
  days_remaining: number;
  observed_through: string | null;
  actual_income: number;
  actual_expenses: number;
  expected_income: number;
  expected_expenses: number;
  projected_net: number;
  income_basis: "recurring" | "trend";
  recurring_income_due: number;
  recurring_income_items: RecurringIncomeDue[];
  current_bank_balance: number;
  projected_end_balance: number;
  safe_to_spend: number;
  safe_to_spend_daily: number;
  avg_monthly_income: number;
  avg_monthly_expenses: number;
  committed_remaining: number;
  daily: { date: string; actual_balance: number | null; projected_balance: number | null }[];
}

// Bank Balances API
export interface BankBalance {
  id: number;
  provider: string;
  account_name: string;
  balance: number;
  prior_wealth_amount: number;
  last_manual_update: string | null;
  last_scrape_update: string | null;
  /** Where ``balance`` last came from; null on rows predating both. */
  balance_source: "scraped" | "manual" | null;
  /** Bank's balance less the one the app computed, at the last scrape that reported one. */
  last_drift: number | null;
}

/** One connected card, as `GET /card-billing/` reports it. */
export interface CardBilling {
  account_number: string;
  /** The card's day of the month; the bill moves past weekends and holidays. */
  billing_day: number;
  /** "reported" by the card's site, read off the bank's "bills", or a "default" guess. */
  billing_day_source: "reported" | "bills" | "default";
  next_billing_date: string;
  /** The billing day over time, oldest first (months as YYYY-MM). */
  changes: { day: number; from: string; to: string }[];
  /** The bank account whose card bills match this card's totals. */
  paid_from: { provider: string; account_name: string } | null;
  /** The user marked it canceled; missing on a response cached before the mark existed. */
  canceled?: boolean;
}

export interface CardBillingLogin {
  provider: string;
  account_name: string;
  cards: CardBilling[];
}

export const cardBillingApi = {
  getAll: () => api.get<CardBillingLogin[]>("/card-billing/"),
  setCanceled: (card: {
    provider: string;
    account_name: string;
    account_number: string;
    canceled: boolean;
  }) => api.put("/card-billing/canceled", card),
};

export const bankBalancesApi = {
  getAll: () => api.get<BankBalance[]>("/bank-balances/"),
  setBalance: (data: {
    provider: string;
    account_name: string;
    balance: number;
  }) => api.post<BankBalance>("/bank-balances/", data),
};

// Cash Balances API
export interface CashBalance {
  id: number;
  account_name: string;
  balance: number;
  prior_wealth_amount: number;
  last_manual_update: string | null;
}

export const cashBalancesApi = {
  getAll: () => api.get<CashBalance[]>("/cash-balances/"),
  setBalance: (data: { account_name: string; balance: number }) =>
    api.post<CashBalance>("/cash-balances/", data),
  delete: (accountName: string) =>
    api.delete(`/cash-balances/${encodeURIComponent(accountName)}`),
  migrate: () => api.post<CashBalance[]>("/cash-balances/migrate"),
};

// Pending Refunds API
export interface PendingRefund {
  id: number;
  source_type: "transaction" | "split";
  source_id: string | number;
  source_table: string;
  expected_amount: number;
  status: "pending" | "resolved" | "partial" | "closed";
  notes?: string;
  total_refunded?: number;
  remaining?: number;
  links?: RefundLink[];
  // Enriched fields
  /** What the purchase cost (positive): the most that can come back. */
  source_amount?: number;
  date?: string;
  description?: string;
  account_name?: string;
  provider?: string;
  category?: string;
  tag?: string;
}

export interface RefundLink {
  id: number;
  pending_refund_id: number;
  refund_transaction_id: number;
  refund_source: string;
  amount: number;
  /** The split part of the refund transaction this link is pinned to, if any. */
  refund_split_id?: number | null;
  // Enriched fields
  date?: string;
  description?: string;
  account_name?: string;
  provider?: string;
  transaction_amount?: number;
  /** The refund transaction's own note. */
  note?: string | null;
}

export interface RefundSourceAllocation {
  link_id: number;
  pending_refund_id: number;
  amount: number;
  pending_description?: string;
  pending_status: PendingRefund["status"];
  pending_date?: string;
  expected_amount: number;
}

export interface RefundSource {
  refund_source: string;
  refund_transaction_id: number;
  description?: string;
  date?: string;
  account_name?: string;
  provider?: string;
  transaction_amount: number | null;
  total_allocated: number;
  available: number | null;
  note?: string | null;
  /** The user said the unlinked remainder is not refund money: stop offering it. */
  leftover_dismissed?: boolean;
  allocations: RefundSourceAllocation[];
}

export interface RefundTagMismatch {
  link_id: number;
  pending_refund_id: number;
  amount: number;
  purchase_category: string | null;
  purchase_tag: string | null;
  refund_category: string | null;
  refund_tag: string | null;
  refund_source: string;
  refund_transaction_id: number;
}

export const pendingRefundsApi = {
  create: (data: {
    source_type: "transaction" | "split";
    source_id: string | number;
    source_table: string;
    expected_amount: number;
    notes?: string;
  }) => api.post<PendingRefund>("/pending-refunds/", data),
  getAll: (status?: string) =>
    api.get<PendingRefund[]>("/pending-refunds/", { params: { status } }),
  cancel: (id: number) => api.delete(`/pending-refunds/${id}`),
  linkRefund: (
    pendingId: number,
    data: {
      refund_transaction_id: string | number;
      refund_source: string;
      amount: number;
      retag?: boolean;
      refund_split_id?: number | null;
    },
  ) => api.post(`/pending-refunds/${pendingId}/link`, data),
  getTagMismatches: () =>
    api.get<RefundTagMismatch[]>("/pending-refunds/tag-mismatches"),
  fixTagMismatches: () =>
    api.post<{ fixed: number }>("/pending-refunds/tag-mismatches/fix"),
  unlinkRefund: (linkId: number) =>
    api.delete(`/pending-refunds/links/${linkId}`),
  close: (id: number) => api.post(`/pending-refunds/${id}/close`),
  reopen: (id: number) => api.post(`/pending-refunds/${id}/reopen`),
  updateExpectedAmount: (id: number, expectedAmount: number) =>
    api.put(`/pending-refunds/${id}/expected-amount`, { expected_amount: expectedAmount }),
  getRefundSources: () =>
    api.get<RefundSource[]>("/pending-refunds/refund-sources"),
  updateNotes: (id: number, notes: string) =>
    api.patch<{ id: number; notes: string | null }>(`/pending-refunds/${id}`, {
      notes,
    }),
  setLeftoverDismissed: (data: {
    refund_source: string;
    refund_transaction_id: number;
    dismissed: boolean;
  }) =>
    api.put<{
      refund_source: string;
      refund_transaction_id: number;
      leftover_dismissed: boolean;
    }>("/pending-refunds/refund-sources/dismissed", data),
};

export interface BudgetMonthOverride {
  id: number;
  source_type: "transaction" | "split";
  source_id: string | number;
  source_table: string;
  override_year: number;
  override_month: number;
}

export const budgetMonthOverridesApi = {
  getAll: () =>
    api.get<BudgetMonthOverride[]>("/budget-month-overrides/"),
  set: (data: {
    source_type: "transaction" | "split";
    source_id: string | number;
    source_table: string;
    override_year: number;
    override_month: number;
  }) => api.post("/budget-month-overrides/", data),
};

/** Where an entry came from: by hand, a "cover it" plan, the move to manual goals, or closing the goal. */
export type SavingsGoalEntrySource = "manual" | "cover" | "migrated" | "close";

/** One dated movement of money into (+) or out of (-) a goal. */
export interface SavingsGoalEntry {
  id: number;
  goal_id: number;
  /** `YYYY-MM-DD` */
  date: string;
  /** Signed: positive was added, negative was taken out. */
  amount: number;
  source: SavingsGoalEntrySource;
  note: string | null;
}

export interface SavingsGoal {
  id: number;
  name: string;
  target_amount: number;
  priority: number;
  /** Suggested monthly funding — never moves money on its own. */
  monthly_amount: number | null;
  start_month: string | null;
  target_date: string | null;
  contribution_category: string | null;
  contribution_tags: string | null;
  /** Category whose spending is drawn from the goal automatically. */
  utilization_category: string | null;
  /** Semicolon-separated tags narrowing `utilization_category`; `null` = every tag. */
  utilization_tags: string | null;
  status: "active" | "closed";
  closed_month: string | null;
  notes: string | null;
  /** Net money put in by hand (the sum of its entries). */
  added: number;
  /** Income its saved-into rule or links brought in. */
  income: number;
  /** Money spent out of it (linked spending, refunds netted). */
  spent: number;
  /** added + income — progress toward the target. */
  saved: number;
  /** saved - spent; negative only for a goal that spent ahead of its income. */
  balance: number;
  /** max(0, balance) — what it holds now. */
  available: number;
  /** max(0, -balance) — spent ahead of its income, repaid as that income arrives. */
  owed: number;
  remaining: number;
  progress_pct: number;
  is_achieved: boolean;
  is_closed: boolean;
  months_remaining: number | null;
  monthly_needed: number | null;
  /** The target date has passed and the goal is still short. */
  is_past_due: boolean;
  added_this_month: number;
  /** What to put in this month; 0 when there is nothing to suggest. */
  suggested_this_month: number;
  /** Newest first. */
  entries: SavingsGoalEntry[];
}

/** Create payload; an update takes a `Partial` and ignores `initial_amount`. */
export interface SavingsGoalInput {
  name: string;
  target_amount: number;
  priority?: number | null;
  monthly_amount?: number | null;
  start_month?: string | null;
  target_date?: string | null;
  contribution_category?: string | null;
  contribution_tags?: string | null;
  utilization_category?: string | null;
  utilization_tags?: string | null;
  notes?: string | null;
  /** Create only, >= 0: becomes the goal's first entry. */
  initial_amount?: number;
}

/** One goal's movement in a single month. */
export interface SavingsGoalMonthRow {
  goal_id: number;
  name: string;
  priority: number;
  status: string;
  added: number;
  income: number;
  spent: number;
  /** added + income - spent */
  change: number;
}

/** A month of goal movement — also the budget month analysis' `savings_goals`. */
export interface SavingsGoalMonth {
  year: number;
  month: number;
  /** Only goals with any movement that month. */
  goals: SavingsGoalMonthRow[];
  total_added: number;
  total_change: number;
}

/** One goal at the end of a month in the timeline. */
export interface SavingsGoalTimelineGoal {
  goal_id: number;
  /** What it held at month end. */
  balance: number;
  /** How much that moved during the month. */
  change: number;
}

export interface SavingsGoalTimelineMonth {
  month: string;
  /** Free cash at month end; may be negative. */
  free_cash: number;
  goals: SavingsGoalTimelineGoal[];
}

/** How much net worth grew in one calendar year, against its target. */
export interface YearlyGrowthYear {
  year: number;
  /** `put_aside` + `investment_growth`; negative when net worth fell. */
  growth: number;
  /** The part that came from earning more than was spent. */
  put_aside: number;
  /** The part that came from investments gaining or losing value. */
  investment_growth: number;
  /** `null` until a target is set for the year. */
  target: number | null;
  is_current: boolean;
}

/** Where an even pace toward this year's target stands today. */
export interface YearlyGrowthPace {
  expected_by_today: number;
  /** Negative when behind. */
  ahead_by: number;
  needed_per_month: number;
  months_left: number;
}

export interface YearlyGrowth {
  current_year: number;
  /** Oldest first; always includes the current year. */
  years: YearlyGrowthYear[];
  /** The part of this year's growth the goals still hold, waiting to be spent. */
  in_goals: number;
  /** This year's growth less `in_goals`; may be negative. */
  left_after_goals: number;
  /** `null` while the current year has no target. */
  pace: YearlyGrowthPace | null;
}

export interface SavingsGoalTimeline {
  has_goals: boolean;
  /** Full history length, so the UI offers "all time" only when it adds months. */
  total_months: number;
  /** Oldest first. */
  months: SavingsGoalTimelineMonth[];
  goals: {
    id: number;
    name: string;
    priority: number;
    status: string;
    is_closed: boolean;
  }[];
}

/** One step of the plan that takes money back from goals to cover a shortfall. */
export interface SavingsGoalCoverStep {
  goal_id: number;
  name: string;
  amount: number;
}

/** Bank and cash, less what the goals hold. */
export interface SavingsGoalFreeCash {
  /** May be negative: more set aside than there is. */
  free_cash: number;
  /** What the goals hold (the sum of their `available`). */
  earmarked: number;
  /** Bank + cash. */
  liquid: number;
  has_goals: boolean;
  /** max(0, -free_cash) */
  shortfall: number;
  /** Lowest priority first; empty unless there is a shortfall. */
  cover_plan: SavingsGoalCoverStep[];
}

export type SavingsGoalLinkType = "contribution" | "utilization";

export interface SavingsGoalLink {
  id: number;
  goal_id: number;
  source_type: "transaction" | "split";
  source_id: number;
  source_table: string;
  link_type: SavingsGoalLinkType;
}

export const savingsGoalsApi = {
  getAll: () => api.get<SavingsGoal[]>("/savings-goals/"),
  create: (data: SavingsGoalInput) => api.post<SavingsGoal[]>("/savings-goals/", data),
  update: (id: number, data: Partial<SavingsGoalInput>) =>
    api.put<SavingsGoal[]>(`/savings-goals/${id}`, data),
  delete: (id: number) => api.delete(`/savings-goals/${id}`),
  reorder: (goalIds: number[]) =>
    api.post<SavingsGoal[]>("/savings-goals/reorder", { goal_ids: goalIds }),
  close: (id: number) => api.post<SavingsGoal[]>(`/savings-goals/${id}/close`),
  reopen: (id: number) => api.post<SavingsGoal[]>(`/savings-goals/${id}/reopen`),
  /** Put money in (positive) or take it out (negative). */
  addEntry: (goalId: number, amount: number, note?: string | null) =>
    api.post<SavingsGoal[]>(`/savings-goals/${goalId}/entries`, {
      amount,
      note: note ?? null,
    }),
  deleteEntry: (entryId: number) =>
    api.delete<SavingsGoal[]>(`/savings-goals/entries/${entryId}`),
  /** Fund this month's suggestions; `null` funds every goal that has one. */
  fund: (goalIds: number[] | null) =>
    api.post<SavingsGoal[]>("/savings-goals/fund", { goal_ids: goalIds }),
  getFreeCash: () => api.get<SavingsGoalFreeCash>("/savings-goals/free-cash"),
  /** Applies the current `cover_plan`. */
  cover: () => api.post<SavingsGoal[]>("/savings-goals/free-cash/cover"),
  getYearly: () => api.get<YearlyGrowth>("/savings-goals/yearly"),
  /** `null` clears the year's target. */
  setYearlyTarget: (year: number, targetAmount: number | null) =>
    api.put<YearlyGrowth>(`/savings-goals/yearly/${year}/target`, {
      target_amount: targetAmount,
    }),
  /** Month-end balances and changes. `months: 0` asks for the whole timeline. */
  getTimeline: (months: number) =>
    api.get<SavingsGoalTimeline>("/savings-goals/timeline", {
      params: { months },
    }),
  getLinks: (goalId?: number) =>
    api.get<SavingsGoalLink[]>("/savings-goals/links", {
      params: goalId ? { goal_id: goalId } : undefined,
    }),
  link: (
    goalId: number,
    payload: {
      source_type: "transaction" | "split";
      source_id: number;
      source_table: string;
      link_type: SavingsGoalLinkType;
    },
  ) => api.post<SavingsGoal[]>(`/savings-goals/${goalId}/links`, payload),
  unlink: (linkId: number) => api.delete(`/savings-goals/links/${linkId}`),
  /**
   * Spend a category (optionally narrowed to tags) out of a goal — a project
   * budget or a yearly envelope in one link. `category: null` clears it.
   */
  setSpendingLink: (
    goalId: number,
    category: string | null,
    tags: string[] | null = null,
  ) =>
    api.put<SavingsGoal[]>(`/savings-goals/${goalId}/spending-link`, {
      category,
      tags,
    }),
};

export const backupApi = {
  list: () =>
    api.get<
      { filename: string; created_at: string; size_bytes: number }[]
    >("/backups/"),
  create: () =>
    api.post<{ filename: string; created_at: string; size_bytes: number }>(
      "/backups/",
    ),
  restore: (filename: string) =>
    api.post<{ status: string; filename: string }>("/backups/restore", {
      filename,
    }),
};

export const testingApi = {
  prepareDemo: () =>
    api.post<{ status: string; created: boolean }>("/testing/demo/prepare"),
  resetDemo: () => api.post<{ status: string }>("/testing/demo/reset"),
  getDemoModeStatus: () =>
    api.get<{
      demo_mode: boolean;
      forced: boolean;
      sandboxed: boolean;
      durable: boolean;
      blob_configured: boolean;
    }>(
      "/testing/demo_mode_status",
    ),
};

export interface OnboardingStatus {
  has_credentials: boolean;
  has_transactions: boolean;
  has_budgets: boolean;
  has_investments: boolean;
  is_first_run: boolean;
}

/** The schedule accounts without one of their own follow. */
export type SyncScheduleDefault = Pick<SyncSchedule, "interval_days" | "hour">;

/** One connected account's automatic-sync schedule (`GET /sync-schedules/`). */
export interface SyncSchedule {
  service: string;
  provider: string;
  account_name: string;
  /** Days between automatic syncs; 0 = automatic sync is off. */
  interval_days: number;
  /** Earliest local hour (0-23) an automatic sync may start. */
  hour: number;
  /** It follows the default schedule rather than one of its own. */
  is_default: boolean;
  needs_reentry: boolean;
  /** Local ISO time of the next automatic sync, or null when none is planned. */
  next_run: string | null;
}

export const syncSchedulesApi = {
  list: () => api.get<SyncSchedule[]>("/sync-schedules/"),
  update: (payload: {
    service: string;
    provider: string;
    account_name: string;
    interval_days: number;
    hour: number;
  }) => api.put<SyncSchedule>("/sync-schedules/", payload),
  /** Drop an account's own schedule, so it follows the default again. */
  reset: (account: { service: string; provider: string; account_name: string }) =>
    api.delete<SyncSchedule>("/sync-schedules/", { params: account }),
  getDefault: () => api.get<SyncScheduleDefault>("/sync-schedules/default"),
  updateDefault: (payload: SyncScheduleDefault & { clear_overrides: boolean }) =>
    api.put<SyncScheduleDefault>("/sync-schedules/default", payload),
};

/** Web Push: the server key, and this browser's subscription. */
export const notificationsApi = {
  publicKey: () =>
    api.get<{ public_key: string }>("/notifications/vapid-public-key"),
  subscribe: (payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    language: string;
  }) => api.post("/notifications/subscriptions", payload),
  unsubscribe: (endpoint: string) =>
    api.post("/notifications/subscriptions/remove", { endpoint }),
  status: (endpoint: string) =>
    api.post<{ subscribed: boolean }>("/notifications/subscriptions/status", {
      endpoint,
    }),
  test: (endpoint?: string) =>
    api.post<{ delivered: number }>("/notifications/test", { endpoint }),
};

export const onboardingApi = {
  getStatus: () => api.get<OnboardingStatus>("/onboarding/status"),
};

export interface VersionInfo {
  version: string;
  platform: string;
}

export const versionApi = {
  get: () => api.get<VersionInfo>("/version"),
};

export interface UpdateInfo {
  current: string;
  latest: string | null;
  is_outdated: boolean;
  asset_url: string | null;
  html_url: string | null;
  checked_at: string | null;
  error: string | null;
}

export const updatesApi = {
  check: () => api.get<UpdateInfo>("/updates/check"),
  refresh: () => api.post<UpdateInfo>("/updates/check"),
};

export interface UninstallResult {
  status: string;
  keyring_entries_deleted: number;
  user_dir_will_be_removed: boolean;
}

export const uninstallApi = {
  uninstall: (wipe_data: boolean) =>
    api.post<UninstallResult>("/uninstall", { wipe_data }),
};

export default api;

// ---------------------------------------------------------------------------
// Early-retirement calculator (reverse-engineered reference model)
// ---------------------------------------------------------------------------

export interface FireGoal {
  key: string;
  label: string;
  met: boolean;
  shortfall: number;
}

export interface FireMonth {
  index: number;
  year: number;
  month: number;
  age: number;
  net_worth: number;
  cash: number;
  assets: Record<string, number>;
  incomes: Record<string, number>;
  expenses: Record<string, number>;
  liabilities: number;
}

export interface FireRecommendation {
  action: string;
  reason: string;
  outcome: string;
  months_saved: number;
  missing_piece: number;
  token: string;
}

export interface FireAnnuity {
  owner: string;
  source: string;
  component: string;
  recognised: boolean;
  claim_age: number;
  monthly: number;
  factor: number | null;
  description: string;
}

export interface FireWithdrawal {
  source: string;
  description: string;
  from_age: number;
  to_age: number;
  monthly_average: number;
}

export interface FireSnapshot {
  label: string;
  year: number;
  month: number;
  net_worth: number;
  breakdown: Record<string, number>;
  shortfall_capital: number;
}

export interface FirePensionIncome {
  owner: string;
  age: number;
  monthly: number;
}

export interface FireProjection {
  status: "success" | "goals_not_met" | "no_result" | "needs_setup";
  retire_index: number | null;
  retire_age: number | null;
  retire_year: number | null;
  retire_month: number | null;
  search_limit_months: number;
  inferred: boolean;
  goals: FireGoal[];
  months: FireMonth[];
  recommendation: FireRecommendation | null;
  annuities: FireAnnuity[];
  withdrawal_plan: FireWithdrawal[];
  snapshots: FireSnapshot[];
  pension_income: FirePensionIncome[];
}

/** A tracked account the plan can hold as a row: `source` names it (`investment:12`). */
export interface FireTrackedRow {
  source: string;
  label: string;
  /** Follow the account on every read; keyed by field stem, without the row index. */
  fields: Record<string, string>;
  /** Written only when the row is first added. */
  seed: Record<string, string>;
}

export interface FirePlan {
  /** False while the plan is only derived from tracked data and never saved. */
  saved: boolean;
  fields: Record<string, string>;
  /** Single-value fields that follow tracked data until the user edits them. */
  linked: string[];
  tracked: {
    scalars: Record<string, string>;
    rows: Record<string, FireTrackedRow[]>;
  };
}

export const fireApi = {
  calculate: (fields: Record<string, string>, decumulationReturnPct?: number) =>
    api.post<FireProjection>("/fire/calculate", {
      fields,
      decumulation_return_pct: decumulationReturnPct ?? null,
    }),
  getPlan: () => api.get<FirePlan>("/fire/plan"),
  savePlan: (fields: Record<string, string>, linked: string[]) =>
    api.put<FirePlan>("/fire/plan", { fields, linked }),
  resetPlan: () => api.delete<FirePlan>("/fire/plan"),
  /** `advice: false` skips the optimiser's second search; the dashboard card does not show it. */
  getPlanProjection: (advice = true) =>
    api.get<FireProjection>("/fire/plan/projection", { params: { advice } }),
};

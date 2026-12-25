import { QueryClient, type Query } from "@tanstack/react-query";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import { createStore, get, set, del } from "idb-keyval";
import { createMutationCache } from "./queryInvalidation";

/**
 * Query keys whose data must never be persisted to disk.
 *
 * Match by the first segment of the key array. We intentionally exclude
 * anything tied to active scraping or one-off previews — restoring a stale
 * scrape "in-progress" value across reloads would mislead the UI.
 */
const NON_PERSISTABLE_KEY_PREFIXES = new Set<string>([
  // Mirrors the SW's /api/scraping/* exclusion (rules/frontend_pwa.md says
  // both cache layers must agree). This is the ONLY scraping-backed query
  // key in the app — live scraper status is polled imperatively through
  // `scrapingApi.getStatus` in `hooks/useScrapingPoller.ts`, never via React
  // Query, so there is no "scrapingStatus"/"scraping-status" entry to
  // exclude (two such dead strings used to sit here matching nothing).
  "last-scrapes",
  // Mirrors the SW's /api/sync-schedules exclusion: each account's next
  // automatic sync moves whenever a sync runs.
  "sync-schedules",
  // Hits /api/credentials/providers — mirrors the SW's /api/credentials*
  // exclusion; the key itself doesn't contain "credential" so the heuristic
  // below misses it.
  "providers",
  // Backup listing mirrors the SW's /api/backups exclusion — never
  // persisted (it was previously plain useState, so no stale cache exists
  // and no PERSIST_BUSTER bump is needed).
  "backups",
  // Read-only POST "preview" endpoints the pages treat as queries. This is
  // the only one that actually reaches the cache: the retirement Calculate
  // preview is plain component state (see RetirementGoalForm), not a query,
  // so the old "retirement-preview" / "suggestion-preview" / "rule-conflicts"
  // entries here matched nothing and were removed.
  "rule-preview",
  "onboardingStatus",
  // Update-availability is intentionally not persisted: the source of
  // truth is the backend's 24h disk cache. A stale IndexedDB hydration
  // would suppress a fresh "version available" toast across reloads.
  "updateCheck",
  // ``versionInfo`` is read-only and tied to the running backend
  // binary; persisting it across reloads would let an old version
  // string survive a self-upgrade.
  "versionInfo",
]);

/**
 * Anything credential-related is force-excluded regardless of the exact
 * key shape — even though only metadata like "you have a Bank Hapoalim
 * account" hits the cache (real secrets live in the OS keyring), that
 * metadata is still PII we don't want sitting in IndexedDB on a shared
 * or stolen device.
 */
function isCredentialQuery(key: readonly unknown[]): boolean {
  return key.some(
    (segment) =>
      typeof segment === "string" && segment.toLowerCase().includes("credential"),
  );
}

const DB_NAME = "finance-analysis";
const STORE_NAME = "react-query";
const CACHE_KEY = "tq-cache-v1";

const idbStore = createStore(DB_NAME, STORE_NAME);

// What happens to the query cache around every write, app-wide. Built in
// `queryInvalidation.ts` so a test can drive the same wiring against its own
// client; it takes a getter because the client below is constructed *with*
// this cache and so does not exist yet.
const mutationCache = createMutationCache(() => queryClient);

export const queryClient = new QueryClient({
  mutationCache,
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      // Keep cached data around long enough for a "load instantly from
      // disk while we refetch" experience after a cold start.
      gcTime: 1000 * 60 * 60 * 24 * 7, // 7 days
      retry: 1,
      // Returning to the tab must not replay the loading experience. This
      // app is local-first: server data only changes through the user's own
      // mutations (covered by the global invalidator above) or an in-app
      // scrape — there is no other writer to poll for. The default
      // focus-refetch just burst-refetched every active query after >5 min
      // away (chart redraws, network churn) for data that couldn't have
      // changed. Navigation/mount refetches of stale data still apply.
      refetchOnWindowFocus: false,
    },
  },
});

export const queryPersister = createAsyncStoragePersister({
  storage: {
    getItem: (key) => get<string>(key, idbStore).then((v) => v ?? null),
    setItem: (key, value) => set(key, value, idbStore),
    removeItem: (key) => del(key, idbStore),
  },
  key: CACHE_KEY,
  // Every write re-serializes the whole snapshot (tens of MB with a long
  // history), so writes are spaced out. A stale snapshot is safe: App.tsx
  // revalidates whatever it restores.
  throttleTime: 3000,
});

/**
 * Large reads that are cheap to ask again and rarely the first thing on
 * screen: kept in memory, left out of the snapshot so it stays small enough
 * to re-serialize on every throttle tick.
 *
 * - Transaction lists other than the default merged one: the split-parents
 *   variant and the insurance list each repeat most of the history.
 * - Monthly budget analyses other than the current month: every month the
 *   user stepped through was written, one full ledger each.
 * - The retirement projection: a month-by-month series to age 81.
 */
function isBulkyQuery(key: readonly unknown[]): boolean {
  const [head, kind] = key;
  if (head === "transactions" && kind === "list") {
    return key[2] !== "all" || key[3] !== false;
  }
  if (head === "budget" && kind === "analysis") {
    const now = new Date();
    return key[2] !== now.getFullYear() || key[3] !== now.getMonth() + 1;
  }
  return head === "fire" && kind === "plan-projection";
}

export function shouldDehydrateQuery(query: Query): boolean {
  if (query.state.status !== "success") return false;
  const head = query.queryKey[0];
  if (typeof head !== "string") return false;
  if (NON_PERSISTABLE_KEY_PREFIXES.has(head)) return false;
  if (isCredentialQuery(query.queryKey)) return false;
  if (isBulkyQuery(query.queryKey)) return false;
  return true;
}

/**
 * Bumped whenever the on-disk cache shape changes (e.g. an API response
 * type was renamed). A mismatch causes the persister to discard the saved
 * cache instead of hydrating stale data into incompatible components.
 */
// v2: "last-scrapes" and "providers" became non-persistable; discard caches
// that still hold them.
// v3: query keys were centralized (services/queryKeys.ts) — old persisted
// entries use retired key shapes and must be discarded, not hydrated.
// v4: `PendingRefund` gained `links` / `total_refunded` / `remaining` and
// `Liability` gained `current_rate` / `rate_spread` plus new `loan_type`
// values after the v3 bump; a hydrated v3 snapshot would feed the new
// components the old shape. Also discards the orphan `["retirement", …]`
// prefetch entries written under the drifted literal keys in
// services/routePrefetch.ts.
// v5: per-client Demo Mode replaced the old global toggle. Before this
// change, a demo response could be cached under a real-mode query key (the
// header didn't vary the key), so upgrading clients may be holding demo
// payloads persisted as if they were real data. Discard everything written
// before the bump.
// v6: every insight card gained a `key` — the identity its dismiss button
// posts. A hydrated v5 snapshot would render cards whose X has nothing to
// send, so discard caches written before the field existed.
// v7: `/budget/trend` points gained `limits`, the cap each rule carried that
// month. A hydrated v6 snapshot has no such field, so every monthly
// sparkline would fall back to drawing its whole history against today's
// limit — the very thing the stepped reference exists to stop.
// v8: investment analysis swapped `monthly_transactions` for per-date `flows`
// and its metrics gained `opening_balance`. A hydrated v7 snapshot would show
// a Keren Hishtalmut's snapshot table with no deposits at all.
// v9: the Income & Expenses card dropped two endpoints and re-keyed the two it
// kept (they carry the project and loans filters now). The old entries can
// never be read again, so they would sit in IndexedDB until something else
// bumped this; the category breakdown also started reporting a category left
// in credit as a negative, which a v8 snapshot has no way to show.
// v10: savings goals became manual — every goal, free-cash, timeline and
// budget-month payload changed shape (entries, balances, a cover plan in
// place of the waterfall's allocations), so a v9 snapshot cannot render.
// v11: the yearly read measures net worth growth instead of savings — every
// year's fields changed, so a v10 snapshot would print NaN at the card's top.
export const PERSIST_BUSTER = "v11";

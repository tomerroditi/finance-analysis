import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { scrapingApi } from "../services/api";
import { makeQueryKeys, qkPrefix } from "../services/queryKeys";
import { ONBOARDING_STATUS_KEY } from "./useOnboardingStatus";
import { useScrapingStore, isLive } from "../stores/scrapingStore";
import type { Account } from "../stores/scrapingStore";
import { INITIAL_2FA_COOLDOWN_SECONDS } from "./useScraping";

/** How often the backend is asked for each live scrape's status. */
export const POLL_INTERVAL_MS = 2000;

/** How often an on-screen app asks which scrapes the server is running. */
export const ACTIVE_REFRESH_MS = 30_000;

/**
 * Adopt every scrape the backend is running that the store does not know.
 *
 * Resolves `true` once the answer is in (whether or not it added anything),
 * `false` when the request failed.
 */
export async function hydrateActiveScrapes(
  isCancelled: () => boolean = () => false,
): Promise<boolean> {
  try {
    const res = await scrapingApi.getActive();
    if (!isCancelled() && res.data.length > 0) {
      useScrapingStore.getState().hydrate(res.data);
    }
    return true;
  } catch (e) {
    // Non-fatal: the user simply sees idle cards until they act, which is
    // exactly the pre-hydration behaviour.
    console.error("Failed to load active scrapers:", e);
    return false;
  }
}

/**
 * Query-key prefixes a finished scrape invalidates.
 *
 * A successful scrape writes new transactions (and, for insurance
 * providers, new policy balances) straight into the DB. Completion is
 * detected by POLLING, not by a mutation, so the shared
 * `MutationCache.onSuccess` sweep in `queryClient.ts` never fires for it —
 * whatever isn't listed here stays stale for the full 5-minute
 * `staleTime`, i.e. freshly scraped transactions were invisible on the
 * Transactions / Dashboard / Budget pages for up to five minutes.
 *
 * Deliberately a list rather than a bare `invalidateQueries()`:
 * `.claude/rules/frontend_components.md` → "Don't fan out invalidation in
 * mutation hot paths". Everything here is downstream of what a scrape writes:
 * new rows (and the auto-tagging that may mint categories), the balances and
 * holdings computed from them (savings goals, investments, the liabilities a
 * pension loan mirrors, cash, the retirement plan), and whether the database
 * holds any transactions at all.
 */
export const SCRAPE_COMPLETION_PREFIXES = [
  qkPrefix.transactions,
  qkPrefix.analytics,
  qkPrefix.budget,
  qkPrefix.pendingRefunds,
  qkPrefix.insuranceAccounts,
  qkPrefix.bankBalances,
  qkPrefix.cardBilling,
  qkPrefix.lastScrapes,
  qkPrefix.syncSchedules,
  qkPrefix.savingsGoals,
  qkPrefix.categories,
  qkPrefix.investments,
  qkPrefix.liabilities,
  qkPrefix.cashBalances,
  qkPrefix.fire,
  ONBOARDING_STATUS_KEY,
] as const;

/**
 * Refresh everything a finished scrape feeds.
 *
 * Joins any refetch already under way: one restart per finished account
 * would run every read N times when a "Scrape all" lands together.
 */
function refreshAfterScrape(queryClient: QueryClient): void {
  for (const queryKey of SCRAPE_COMPLETION_PREFIXES) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

const accountKey = (account: Account) =>
  `${account.service}|${account.provider}|${account.account_name}`;

/** What this tab already knows about each account's last successful sync. */
export interface SyncWatch {
  /** Last sync times as of the previous look, `null` before the first one. */
  seen: Map<string, string | null> | null;
  /** Accounts whose sync the poller watched finish, so already refreshed. */
  refreshed: Set<string>;
}

export function newSyncWatch(): SyncWatch {
  return { seen: null, refreshed: new Set() };
}

/**
 * Refresh the app when an account synced without this tab watching it.
 *
 * `pollOnce` only sees a scrape finish if the store held it while it was
 * live. One that started *and* ended between two looks — an automatic sync
 * while the phone was asleep, a sync run from another device — was never
 * live here, so its transactions stayed invisible until each read aged out.
 * The accounts' own last sync times are the record of it.
 *
 * The first answer only sets what later ones are compared with.
 */
export async function noticeFinishedSyncs(
  queryClient: QueryClient,
  isDemoMode: boolean,
  watch: SyncWatch,
  isCancelled: () => boolean = () => false,
): Promise<void> {
  let accounts: (Account & { last_scrape_date: string | null })[];
  try {
    accounts = await queryClient.fetchQuery({
      queryKey: makeQueryKeys(isDemoMode).scraping.lastScrapes(),
      queryFn: () => scrapingApi.getLastScrapes().then((res) => res.data),
      staleTime: 0,
    });
  } catch {
    // Offline, or a write cancelled the read: the next look compares again.
    return;
  }
  if (isCancelled()) return;

  const live = new Set(
    Object.values(useScrapingStore.getState().runningScrapers)
      .filter(isLive)
      .map((scraper) => accountKey(scraper.account)),
  );
  const previous = watch.seen;
  const seen = new Map(previous);
  let missed = false;
  for (const account of accounts) {
    const key = accountKey(account);
    // `pollOnce` is about to see this one finish, and refreshes then.
    if (live.has(key) && previous?.has(key)) continue;
    const refreshed = watch.refreshed.delete(key);
    const lastSync = account.last_scrape_date;
    if (previous && lastSync && lastSync !== previous.get(key) && !refreshed) {
      missed = true;
    }
    seen.set(key, lastSync);
  }
  watch.seen = seen;
  if (missed) refreshAfterScrape(queryClient);
}

/**
 * Poll every live scrape once and fold the results into the store.
 *
 * Exported for the tests: the interval is otherwise the only way to reach
 * this, and driving it through fake timers makes the assertions about *what*
 * a tick does harder to read than they need to be.
 *
 * @param onFinished - told each account whose scrape this tick saw succeed.
 */
export async function pollOnce(
  queryClient: QueryClient,
  onFinished?: (account: Account) => void,
): Promise<void> {
  // Read the store at tick time rather than closing over a render-time
  // snapshot. The old effect listed `runningScrapers` as a dependency, so
  // every status change tore the interval down and started a fresh one —
  // which also meant a scrape that started mid-interval waited a full extra
  // period before its first poll.
  const store = useScrapingStore.getState();
  const live = Object.values(store.runningScrapers).filter(isLive);
  if (live.length === 0) return;
  let completed = false;
  let failed = false;

  // Concurrently, not serially: with several accounts scraping at once a
  // sequential loop made each tick as slow as the sum of its requests, so
  // the last card in the list updated visibly later than the first.
  await Promise.all(
    live.map(async (scraper) => {
      try {
        const res = await scrapingApi.getStatus(scraper.process_id);
        const newStatus = res.data.status;

        if (newStatus === "waiting_for_2fa") {
          // Seed the resend cooldown from the moment the button appears.
          store.seedInitialCooldown(
            scraper.process_id,
            Date.now() + INITIAL_2FA_COOLDOWN_SECONDS * 1000,
          );
        }

        if (
          newStatus !== scraper.status ||
          Date.now() - scraper.last_updated > 5000
        ) {
          if (newStatus === "success" && scraper.status !== "success") {
            completed = true;
            onFinished?.(scraper.account);
          }
          if (newStatus === "failed") failed = true;
          store.updateStatus(scraper.process_id, {
            status: newStatus,
            error_message: res.data.error_message,
            error_type: res.data.error_type,
          });
        }
      } catch (e) {
        console.error("Failed to check status for", scraper.process_id, e);
      }
    }),
  );

  // Once per tick however many accounts finished in it.
  if (completed) refreshAfterScrape(queryClient);
  // A failure changes only the attempt history, which brings a dismissed sync
  // reminder back.
  else if (failed) void queryClient.invalidateQueries({ queryKey: qkPrefix.lastScrapes });
}

/**
 * Drive scrape polling and cold-load hydration for the whole app.
 *
 * Mount exactly once, above the router — see `ScrapingTracker`. Polling used
 * to live inside `useScraping`, so it stopped the moment the Data Sources
 * page unmounted: a scrape that finished while the user was on another page
 * never fired its completion invalidations, and coming back showed stale
 * numbers until the 5-minute `staleTime` lapsed. Worse, a 2FA prompt could
 * not be answered off-page at all, because the `process_id` it needed had
 * gone with the component.
 *
 * @param isDemoMode - the client's current Demo Mode. A change swaps the
 *   database underneath us without a page reload, and `process_id` is a
 *   per-database autoincrement, so the store is cleared rather than carried
 *   across.
 */
export function useScrapingPoller(isDemoMode: boolean): void {
  const queryClient = useQueryClient();
  const setDemo = useScrapingStore((s) => s.setDemo);
  const syncWatch = useRef<SyncWatch>(newSyncWatch());

  useEffect(() => {
    setDemo(isDemoMode);
  }, [isDemoMode, setDemo]);

  // Re-adopt whatever is still live on a cold load. The backend's
  // `_active_scrapers` registry is the source of truth for what is running;
  // without this, a reload (or a first paint on another page) shows idle
  // cards for scrapes the server is still working on.
  //
  // Asked again whenever the app comes back to the foreground and every
  // ACTIVE_REFRESH_MS while it is on screen: an automatic sync starts on the
  // server with no click in this tab, and its code prompt has to reach an
  // app that was already open. The same look asks when each account last
  // synced, for the scrapes that came and went in between.
  useEffect(() => {
    let cancelled = false;
    syncWatch.current = newSyncWatch();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void hydrateActiveScrapes(() => cancelled);
      void noticeFinishedSyncs(queryClient, isDemoMode, syncWatch.current, () => cancelled);
    };
    refresh();
    const onVisible = () => refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const interval = setInterval(refresh, ACTIVE_REFRESH_MS);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      clearInterval(interval);
    };
  }, [isDemoMode, queryClient]);

  const inFlight = useRef(false);

  useEffect(() => {
    // One interval for the app's whole lifetime, with no dependency on the
    // scraper map: ticks are cheap and return immediately when nothing is
    // live, which is far less machinery than tearing the timer down and
    // rebuilding it on every status change.
    const interval = setInterval(async () => {
      // A slow round trip must not stack ticks — with several accounts
      // scraping, overlapping ticks would re-fire the same completion
      // invalidations and hammer the backend.
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        await pollOnce(queryClient, (account) =>
          syncWatch.current.refreshed.add(accountKey(account)),
        );
      } finally {
        inFlight.current = false;
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [queryClient]);
}

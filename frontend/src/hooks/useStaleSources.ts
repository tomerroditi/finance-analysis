import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "../context/DemoModeContext";
import { scrapingApi } from "../services/api";
import { isStaleScrape } from "../utils/lastScrapes";
import { useQueryKeys } from "./useQueryKeys";

interface AccountScrape {
  service: string;
  provider: string;
  account_name: string;
  last_scrape_date: string | null;
  /** Absent from a response cached before the field existed. */
  last_failed_date?: string | null;
}

const STORAGE_KEY_BASE = "fad_stale_sources_dismissed";

// Dates the dismissal by the sync attempts it was about, so it lapses by
// itself: a sync that fails afterwards is news, and once the account syncs its
// next overdue spell is a new reminder.
const reminderKey = (s: AccountScrape) =>
  [
    s.service,
    s.provider,
    s.account_name,
    s.last_scrape_date ?? "never",
    s.last_failed_date ?? "never",
  ].join("|");

const subscribers = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  subscribers.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    subscribers.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function parseKeys(raw: string | null): Set<string> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

/**
 * The connected accounts that have not synced in over a week (or ever) and
 * whose reminder was not dismissed in this browser. Shared by the navigation
 * badge, the dashboard's "Needs you" list and the Data Sources notice, so a
 * dismissal quiets all three at once and they never count differently.
 */
export function useStaleSources() {
  const qk = useQueryKeys();
  const { isDemoMode } = useDemoMode();
  const storageKey = `${STORAGE_KEY_BASE}.${isDemoMode ? "demo" : "real"}`;
  const raw = useSyncExternalStore(subscribe, () => readRaw(storageKey));

  const { data: lastScrapes } = useQuery<AccountScrape[]>({
    queryKey: qk.scraping.lastScrapes(),
    queryFn: () => scrapingApi.getLastScrapes().then((res) => res.data),
    staleTime: 5 * 60 * 1000,
  });

  const stale = useMemo(
    () => lastScrapes?.filter((s) => isStaleScrape(s.last_scrape_date)) ?? [],
    [lastScrapes],
  );
  const waiting = useMemo(() => {
    const dismissed = parseKeys(raw);
    return stale.filter((s) => !dismissed.has(reminderKey(s)));
  }, [stale, raw]);

  /** Dismiss every reminder there is now; lapsed ones drop off the list. */
  const dismissAll = useCallback(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(stale.map(reminderKey)));
    } catch {
      /* per-browser convenience only */
    }
    subscribers.forEach((notify) => notify());
  }, [stale, storageKey]);

  return { waiting, dismissAll };
}

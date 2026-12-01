import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { scrapingApi } from "../services/api";
import { useQueryKeys } from "./useQueryKeys";

const STALE_AFTER_DAYS = 7;
const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * How many connected accounts have not synced in over a week (or ever).
 * Shared by the navigation badge and the dashboard's "Needs you" list so the
 * two can never count differently.
 */
export function useStaleSourceCount(): number {
  const qk = useQueryKeys();
  const { data: lastScrapes } = useQuery({
    queryKey: qk.scraping.lastScrapes(),
    queryFn: () => scrapingApi.getLastScrapes().then((res) => res.data),
    staleTime: 5 * 60 * 1000,
  });

  return useMemo(
    () =>
      lastScrapes?.filter((s: { last_scrape_date: string | null }) => {
        if (!s.last_scrape_date) return true;
        // eslint-disable-next-line react-hooks/purity
        const age = Date.now() - new Date(s.last_scrape_date).getTime();
        return age / DAY_MS > STALE_AFTER_DAYS;
      }).length ?? 0,
    [lastScrapes],
  );
}

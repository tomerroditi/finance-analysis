import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { scrapingApi } from "../services/api";
import { isStaleScrape } from "../utils/lastScrapes";
import { useQueryKeys } from "./useQueryKeys";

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
      lastScrapes?.filter((s: { last_scrape_date: string | null }) =>
        isStaleScrape(s.last_scrape_date),
      ).length ?? 0,
    [lastScrapes],
  );
}

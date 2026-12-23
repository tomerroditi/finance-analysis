import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DemoModeProvider } from "../context/DemoModeContext";
import { scrapingApi, testingApi } from "../services/api";
import { useStaleSources } from "./useStaleSources";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const scrape = (
  account_name: string,
  last_scrape_date: string | null,
  last_failed_date: string | null = null,
) => ({
  service: "banks",
  provider: "hapoalim",
  account_name,
  last_scrape_date,
  last_failed_date,
});

function renderWith(scrapes: ReturnType<typeof scrape>[]) {
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as never);
  vi.spyOn(scrapingApi, "getLastScrapes").mockResolvedValue({ data: scrapes } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <DemoModeProvider>{children}</DemoModeProvider>
    </QueryClientProvider>
  );
  // Two readers, as the navigation badge and the page are.
  return renderHook(() => ({ page: useStaleSources(), badge: useStaleSources() }), { wrapper });
}

const names = (waiting: { account_name: string }[]) => waiting.map((s) => s.account_name);

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("useStaleSources", () => {
  it("dismisses for every reader at once, and stays dismissed", async () => {
    const scrapes = [scrape("Old", daysAgo(10)), scrape("Fresh", daysAgo(1))];
    const { result, unmount } = renderWith(scrapes);
    await waitFor(() => expect(names(result.current.badge.waiting)).toEqual(["Old"]));

    act(() => result.current.page.dismissAll());
    expect(result.current.badge.waiting).toEqual([]);
    unmount();

    // A later account is a reminder of its own; the dismissed one stays out.
    const again = renderWith([...scrapes, scrape("New", null)]);
    await waitFor(() => expect(names(again.result.current.badge.waiting)).toEqual(["New"]));
  });

  it("reminds again when a sync fails after the dismissal", async () => {
    const lastSync = daysAgo(10);
    const first = renderWith([scrape("Old", lastSync, daysAgo(2))]);
    await waitFor(() => expect(first.result.current.page.waiting).toHaveLength(1));
    act(() => first.result.current.page.dismissAll());
    expect(first.result.current.page.waiting).toEqual([]);
    first.unmount();

    const later = renderWith([scrape("Old", lastSync, daysAgo(0))]);
    await waitFor(() => expect(later.result.current.page.waiting).toHaveLength(1));
  });

  it("reminds again when an account synced since and fell behind once more", async () => {
    const first = renderWith([scrape("Old", daysAgo(30))]);
    await waitFor(() => expect(first.result.current.page.waiting).toHaveLength(1));
    act(() => first.result.current.page.dismissAll());
    first.unmount();

    const later = renderWith([scrape("Old", daysAgo(9))]);
    await waitFor(() => expect(later.result.current.page.waiting).toHaveLength(1));
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createElement } from "react";
import { DialogProvider } from "../context/DialogContext";
import {
  useScraping,
  RESEND_COOLDOWN_SECONDS,
  INITIAL_2FA_COOLDOWN_SECONDS,
} from "./useScraping";
import { useScrapingPoller } from "./useScrapingPoller";
import { scrapingApi } from "../services/api";
import { useScrapingStore } from "../stores/scrapingStore";
import type { ScraperState } from "./useScraping";

vi.mock("../context/DemoModeContext", () => ({
  useDemoMode: () => ({ isDemoMode: false }),
}));

vi.mock("../services/api", () => ({
  credentialsApi: { getAccounts: vi.fn().mockResolvedValue({ data: [] }) },
  scrapingApi: {
    start: vi.fn().mockResolvedValue({ data: 1 }),
    getStatus: vi.fn().mockResolvedValue({ data: { status: "in_progress" } }),
    getActive: vi.fn().mockResolvedValue({ data: [] }),
    getLastScrapes: vi.fn().mockResolvedValue({ data: [] }),
    abort: vi.fn().mockResolvedValue({ data: { status: "aborted" } }),
    submit2fa: vi.fn().mockResolvedValue({ data: { status: "success" } }),
    resend2fa: vi
      .fn()
      .mockResolvedValue({ data: { status: "resent", process_id: 1 } }),
  },
}));

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient();
  return createElement(
    QueryClientProvider,
    { client: qc },
    createElement(DialogProvider, null, children),
  );
}

const acc = { service: "banks", provider: "onezero", account_name: "Acc" };

/**
 * Mount the hook the way the app does: alongside the app-wide poller that
 * `ScrapingTracker` owns. Polling and cold-load hydration no longer live in
 * `useScraping`, so a bare `renderHook(useScraping)` would never advance a
 * scrape's status.
 */
function renderScraping(customWrapper = wrapper) {
  return renderHook(
    () => {
      useScrapingPoller(false);
      return useScraping();
    },
    { wrapper: customWrapper },
  );
}

const waitingScraper: ScraperState = {
  process_id: 1,
  account: acc,
  status: "waiting_for_2fa",
  last_updated: Date.now(),
};

describe("useScraping when the server refuses", () => {
  const refusal = Object.assign(new Error("500"), { response: { status: 500 } });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("says a sync did not start", async () => {
    vi.mocked(scrapingApi.start).mockRejectedValueOnce(refusal);
    const { result } = renderScraping();
    await act(() => result.current.startScraper(acc, null));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("names every account that did not start in one notice", async () => {
    vi.mocked(scrapingApi.start)
      .mockRejectedValueOnce(refusal)
      .mockResolvedValueOnce({ data: 2 } as never)
      .mockRejectedValueOnce(refusal);
    const { result } = renderScraping();
    act(() =>
      result.current.scrapeAll(
        ["First", "Second", "Third"].map((account_name) => ({ ...acc, account_name })),
        null,
      ),
    );
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1));
  });

  it("says a running sync did not stop, and keeps showing it as running", async () => {
    vi.mocked(scrapingApi.start).mockResolvedValueOnce({ data: 9 } as never);
    vi.mocked(scrapingApi.abort).mockRejectedValueOnce(refusal);
    const { result } = renderScraping();
    await act(() => result.current.startScraper(acc, null));
    const running = result.current.getScraperForAccount(acc)!;
    await act(() => result.current.abortScraper(running));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(result.current.getScraperForAccount(acc)?.status).toBe("in_progress");
  });

  it("leaves a server it could not reach to the app-wide notice", async () => {
    vi.mocked(scrapingApi.start).mockRejectedValueOnce(new Error("Network Error"));
    const { result } = renderScraping();
    await act(() => result.current.startScraper(acc, null));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("useScraping hydration from the backend", () => {
  // Scraper state now lives in a store that outlives every component, so
  // in-app navigation no longer loses it. Hydration still matters for a COLD
  // load — a reload, or a first paint that happens while the backend is
  // already mid-scrape — where the store starts empty and the backend's
  // `_active_scrapers` registry is the only record of what is running.
  beforeEach(() => vi.clearAllMocks());

  it("restores an in-flight scraper on mount so a remount shows it as running", async () => {
    (scrapingApi.getActive as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: [
        {
          process_id: 42,
          service: "banks",
          provider: "onezero",
          account_name: "Acc",
          status: "waiting_for_2fa",
        },
      ],
    });

    const { result } = renderScraping();

    await waitFor(() => expect(result.current.isAnyScraping).toBe(true));
    expect(result.current.getScraperForAccount(acc)).toMatchObject({
      process_id: 42,
      status: "waiting_for_2fa",
    });
  });

  it("keeps a locally-started scraper when hydration resolves afterwards", async () => {
    // The hydration response is a snapshot taken before this scrape existed;
    // merging (rather than replacing) is what stops it from erasing a scrape
    // the user kicked off microseconds earlier.
    let resolveActive: (v: unknown) => void = () => {};
    (scrapingApi.getActive as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveActive = resolve;
      }),
    );
    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: 7,
    });

    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });

    await act(async () => {
      resolveActive({ data: [] });
    });

    await waitFor(() =>
      expect(result.current.getScraperForAccount(acc)).toMatchObject({
        process_id: 7,
        status: "in_progress",
      }),
    );
  });

  it("survives a failing /active call without breaking the hook", async () => {
    (scrapingApi.getActive as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("offline"),
    );
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { result } = renderScraping();

    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(result.current.isAnyScraping).toBe(false);
    consoleError.mockRestore();
  });
});

describe("useScraping.startScraper force2fa", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends force_2fa: true when opts.force2fa is set", async () => {
    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, 30, { force2fa: true });
    });
    await waitFor(() =>
      expect(scrapingApi.start).toHaveBeenCalledWith(
        expect.objectContaining({
          service: "banks",
          provider: "onezero",
          account: "Acc",
          scraping_period_days: 30,
          force_2fa: true,
        }),
      ),
    );
  });

  it("omits force_2fa when no opts are passed", async () => {
    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, null);
    });
    await waitFor(() => expect(scrapingApi.start).toHaveBeenCalledTimes(1));
    const payload = (scrapingApi.start as unknown as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    expect(payload.force_2fa).toBeUndefined();
  });
});

describe("useScraping.scrapeAll", () => {
  beforeEach(() => vi.clearAllMocks());

  const idleAcc = { service: "banks", provider: "hapoalim", account_name: "Idle" };
  const runningAcc = {
    service: "banks",
    provider: "onezero",
    account_name: "Running",
  };
  const waiting2faAcc = {
    service: "credit_cards",
    provider: "max",
    account_name: "Waiting2fa",
  };

  it("does not call startScraper for an account already in_progress or waiting_for_2fa, but does for idle accounts", async () => {
    // Two distinct process_ids so seeding runningAcc and waiting2faAcc into
    // runningScrapers doesn't have the second startScraper's default `{
    // data: 1 }` response clobber the first one's entry under the same
    // dict key. Use *Once so the mock's steady-state resolution (used by
    // later describe blocks in this file) is untouched.
    (scrapingApi.start as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: 201 })
      .mockResolvedValueOnce({ data: 202 });

    const { result } = renderScraping();

    // Seed runningAcc into runningScrapers as "in_progress" — startScraper's
    // normal, only outcome.
    await act(async () => {
      await result.current.startScraper(runningAcc, null);
    });

    // Drive waiting2faAcc into a genuine "waiting_for_2fa" state through the
    // same public path the "restarted" resend flow uses elsewhere in this
    // file (see useScraping.resendTfa 'swaps in the new process id under
    // "restarted"' below): start it, then resolve resend2fa with a
    // different process_id so resendTfa tracks the new process as
    // waiting_for_2fa. This proves the dedupe against real hook state
    // instead of a hand-constructed fixture.
    await act(async () => {
      await result.current.startScraper(waiting2faAcc, null);
    });
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "restarted", process_id: 999 },
    });
    const seededWaiting = result.current.getScraperForAccount(waiting2faAcc);
    expect(seededWaiting).toBeDefined();
    await act(async () => {
      await result.current.resendTfa(seededWaiting!);
    });
    expect(result.current.getScraperForAccount(waiting2faAcc)?.status).toBe(
      "waiting_for_2fa",
    );

    (scrapingApi.start as ReturnType<typeof vi.fn>).mockClear();

    await act(async () => {
      result.current.scrapeAll([idleAcc, runningAcc, waiting2faAcc], null);
    });

    await waitFor(() => expect(scrapingApi.start).toHaveBeenCalledTimes(1));
    expect(scrapingApi.start).toHaveBeenCalledWith(
      expect.objectContaining({
        service: idleAcc.service,
        provider: idleAcc.provider,
        account: idleAcc.account_name,
      }),
    );
  });

  it("starts every account when none are currently active", async () => {
    const { result } = renderScraping();

    await act(async () => {
      result.current.scrapeAll([idleAcc, runningAcc], null);
    });

    await waitFor(() => expect(scrapingApi.start).toHaveBeenCalledTimes(2));
  });
});

describe("useScraping.submitTfa", () => {
  beforeEach(() => vi.clearAllMocks());

  /** Track the waiting scrape the way hydration does. */
  function trackWaiting() {
    act(() => {
      useScrapingStore.getState().hydrate([{ ...acc, process_id: 1, status: "waiting_for_2fa" }]);
    });
  }

  it("reads as in progress once the code is accepted", async () => {
    const { result } = renderScraping();
    trackWaiting();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.submitTfa(waitingScraper, "123456");
    });

    expect(sent).toBe(true);
    expect(result.current.getScraperForAccount(acc)?.status).toBe("in_progress");
    expect(result.current.tfaIsPending).toBe(false);
  });

  it("goes back to waiting when the code never reached the server", async () => {
    // The scrape is still parked on its prompt; left as "in progress" the
    // code box vanished and there was no way to try again.
    vi.mocked(scrapingApi.submit2fa).mockRejectedValueOnce(new Error("offline"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderScraping();
    trackWaiting();

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.submitTfa(waitingScraper, "123456");
    });

    expect(sent).toBe(false);
    expect(result.current.getScraperForAccount(acc)?.status).toBe("waiting_for_2fa");
    expect(result.current.tfaIsPending).toBe(false);
    consoleError.mockRestore();
  });
});

describe("useScraping.resendTfa", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls resend2fa with the account, not abort + start", async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "resent", process_id: 1 },
    });
    const { result } = renderScraping();

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    expect(scrapingApi.resend2fa).toHaveBeenCalledWith(
      "banks",
      "onezero",
      "Acc",
    );
    expect(scrapingApi.abort).not.toHaveBeenCalled();
    expect(scrapingApi.start).not.toHaveBeenCalled();
  });

  it('keeps the same process tracked under "resent"', async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "resent", process_id: 1 },
    });
    const { result } = renderScraping();

    // Seed runningScrapers with the waiting scraper the way startScraper
    // would, so resendTfa has an existing entry to preserve.
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    (scrapingApi.start as ReturnType<typeof vi.fn>).mockClear();

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    const scraper = result.current.getScraperForAccount(acc);
    expect(scraper?.process_id).toBe(1);
  });

  it('swaps in the new process id under "restarted"', async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "restarted", process_id: 2 },
    });
    const { result } = renderScraping();

    await act(async () => {
      await result.current.startScraper(acc, 30);
    });

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    const scraper = result.current.getScraperForAccount(acc);
    expect(scraper?.process_id).toBe(2);
    expect(scraper?.status).toBe("waiting_for_2fa");
  });

  it("starts a 60s cooldown on success", async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "resent", process_id: 1 },
    });
    const { result } = renderScraping();

    expect(result.current.resendCooldownRemaining(1)).toBe(0);

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    expect(RESEND_COOLDOWN_SECONDS).toBe(60);
    expect(result.current.resendCooldownRemaining(1)).toBeGreaterThan(0);
    expect(result.current.resendCooldownRemaining(1)).toBeLessThanOrEqual(
      RESEND_COOLDOWN_SECONDS,
    );
  });

  it("surfaces the server's rate-limit message and still starts the cooldown", async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      response: {
        status: 400,
        data: { detail: "Wait about a minute before requesting another code." },
      },
    });
    const { result } = renderScraping();

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    expect(result.current.resendErrors[1]).toEqual({
      kind: "rate_limited",
      detail: "Wait about a minute before requesting another code.",
    });
    expect(result.current.resendCooldownRemaining(1)).toBeGreaterThan(0);
  });

  it("classifies a 404 as an expired process", async () => {
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      response: { status: 404, data: { detail: "Scraping process not found" } },
    });
    const { result } = renderScraping();

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });

    expect(result.current.resendErrors[1]).toEqual({ kind: "expired" });
  });
});

describe("useScraping.resendTfa restarted — stale process cleanup (regression)", () => {
  // Regression coverage for a leak that `getScraperForAccount` masks: it
  // sorts by highest process_id and returns only the top entry, so a stale
  // old-id record sitting unseen in `runningScrapers` doesn't show up
  // through that lookup even if it's still there. But the *polling effect*
  // iterates every entry whose status is in_progress/waiting_for_2fa —
  // Object.values(runningScrapers).filter(...) — with no dedup by account.
  // If `resendTfa`'s "restarted" branch ever stopped deleting the old
  // process_id before adding the new one, the leaked old entry would (a)
  // keep the Scrape All spinner running forever via `isAnyScraping`'s
  // `.some()` over ALL entries, and (b) keep polling a dead process every 2s
  // forever. This
  // test drives the real polling effect (not getScraperForAccount) so it
  // can't be fooled by that masking.
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops polling the old process_id and only polls the new one after a restart", async () => {
    const oldProcessId = 1;
    const newProcessId = 2;

    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: oldProcessId,
    });
    // First poll tick (still under oldProcessId) reports waiting_for_2fa,
    // so the seeded scraper reaches the state resend is actually offered
    // from in the app. Every later call also resolves to waiting_for_2fa
    // so the loop keeps polling instead of retiring the entry.
    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { status: "waiting_for_2fa" },
    });
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "restarted", process_id: newProcessId },
    });

    const { result } = renderScraping();

    // Seed a real waiting_for_2fa entry under oldProcessId the way the app
    // actually gets there (start -> poll), instead of hand-constructing
    // runningScrapers.
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    const scraperBeforeResend = result.current.getScraperForAccount(acc)!;
    expect(scraperBeforeResend.process_id).toBe(oldProcessId);
    expect(scraperBeforeResend.status).toBe("waiting_for_2fa");

    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockClear();

    await act(async () => {
      await result.current.resendTfa(scraperBeforeResend);
    });

    // Sanity: the swap actually happened.
    expect(result.current.getScraperForAccount(acc)?.process_id).toBe(
      newProcessId,
    );

    // Advance past several poll ticks. The old process_id must NEVER be
    // polled again — only the new one. This is the assertion that fails
    // if the "restarted" branch stops deleting `next[oldProcessId]` before
    // adding the new entry: the stale old entry would keep being polled
    // forever alongside the new one.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000 * 5);
    });

    const calledIds = (
      scrapingApi.getStatus as ReturnType<typeof vi.fn>
    ).mock.calls.map(([id]) => id);

    expect(calledIds).toContain(newProcessId);
    expect(calledIds).not.toContain(oldProcessId);
  });
});

describe("useScraping — cache invalidation on scrape completion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("invalidates everything a new batch of transactions changes", async () => {
    // Completion is detected by POLLING, so the global MutationCache sweep
    // in queryClient.ts never runs for it. Before this list existed only
    // last-scrapes + bank-balances were invalidated, so freshly scraped
    // transactions stayed invisible on Transactions / Dashboard / Budget for
    // the full 5-minute staleTime.
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const localWrapper = ({ children }: { children: ReactNode }) =>
      createElement(
    QueryClientProvider,
    { client: qc },
    createElement(DialogProvider, null, children),
  );

    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: 77,
    });
    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { status: "success" },
    });

    const { result } = renderScraping(localWrapper);
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    invalidate.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    const invalidatedHeads = invalidate.mock.calls.map(
      ([arg]) => (arg?.queryKey as readonly unknown[])[0],
    );
    expect(invalidatedHeads).toEqual(
      expect.arrayContaining([
        "transactions",
        "analytics",
        "budget",
        "pending-refunds",
        "insurance-accounts",
        "bank-balances",
        "last-scrapes",
      ]),
    );
    // Narrow keys only — never a blanket invalidateQueries() sweep.
    expect(
      invalidate.mock.calls.every(([arg]) => arg?.queryKey !== undefined),
    ).toBe(true);
  });

  it("does not invalidate while a scrape is still in progress", async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const localWrapper = ({ children }: { children: ReactNode }) =>
      createElement(
    QueryClientProvider,
    { client: qc },
    createElement(DialogProvider, null, children),
  );

    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: 78,
    });
    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { status: "in_progress" },
    });

    const { result } = renderScraping(localWrapper);
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    invalidate.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000 * 3);
    });

    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe("useScraping — resend cooldown timer lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops ticking once the cooldown expires", async () => {
    // The 1 s tick interval's only dep is `resendCooldownEnd`, which does NOT
    // change when a deadline merely passes — so nothing used to clear it and
    // the hook re-rendered once a second for the rest of the page's life
    // after a single Resend.
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "resent", process_id: 1 },
    });

    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return useScraping();
      },
      { wrapper },
    );

    await act(async () => {
      await result.current.resendTfa(waitingScraper);
    });
    expect(result.current.resendCooldownRemaining(1)).toBeGreaterThan(0);

    // Mid-cooldown the countdown must still tick (that's what the interval
    // is for).
    const beforeTicks = renders;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(renders).toBeGreaterThan(beforeTicks);

    // Run out the cooldown, then let a lot more time pass: no further
    // renders may happen.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RESEND_COOLDOWN_SECONDS * 1000);
    });
    expect(result.current.resendCooldownRemaining(1)).toBe(0);

    const afterExpiry = renders;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(renders).toBe(afterExpiry);
  });
});

describe("useScraping — initial 2FA cooldown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Start a scrape and let one poll return `waiting_for_2fa`. */
  async function scrapeIntoWaitingFor2fa(processId: number) {
    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: processId,
    });
    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { status: "waiting_for_2fa" },
    });

    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    return result;
  }

  it("blocks Resend as soon as the code input appears", async () => {
    // Reaching waiting_for_2fa means an OTP was just sent. Resend used to be
    // live immediately, so "Scrape" then "Resend" fired a second OTP seconds
    // after the first — before the SMS had arrived.
    const result = await scrapeIntoWaitingFor2fa(42);

    expect(result.current.getScraperForAccount(acc)?.status).toBe(
      "waiting_for_2fa",
    );
    const remaining = result.current.resendCooldownRemaining(42);
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(INITIAL_2FA_COOLDOWN_SECONDS);
  });

  it("releases Resend once the initial window elapses", async () => {
    const result = await scrapeIntoWaitingFor2fa(43);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(INITIAL_2FA_COOLDOWN_SECONDS * 1000);
    });

    expect(result.current.resendCooldownRemaining(43)).toBe(0);
  });

  it("does not re-seed the window on every poll while waiting", async () => {
    // The polling branch fires on each tick, not just on the status
    // transition. Re-seeding there would pin the countdown at 30s forever and
    // Resend would never unlock.
    const result = await scrapeIntoWaitingFor2fa(44);
    const first = result.current.resendCooldownRemaining(44);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(result.current.resendCooldownRemaining(44)).toBeLessThan(first);
  });

  it("does not shorten the longer cooldown a real resend just set", async () => {
    (scrapingApi.start as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: 45,
    });
    (scrapingApi.getStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { status: "waiting_for_2fa" },
    });
    (scrapingApi.resend2fa as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { status: "resent", process_id: 45 },
    });

    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, 30);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // Wait out the initial window, then resend for the full 60s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(INITIAL_2FA_COOLDOWN_SECONDS * 1000);
    });
    const scraper = result.current.getScraperForAccount(acc)!;
    await act(async () => {
      await result.current.resendTfa(scraper);
    });

    // Further polls must leave the 60s deadline alone, not clamp it to 30s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current.resendCooldownRemaining(45)).toBeGreaterThan(
      INITIAL_2FA_COOLDOWN_SECONDS,
    );
  });
});

describe("useScraping.abortScraper", () => {
  beforeEach(() => vi.clearAllMocks());

  it("marks the scrape canceled, not failed, and carries no error", async () => {
    // A user abort is a choice, not a failure — it gets its own badge.
    const { result } = renderScraping();
    await act(async () => {
      await result.current.startScraper(acc, null);
    });
    const running = result.current.getScraperForAccount(acc)!;

    await act(async () => {
      await result.current.abortScraper(running);
    });

    const aborted = result.current.getScraperForAccount(acc);
    expect(scrapingApi.abort).toHaveBeenCalledWith(running.process_id);
    expect(aborted?.status).toBe("canceled");
    expect(aborted?.error_message).toBeUndefined();
    expect(result.current.isAnyScraping).toBe(false);
  });

  it("refreshes the scrape history the abort was recorded in", async () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderScraping(({ children }: { children: ReactNode }) =>
      createElement(
    QueryClientProvider,
    { client: qc },
    createElement(DialogProvider, null, children),
  ),
    );
    await act(async () => {
      await result.current.startScraper(acc, null);
    });

    await act(async () => {
      await result.current.abortScraper(result.current.getScraperForAccount(acc)!);
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["last-scrapes"] });
  });
});

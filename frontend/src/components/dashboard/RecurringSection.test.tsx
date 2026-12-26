import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { RecurringSection } from "./RecurringSection";
import { createMutationCache } from "../../queryInvalidation";
import {
  analyticsApi,
  testingApi,
  type RecurringDecisionInput,
  type RecurringItem,
  type RecurringSummary,
} from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";
import { makeRecurringItem as makeItem } from "../../mocks/fixtures";

/**
 * The card's job is to let a verdict be given, taken back, and seen landing
 * at once. A verdict invalidates every derived read on the dashboard, so the
 * round trip is long — these pin that the card answers the click from its own
 * arithmetic rather than waiting for it, and that a charge which has stopped
 * billing stays out of the way.
 */

/**
 * Build a summary the way ``RecurringService.get_recurring`` does: dismissed
 * candidates drop out of `items` unless asked for, totals count only live
 * charges, and `dismissed_count` counts *every* dismissal whether or not it
 * was listed — that last one is what the "show dismissed" toggle reads.
 */
function makeSummary(
  all: RecurringItem[],
  includeDismissed: boolean,
): RecurringSummary {
  const items = includeDismissed
    ? all
    : all.filter((i) => i.confirmation !== "dismissed");
  const live = items.filter((i) => i.status !== "ended");
  const sum = (confirmation: string) =>
    live
      .filter((i) => i.confirmation === confirmation)
      .reduce((total, i) => total + i.monthly_equivalent, 0);
  return {
    items,
    total_monthly: sum("confirmed"),
    pending_monthly: sum("pending"),
    pending_count: items.filter((i) => i.confirmation === "pending").length,
    confirmed_count: items.filter((i) => i.confirmation === "confirmed").length,
    dismissed_count: all.filter((i) => i.confirmation === "dismissed").length,
  };
}

/**
 * Render the card over a summary that *remembers* verdicts, so the refetch
 * every verdict triggers answers with what was just stored — a mock that
 * replayed the original list would undo the optimistic patch and hide the
 * very bug these tests are for.
 *
 * Pass `decide` to control the POST (reject it, or never resolve it).
 */
type SetDecisions = typeof analyticsApi.setRecurringDecisions;

async function renderCard(
  items: RecurringItem[],
  decide?: (decisions: RecurringDecisionInput[]) => Promise<unknown>,
  client: QueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  let stored = items;
  vi.spyOn(analyticsApi, "getRecurring").mockImplementation(
    async (includeDismissed = false) =>
      ({
        data: makeSummary(stored, includeDismissed),
      }) as Awaited<ReturnType<typeof analyticsApi.getRecurring>>,
  );
  const remember = async (decisions: RecurringDecisionInput[]) => {
    const verdicts = new Map(decisions.map((d) => [d.normalized, d.decision]));
    stored = stored.map((i) =>
      verdicts.has(i.normalized)
        ? { ...i, confirmation: verdicts.get(i.normalized)! }
        : i,
    );
    return { data: { updated: decisions } };
  };
  // `decide` is deliberately loose — the overrides return a never-resolving
  // or rejecting promise, neither of which is an AxiosResponse.
  vi.spyOn(analyticsApi, "setRecurringDecisions").mockImplementation(
    (decide ?? remember) as unknown as SetDecisions,
  );
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);

  return render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <RecurringSection />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("RecurringSection", () => {
  describe("a verdict shows without waiting for the round trip", () => {
    it("moves a confirmed candidate before the request resolves", async () => {
      // Never resolves: anything the card shows is its own arithmetic.
      const decide = vi.fn(() => new Promise(() => {}));
      await renderCard([makeItem()], decide);

      await screen.findByTestId("recurring-pending-item");
      fireEvent.click(
        screen.getByRole("button", { name: /Confirm .* as recurring/i }),
      );

      await waitFor(() => {
        expect(screen.queryByTestId("recurring-pending-item")).toBeNull();
      });
      expect(screen.getByTestId("recurring-confirmed-item")).toBeTruthy();
      // The label, amount and cadence ride along: they are stored beside the
      // verdict for audit, and deriving them server-side would cost a full
      // detection pass per verdict.
      expect(decide).toHaveBeenCalledWith([
        {
          normalized: "netflix com",
          decision: "confirmed",
          label: "NETFLIX.COM",
          amount: 45,
          cadence: "monthly",
        },
      ]);
    });

    it("moves the monthly total at the same moment", async () => {
      await renderCard([makeItem()], vi.fn(() => new Promise(() => {})));

      await screen.findByTestId("recurring-pending-item");
      fireEvent.click(
        screen.getByRole("button", { name: /Confirm .* as recurring/i }),
      );

      await waitFor(() => {
        expect(screen.getByTestId("recurring-total").textContent).toMatch(/45/);
      });
    });

    it("puts the candidate back when the request fails", async () => {
      const decide = vi.fn().mockRejectedValue(new Error("offline"));
      await renderCard([makeItem()], decide);

      await screen.findByTestId("recurring-pending-item");
      fireEvent.click(
        screen.getByRole("button", { name: /Confirm .* as recurring/i }),
      );

      await waitFor(() => expect(decide).toHaveBeenCalled());
      await waitFor(() => {
        expect(screen.getByTestId("recurring-pending-item")).toBeTruthy();
      });
    });
  });

  describe("charges that have ended", () => {
    it("keeps them out of the list until they are asked for", async () => {
      await renderCard([
        makeItem({ confirmation: "confirmed" }),
        makeItem({
          label: "GITHUB INC",
          normalized: "github inc",
          status: "ended",
          confirmation: "confirmed",
        }),
      ]);

      expect(await screen.findByText("NETFLIX.COM")).toBeTruthy();
      expect(screen.queryByText("GITHUB INC")).toBeNull();

      fireEvent.click(screen.getByTestId("recurring-toggle-ended"));
      expect(await screen.findByText("GITHUB INC")).toBeTruthy();
    });

    it("always lists an ended charge still awaiting a verdict", async () => {
      await renderCard([
        makeItem({ confirmation: "confirmed" }),
        makeItem({
          label: "GITHUB INC",
          normalized: "github inc",
          status: "ended",
          confirmation: "pending",
        }),
      ]);

      const row = await screen.findByTestId("recurring-pending-item");
      expect(row.textContent).toContain("GITHUB INC");
      expect(within(row).getByTestId("recurring-status-badge")).toBeTruthy();
      expect(screen.queryByTestId("recurring-toggle-ended")).toBeNull();
    });

    it("still offers the way back when every charge has ended", async () => {
      await renderCard([
        makeItem({ status: "ended", confirmation: "confirmed" }),
      ]);

      const toggle = await screen.findByTestId("recurring-toggle-ended");
      expect(toggle.textContent).toContain("1");
      fireEvent.click(toggle);
      expect(await screen.findByText("NETFLIX.COM")).toBeTruthy();
    });
  });

  describe("refetching after a verdict", () => {
    it("leaves the sweep to the shared mutation cache", async () => {
      // `queryClient.ts` invalidates everything 200 ms after the last
      // mutation settles. A second sweep from the card ran every analytics
      // and budget query twice per click, on the path that felt slow.
      await renderCard([makeItem()]);
      await screen.findByTestId("recurring-pending-item");
      const readsBefore = vi.mocked(analyticsApi.getRecurring).mock.calls.length;

      fireEvent.click(
        screen.getByRole("button", { name: /Confirm .* as recurring/i }),
      );
      await waitFor(() => {
        expect(analyticsApi.setRecurringDecisions).toHaveBeenCalled();
      });

      // The optimistic patch is what the user sees; no refetch is needed for
      // it, and this QueryClient has no shared mutation cache attached.
      expect(await screen.findByTestId("recurring-confirmed-item")).toBeTruthy();
      expect(vi.mocked(analyticsApi.getRecurring).mock.calls.length).toBe(
        readsBefore,
      );
    });
  });

  describe("the refresh after a verdict", () => {
    it("refetches the budget overview, never the rows or the month analyses", async () => {
      const client: QueryClient = new QueryClient({
        mutationCache: createMutationCache(() => client, 5),
        defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
      });
      const fetches: Record<string, number> = {};
      const watch = (key: unknown[]) => {
        const name = String(key[1]);
        return new QueryObserver(client, {
          queryKey: key,
          queryFn: async () => (fetches[name] = (fetches[name] ?? 0) + 1),
        }).subscribe(() => {});
      };
      const stops = [
        watch(["budget", "overview", 2026, 10, false, false]),
        watch(["budget", "analysis", 2026, 10, false, false]),
        watch(["transactions", "list", "all", false, false]),
      ];
      await renderCard([makeItem()], undefined, client);
      fireEvent.click(
        await screen.findByRole("button", { name: /Confirm .* as recurring/i }),
      );

      await waitFor(() => expect(fetches.overview).toBe(2));
      await new Promise((r) => setTimeout(r, 30));
      expect(fetches.analysis).toBe(1);
      expect(fetches.list).toBe(1);
      stops.forEach((stop) => stop());
    });
  });

  describe("a verdict racing the previous verdict's sweep", () => {
    it("keeps the second confirmation when the sweep's read predates it", async () => {
      // Every verdict schedules the app-wide sweep, which refetches the card.
      // The second write outlives the sweep the first one scheduled, so the
      // sweep's read is answered from the state before the second verdict is
      // stored: a payload in which that charge is still pending.
      const sweepMs = 20;
      const flush = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const client: QueryClient = new QueryClient({
        mutationCache: createMutationCache(() => client, sweepMs),
        defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } },
      });
      await renderCard(
        [
          makeItem(),
          makeItem({ label: "SPOTIFY", normalized: "spotify", monthly_equivalent: 20 }),
        ],
        undefined,
        client,
      );
      const setDecisions = vi.mocked(analyticsApi.setRecurringDecisions);
      const store = setDecisions.getMockImplementation()!;
      let committed = 0;
      setDecisions.mockImplementation(async (decisions) => {
        await flush(sweepMs * 6);
        const reply = await store(decisions);
        committed += 1;
        return reply;
      });
      const confirmButtons = () =>
        screen.getAllByRole("button", { name: /Confirm .* as recurring/i });

      await waitFor(() => expect(confirmButtons()).toHaveLength(2));
      fireEvent.click(confirmButtons()[0]);

      // Only once the first write has landed, which is what schedules the
      // sweep, is the second verdict given: the sweep then fires mid-write.
      await waitFor(() => expect(committed).toBe(1));
      fireEvent.click(confirmButtons()[0]);
      await waitFor(() =>
        expect(screen.getAllByTestId("recurring-confirmed-item")).toHaveLength(2),
      );

      // Let every sweep, refetch and write settle. Both verdicts must survive.
      await flush(sweepMs * 20);
      await waitFor(() => {
        expect(screen.queryAllByTestId("recurring-pending-item")).toHaveLength(0);
      });
      expect(screen.getAllByTestId("recurring-confirmed-item")).toHaveLength(2);
      expect(screen.getByTestId("recurring-total").textContent).toMatch(/65/);
    });
  });

  describe("getting a dismissal back", () => {
    it("lists what was dismissed, with the evidence, behind the toggle", async () => {
      await renderCard([
        makeItem({ confirmation: "confirmed" }),
        makeItem({
          label: "GOOGLE SPOTIFY MUSIC",
          normalized: "google spotify music",
          amount: 24,
          confirmation: "dismissed",
        }),
      ]);

      const toggle = await screen.findByRole("button", {
        name: /Show dismissed/i,
      });
      expect(toggle.textContent).toContain("1");
      fireEvent.click(toggle);

      const row = await screen.findByTestId("recurring-dismissed-item");
      expect(row.textContent).toContain("GOOGLE SPOTIFY MUSIC");
      // The amount and cadence are what say whether ruling it out was wrong.
      expect(row.textContent).toMatch(/24/);
      expect(row.textContent).toMatch(/Monthly/i);
    });

    it("restores one back to review", async () => {
      await renderCard([makeItem({ confirmation: "dismissed" })]);

      fireEvent.click(
        await screen.findByRole("button", { name: /Show dismissed/i }),
      );
      fireEvent.click(await screen.findByRole("button", { name: /Restore/i }));

      await waitFor(() => {
        expect(analyticsApi.setRecurringDecisions).toHaveBeenCalledWith([
          expect.objectContaining({
            normalized: "netflix com",
            decision: "pending",
          }),
        ]);
      });
      expect(await screen.findByTestId("recurring-pending-item")).toBeTruthy();
    });

    it("is reachable even when every candidate was dismissed", async () => {
      // The empty state carries no toggles, so treating an all-dismissed
      // card as empty would strand the dismissals with no way back.
      await renderCard([makeItem({ confirmation: "dismissed" })]);

      fireEvent.click(
        await screen.findByRole("button", { name: /Show dismissed/i }),
      );
      expect(await screen.findByTestId("recurring-dismissed-item")).toBeTruthy();
    });

    it("shows a dismissed charge that has also ended", async () => {
      // The count comes from the backend over every candidate, so hiding an
      // ended one here would have the toggle promise more than it reveals.
      await renderCard([
        makeItem({ confirmation: "confirmed" }),
        makeItem({
          label: "PAYPAL *SPOTIFY",
          normalized: "paypal spotify",
          status: "ended",
          confirmation: "dismissed",
        }),
      ]);

      fireEvent.click(
        await screen.findByRole("button", { name: /Show dismissed/i }),
      );

      expect(await screen.findByText("PAYPAL *SPOTIFY")).toBeTruthy();
    });
  });

  describe("taking a confirmed charge back", () => {
    it("sends it back to review from the row's menu", async () => {
      await renderCard([makeItem({ confirmation: "confirmed" })]);

      const row = await screen.findByTestId("recurring-confirmed-item");
      expect(within(row).getAllByRole("button")).toHaveLength(1);
      fireEvent.click(within(row).getByRole("button", { name: /More actions/i }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Send back to review/i }));

      expect(screen.queryByRole("menu")).toBeNull();
      await waitFor(() => {
        expect(analyticsApi.setRecurringDecisions).toHaveBeenCalledWith([
          expect.objectContaining({ normalized: "netflix com", decision: "pending" }),
        ]);
      });
    });

    it("removes it outright, without a trip through review", async () => {
      await renderCard([makeItem({ confirmation: "confirmed" })]);

      const row = await screen.findByTestId("recurring-confirmed-item");
      fireEvent.click(within(row).getByRole("button", { name: /More actions/i }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Remove from recurring/i }));

      await waitFor(() => {
        expect(analyticsApi.setRecurringDecisions).toHaveBeenCalledWith([
          expect.objectContaining({
            normalized: "netflix com",
            decision: "dismissed",
          }),
        ]);
      });
      await waitFor(() => {
        expect(screen.queryByTestId("recurring-confirmed-item")).toBeNull();
      });
      expect(screen.queryByTestId("recurring-pending-item")).toBeNull();
    });
  });

  describe("a confirmed row stays two lines", () => {
    it("shows a price change as a directional icon, not a worded badge", async () => {
      await renderCard([
        makeItem({
          confirmation: "confirmed",
          status: "price_changed",
          price_change: 12,
        }),
        makeItem({
          label: "SPOTIFY",
          normalized: "spotify",
          confirmation: "confirmed",
          status: "price_changed",
          price_change: -5,
        }),
      ]);

      // The words live in the accessible name and tooltip, so the meta line
      // never has to wrap to fit them.
      expect(
        await screen.findByRole("img", { name: /Price went up by .*12/ }),
      ).toBeTruthy();
      expect(screen.getByRole("img", { name: /Price went down by .*5/ })).toBeTruthy();
      expect(screen.queryByText("Price changed")).toBeNull();
    });

    it("wraps the next date whole rather than cutting it short", async () => {
      await renderCard([
        makeItem({
          confirmation: "confirmed",
          cadence: "semiannual",
          status: "new",
        }),
      ]);

      const meta = await screen.findByTestId("recurring-item-meta");
      expect(meta.className).toMatch(/flex-wrap/);
      const date = within(meta).getByText("01/10/2026");
      expect(date.className).not.toMatch(/truncate/);
      expect(date.parentElement?.className).toMatch(/whitespace-nowrap/);
      expect(meta.textContent).toContain("Biannual");
      expect(screen.getByRole("img", { name: "New" })).toBeTruthy();
    });
  });
});

describe("a recurring payback", () => {
  it("reads as money coming back and lowers the total", async () => {
    await renderCard([
      makeItem({ label: "RENT", normalized: "rent", confirmation: "confirmed", amount: 1000, monthly_equivalent: 1000 }),
      makeItem({
        label: "FLATMATE",
        normalized: "flatmate @back",
        confirmation: "confirmed",
        is_payback: true,
        amount: 400,
        monthly_equivalent: -400,
      }),
    ]);

    const row = (await screen.findByText("FLATMATE")).closest(
      '[data-testid="recurring-confirmed-item"]',
    ) as HTMLElement;
    expect(within(row).getByTestId("recurring-payback")).toBeInTheDocument();
    expect(row.textContent).toMatch(/\+.*400/);
    expect(screen.getByTestId("recurring-total").textContent).toContain("600");
  });
});

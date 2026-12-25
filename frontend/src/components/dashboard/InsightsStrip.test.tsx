import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { InsightsStrip } from "./InsightsStrip";
import { createMutationCache } from "../../queryInvalidation";
import { analyticsApi, testingApi, type Insight } from "../../services/api";
import { DemoModeProvider } from "../../context/DemoModeContext";

/**
 * The strip's job is to carry what no other dashboard card says. Insights that
 * restate a visible card (the "This Month" hero, the Subscriptions panel) are
 * dropped here rather than in the backend, which cannot see the browser-local
 * layout — so these tests pin that filter, and the per-card dismiss button.
 */

// The layout hook memoizes its localStorage read in module state, so seeding
// storage per test would not take effect after the first render. The strip only
// needs to know which cards are hidden, so that is what the mock provides.
let hiddenCards: string[] = [];
vi.mock("../../hooks/useDashboardLayout", () => ({
  useDashboardLayout: () => ({ layout: { order: [], hidden: hiddenCards } }),
}));

function makeInsight(overrides: Partial<Insight> = {}): Insight {
  return {
    code: "categorySpike",
    key: "categorySpike:Food:2026-09",
    severity: "warning",
    data: { category: "Food", percent: 60, amount: 1500 },
    ...overrides,
  };
}

async function renderStrip(insights: Insight[]) {
  vi.spyOn(analyticsApi, "getInsights").mockResolvedValue({
    data: insights,
  } as Awaited<ReturnType<typeof analyticsApi.getInsights>>);
  vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
    data: { demo_mode: false, forced: false },
  } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoModeProvider>
        <InsightsStrip />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  hiddenCards = [];
});

describe("InsightsStrip", () => {
  describe("cards another visible card already carries", () => {
    it("drops the pace card while the forecast hero is on the dashboard", async () => {
      hiddenCards = ["recurring"];
      await renderStrip([
        makeInsight(),
        makeInsight({
          code: "onTrack",
          key: "onTrack:2026-09",
          severity: "positive",
          data: { amount: 2000 },
        }),
      ]);

      await screen.findByText(/Food/);
      expect(screen.queryByText(/On track to save/i)).toBeNull();
    });

    it("keeps the pace card once the forecast hero is hidden", async () => {
      hiddenCards = ["forecast", "recurring"];
      await renderStrip([
        makeInsight({
          code: "onTrack",
          key: "onTrack:2026-09",
          severity: "positive",
          data: { amount: 2000 },
        }),
      ]);

      expect(await screen.findByText(/On track to save/i)).toBeTruthy();
    });

    it("drops the recurring cards while the subscriptions panel is visible", async () => {
      hiddenCards = [];
      await renderStrip([
        makeInsight(),
        makeInsight({
          code: "recurringToReview",
          key: "recurringToReview:2026-09",
          severity: "info",
          data: { count: 4, amount: 300 },
        }),
      ]);

      await screen.findByText(/Food/);
      expect(screen.getAllByTestId("insight-card")).toHaveLength(1);
    });
  });

  describe("dismissing one card", () => {
    it("leaves the other cards' buttons clickable while it is in flight", async () => {
      // One mutation serves every card, so gating each button on its
      // `isPending` disabled the whole strip for the length of the write —
      // seconds on a real database — and a click on another card in that
      // window was silently dropped.
      const dismiss = vi.spyOn(analyticsApi, "dismissInsight").mockReturnValue(
        new Promise(() => {}) as ReturnType<typeof analyticsApi.dismissInsight>,
      );
      hiddenCards = ["forecast", "recurring"];
      await renderStrip([
        makeInsight(),
        makeInsight({
          key: "categorySpike:Transport:2026-09",
          data: { category: "Transport", percent: 40, amount: 900 },
        }),
      ]);

      const buttons = await screen.findAllByTestId("insight-dismiss");
      expect(buttons).toHaveLength(2);
      fireEvent.click(buttons[0]);

      await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1));
      // The card being written is held; its sibling is not.
      expect(buttons[0]).toBeDisabled();
      expect(buttons[1]).not.toBeDisabled();

      fireEvent.click(buttons[1]);
      await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(2));
      expect(dismiss).toHaveBeenLastCalledWith("categorySpike:Transport:2026-09");
    });
  });

  describe("dismissing", () => {
    it("posts the card's key and offers a way back", async () => {
      hiddenCards = ["forecast", "recurring"];
      const dismiss = vi
        .spyOn(analyticsApi, "dismissInsight")
        .mockResolvedValue({
          data: { key: "categorySpike:Food:2026-09", dismissed: true },
        } as Awaited<ReturnType<typeof analyticsApi.dismissInsight>>);
      const restore = vi
        .spyOn(analyticsApi, "restoreInsight")
        .mockResolvedValue({
          data: { key: "categorySpike:Food:2026-09", dismissed: false },
        } as Awaited<ReturnType<typeof analyticsApi.restoreInsight>>);

      await renderStrip([makeInsight()]);
      fireEvent.click(await screen.findByTestId("insight-dismiss"));

      await waitFor(() => {
        expect(dismiss).toHaveBeenCalledWith("categorySpike:Food:2026-09");
      });

      const undo = await screen.findByRole("button", { name: /undo/i });
      fireEvent.click(undo);
      await waitFor(() => {
        expect(restore).toHaveBeenCalledWith("categorySpike:Food:2026-09");
      });
    });

    it("refreshes the strip alone after a dismissal", async () => {
      hiddenCards = ["forecast", "recurring"];
      vi.spyOn(analyticsApi, "dismissInsight").mockResolvedValue({
        data: { key: "categorySpike:Food:2026-09", dismissed: true },
      } as Awaited<ReturnType<typeof analyticsApi.dismissInsight>>);
      const getInsights = vi.spyOn(analyticsApi, "getInsights").mockResolvedValue({
        data: [makeInsight()],
      } as Awaited<ReturnType<typeof analyticsApi.getInsights>>);
      vi.spyOn(testingApi, "getDemoModeStatus").mockResolvedValue({
        data: { demo_mode: false, forced: false },
      } as Awaited<ReturnType<typeof testingApi.getDemoModeStatus>>);

      // Wired as the app wires it, with another dashboard read on screen.
      const client: QueryClient = new QueryClient({
        mutationCache: createMutationCache(() => client, 5),
        defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
      });
      let forecastFetches = 0;
      const forecast = new QueryObserver(client, {
        queryKey: ["analytics", "cash-flow-forecast", false],
        queryFn: async () => ++forecastFetches,
      });
      const stop = forecast.subscribe(() => {});
      render(
        <QueryClientProvider client={client}>
          <DemoModeProvider>
            <InsightsStrip />
          </DemoModeProvider>
        </QueryClientProvider>,
      );

      fireEvent.click(await screen.findByTestId("insight-dismiss"));
      await waitFor(() => expect(getInsights).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 30));
      expect(forecastFetches).toBe(1);
      stop();
    });

    it("puts the card back on undo without waiting for the refetch", async () => {
      // The insights recompute takes seconds on a real database. Undo used to
      // hide its own button and leave the strip empty until that refetch
      // answered, which read as a click that did nothing.
      hiddenCards = ["forecast", "recurring"];
      vi.spyOn(analyticsApi, "dismissInsight").mockResolvedValue({
        data: { key: "categorySpike:Food:2026-09", dismissed: true },
      } as Awaited<ReturnType<typeof analyticsApi.dismissInsight>>);
      vi.spyOn(analyticsApi, "restoreInsight").mockResolvedValue({
        data: { key: "categorySpike:Food:2026-09", dismissed: false },
      } as Awaited<ReturnType<typeof analyticsApi.restoreInsight>>);

      await renderStrip([makeInsight()]);
      vi.mocked(analyticsApi.getInsights).mockResolvedValue({
        data: [] as Insight[],
      } as Awaited<ReturnType<typeof analyticsApi.getInsights>>);
      fireEvent.click(await screen.findByTestId("insight-dismiss"));
      const undo = await screen.findByTestId("insight-undo");
      expect(screen.queryByTestId("insight-card")).toBeNull();

      // From here on the server never answers a read again.
      vi.spyOn(analyticsApi, "getInsights").mockReturnValue(
        new Promise(() => {}) as ReturnType<typeof analyticsApi.getInsights>,
      );
      fireEvent.click(undo);

      const card = await screen.findByTestId("insight-card");
      expect(card.getAttribute("data-insight-key")).toBe("categorySpike:Food:2026-09");
      expect(screen.queryByTestId("insight-undo")).toBeNull();
    });

    it("holds undo while a dismissal is being saved", async () => {
      // Undo knew only of the saved dismissals, so clicked early it brought
      // back the card dismissed before the last one.
      hiddenCards = ["forecast", "recurring"];
      const food = makeInsight();
      const transport = makeInsight({ key: "categorySpike:Transport:2026-09" });
      await renderStrip([food, transport]);
      const saved = { data: { key: food.key, dismissed: true } } as Awaited<
        ReturnType<typeof analyticsApi.dismissInsight>
      >;
      let save!: (value: typeof saved) => void;
      vi.spyOn(analyticsApi, "dismissInsight")
        .mockResolvedValueOnce(saved)
        .mockReturnValueOnce(new Promise((resolve) => (save = resolve)));
      vi.mocked(analyticsApi.getInsights).mockReturnValue(
        new Promise(() => {}) as ReturnType<typeof analyticsApi.getInsights>,
      );

      fireEvent.click((await screen.findAllByTestId("insight-dismiss"))[0]);
      const undo = await screen.findByTestId("insight-undo");
      await waitFor(() => expect(undo).toBeEnabled());
      fireEvent.click(await screen.findByTestId("insight-dismiss"));
      await waitFor(() => expect(undo).toBeDisabled());

      save(saved);
      await waitFor(() => expect(undo).toBeEnabled());
    });

    it("undoes each of several dismissals, most recent first", async () => {
      hiddenCards = ["forecast", "recurring"];
      const food = makeInsight();
      const transport = makeInsight({
        key: "categorySpike:Transport:2026-09",
        data: { category: "Transport", percent: 40, amount: 900 },
      });
      await renderStrip([food, transport]);

      // Every refetch reflects only what is still dismissed on the "server".
      const dismissed = new Set<string>();
      vi.spyOn(analyticsApi, "dismissInsight").mockImplementation(async (key: string) => {
        dismissed.add(key);
        return { data: { key, dismissed: true } } as Awaited<
          ReturnType<typeof analyticsApi.dismissInsight>
        >;
      });
      const restore = vi.spyOn(analyticsApi, "restoreInsight").mockImplementation(async (key: string) => {
        dismissed.delete(key);
        return { data: { key, dismissed: false } } as Awaited<
          ReturnType<typeof analyticsApi.restoreInsight>
        >;
      });
      vi.mocked(analyticsApi.getInsights).mockImplementation(
        async () =>
          ({
            data: [food, transport].filter((insight) => !dismissed.has(insight.key)),
          }) as Awaited<ReturnType<typeof analyticsApi.getInsights>>,
      );

      fireEvent.click((await screen.findAllByTestId("insight-dismiss"))[0]);
      await waitFor(() => expect(screen.getAllByTestId("insight-card")).toHaveLength(1));
      fireEvent.click(await screen.findByTestId("insight-dismiss"));
      await waitFor(() => expect(screen.queryByTestId("insight-card")).toBeNull());
      await waitFor(() => expect(screen.getByTestId("insight-undo")).toBeEnabled());

      fireEvent.click(await screen.findByTestId("insight-undo"));
      await waitFor(() => {
        expect(restore).toHaveBeenLastCalledWith("categorySpike:Transport:2026-09");
      });
      // The first dismissal is still undoable.
      fireEvent.click(await screen.findByTestId("insight-undo"));
      await waitFor(() => {
        expect(restore).toHaveBeenLastCalledWith("categorySpike:Food:2026-09");
      });
      await waitFor(() => {
        expect(
          screen.getAllByTestId("insight-card").map((card) => card.getAttribute("data-insight-key")),
        ).toEqual(["categorySpike:Food:2026-09", "categorySpike:Transport:2026-09"]);
      });
      expect(screen.queryByTestId("insight-undo")).toBeNull();
    });
  });
});

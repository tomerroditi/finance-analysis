import { describe, it, expect, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "../test-utils";
import { server } from "../mocks/server";
import { mockImportedAccounts } from "../mocks/handlers";
import { useScrapingStore } from "../stores/scrapingStore";
import { CommandPalette } from "../components/layout/CommandPalette";
import { DataSources } from "./DataSources";

/** Records every DELETE /api/credentials/... URL the page issues. */
function captureCredentialDeletes(transactionsDeleted = 0) {
  const requested: URL[] = [];
  server.use(
    http.delete("/api/credentials/:service/:provider/:account", ({ request }) => {
      requested.push(new URL(request.url));
      return HttpResponse.json({
        status: "success",
        transactions_deleted: transactionsDeleted,
      });
    }),
  );
  return requested;
}

const actionMenus = () => screen.getAllByRole("button", { name: "More actions" });

/** Picks an entry of the nth account card's "More actions" menu. */
async function chooseAccountAction(
  user: ReturnType<typeof userEvent.setup>,
  card: number,
  name: string,
) {
  await user.click(actionMenus()[card]);
  await user.click(screen.getByRole("menuitem", { name }));
}

/** Opens the disconnect modal for the first connected account. */
async function openDisconnectModal(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: /Main Account/i })).toBeInTheDocument();
  });
  await chooseAccountAction(user, 0, "Disconnect account");
  return screen.getByRole("dialog");
}

/** Records the account name of every POST /api/scraping/start the page fires. */
function captureScrapeStarts() {
  const started: string[] = [];
  server.use(
    http.post("/api/scraping/start", async ({ request }) => {
      const body = (await request.json()) as { account: string };
      started.push(body.account);
      return HttpResponse.json(started.length);
    }),
  );
  return started;
}

/** Waits for the account list to render, then returns its scrape button. */
async function renderWithAccounts() {
  renderWithProviders(<DataSources />);
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: /Main Account/i })).toBeInTheDocument();
  });
  return screen.getByTestId("scrape-launch");
}

describe("DataSources", () => {
  describe("connected accounts", () => {
    it("displays saved credentials from the API", async () => {
      renderWithProviders(<DataSources />);
      await waitFor(() => {
        expect(screen.getByRole("heading", { name: /Main Account/i })).toBeInTheDocument();
      });
    });

    it("shows provider names for connected accounts", async () => {
      renderWithProviders(<DataSources />);
      await waitFor(() => {
        expect(screen.getByText(/^Hapoalim$/i)).toBeInTheDocument();
      });
    });
  });

  describe("imported accounts", () => {
    it("lists one beside the connected accounts, without a sync", async () => {
      server.use(
        http.get("/api/imported-accounts/", () => HttpResponse.json(mockImportedAccounts)),
      );
      renderWithProviders(<DataSources />);
      const card = await screen.findByTestId("imported-account-card");
      expect(card).toHaveTextContent("Imported Checking");
      expect(card).toHaveTextContent("No file imported yet");
      expect(within(card).getByRole("button", { name: "Upload a file" })).toBeEnabled();
      expect(within(card).getByRole("button", { name: "Set balance" })).toBeEnabled();
      expect(within(card).queryByRole("button", { name: /sync/i })).not.toBeInTheDocument();
    });

    it("is not an empty page when it is the only account", async () => {
      server.use(
        http.get("/api/credentials/accounts", () => HttpResponse.json([])),
        http.get("/api/imported-accounts/", () => HttpResponse.json(mockImportedAccounts)),
      );
      renderWithProviders(<DataSources />);
      expect(await screen.findByTestId("imported-account-card")).toBeInTheDocument();
      expect(screen.queryByText("No accounts connected")).not.toBeInTheDocument();
    });
  });

  describe("bank balances", () => {
    it("displays the bank account's balance", async () => {
      renderWithProviders(<DataSources />);
      expect(await screen.findByTestId("bank-balance")).toHaveTextContent("50,000");
    });
  });

  describe("disconnect account data choice", () => {
    it("preselects keeping data and never preselects the destructive option", async () => {
      const user = userEvent.setup();
      renderWithProviders(<DataSources />);
      await openDisconnectModal(user);

      expect(screen.getByRole("radio", { name: /keep my data/i })).toBeChecked();
      expect(
        screen.getByRole("radio", { name: /delete everything/i }),
      ).not.toBeChecked();
    });

    it("sends delete_data=false when the default choice is confirmed", async () => {
      const user = userEvent.setup();
      const requested = captureCredentialDeletes();
      renderWithProviders(<DataSources />);
      await openDisconnectModal(user);

      await user.click(
        screen.getByRole("button", { name: /disconnect, keep data/i }),
      );

      await waitFor(() => expect(requested).toHaveLength(1));
      expect(requested[0].pathname).toBe(
        "/api/credentials/banks/hapoalim/Main%20Account",
      );
      expect(requested[0].searchParams.get("delete_data")).toBe("false");
    });

    it("sends delete_data=true when the destructive choice is selected", async () => {
      const user = userEvent.setup();
      const requested = captureCredentialDeletes(7);
      renderWithProviders(<DataSources />);
      await openDisconnectModal(user);

      await user.click(screen.getByRole("radio", { name: /delete everything/i }));
      await user.click(
        screen.getByRole("button", { name: /disconnect and delete data/i }),
      );

      await waitFor(() => expect(requested).toHaveLength(1));
      expect(requested[0].searchParams.get("delete_data")).toBe("true");
    });

    it("reports how many transactions were deleted", async () => {
      const user = userEvent.setup();
      captureCredentialDeletes(7);
      renderWithProviders(<DataSources />);
      await openDisconnectModal(user);

      await user.click(screen.getByRole("radio", { name: /delete everything/i }));
      await user.click(
        screen.getByRole("button", { name: /disconnect and delete data/i }),
      );

      await waitFor(() => {
        expect(screen.getByText(/7 transactions were deleted/i)).toBeInTheDocument();
      });
    });

    it("issues no request when the modal is cancelled", async () => {
      const user = userEvent.setup();
      const requested = captureCredentialDeletes();
      renderWithProviders(<DataSources />);
      await openDisconnectModal(user);

      await user.click(screen.getByRole("button", { name: /^cancel$/i }));

      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(requested).toHaveLength(0);
    });
  });
  // The toolbar's scrape button covers two jobs: with nothing ticked it is
  // still "Scrape All", and a tick narrows it to exactly what was picked.
  describe("selecting sources to scrape", () => {
    it("scrapes every unsynced account when nothing is selected", async () => {
      const user = userEvent.setup();
      const started = captureScrapeStarts();
      const scrapeButton = await renderWithAccounts();

      expect(scrapeButton).toHaveTextContent(/sync all/i);
      await user.click(scrapeButton);

      await waitFor(() => expect(started).toHaveLength(2));
      expect(started.sort()).toEqual(["Main Account", "Max Card"]);
    });

    it("scrapes only the ticked sources and says how many are picked", async () => {
      const user = userEvent.setup();
      const started = captureScrapeStarts();
      const scrapeButton = await renderWithAccounts();

      await user.click(
        screen.getByRole("checkbox", { name: /select Main Account for syncing/i }),
      );
      expect(screen.getByTestId("selection-bar")).toHaveTextContent(
        /1 source selected/i,
      );
      expect(scrapeButton).toHaveTextContent("Sync (1)");

      await user.click(scrapeButton);

      // "Max Card" is unticked, so it must not be launched — the whole point
      // of the selection.
      await waitFor(() => expect(started).toEqual(["Main Account"]));
    });

    it("restores the scrape-everything default when the selection is cleared", async () => {
      const user = userEvent.setup();
      const started = captureScrapeStarts();
      const scrapeButton = await renderWithAccounts();

      await user.click(
        screen.getByRole("checkbox", { name: /select Max Card for syncing/i }),
      );
      await user.click(screen.getByRole("button", { name: /^clear$/i }));

      expect(screen.queryByTestId("selection-bar")).not.toBeInTheDocument();
      expect(scrapeButton).toHaveTextContent(/sync all/i);

      await user.click(scrapeButton);
      await waitFor(() => expect(started).toHaveLength(2));
    });

    it("ticks every source from the selection bar's select-all", async () => {
      const user = userEvent.setup();
      await renderWithAccounts();

      await user.click(
        screen.getByRole("checkbox", { name: /select Max Card for syncing/i }),
      );
      await user.click(screen.getByRole("button", { name: /select all/i }));

      expect(screen.getByTestId("selection-bar")).toHaveTextContent(
        /2 sources selected/i,
      );
      for (const box of screen.getAllByTestId("select-source")) {
        expect(box).toBeChecked();
      }
    });
  });

  describe("an app left open for days", () => {
    /** Leave a finished scrape of "Main Account" in the store. */
    function finishedScrape(finishedAt: number) {
      act(() => {
        useScrapingStore.setState({
          runningScrapers: {
            5: {
              process_id: 5,
              account: { service: "banks", provider: "hapoalim", account_name: "Main Account" },
              status: "success",
              last_updated: finishedAt,
            },
          },
        });
      });
    }

    it("syncs an account again on the day after its last sync", async () => {
      // The store keeps the finished scrape for as long as the app is open;
      // "Sync All" went on skipping the account and its card said "Synced".
      const user = userEvent.setup();
      const started = captureScrapeStarts();
      const scrapeButton = await renderWithAccounts();
      finishedScrape(Date.now() - 26 * 60 * 60 * 1000);

      expect(screen.queryByText("Synced")).not.toBeInTheDocument();
      await user.click(scrapeButton);

      await waitFor(() => expect(started.sort()).toEqual(["Main Account", "Max Card"]));
    });

    it("still skips one that synced a moment ago", async () => {
      const user = userEvent.setup();
      const started = captureScrapeStarts();
      const scrapeButton = await renderWithAccounts();
      finishedScrape(Date.now());

      expect(screen.getByText("Synced")).toBeInTheDocument();
      await user.click(scrapeButton);

      await waitFor(() => expect(started).toEqual(["Max Card"]));
    });
  });

  describe("opening an account's details", () => {
    it("says so when the details cannot be loaded, and leaves the page usable", async () => {
      server.use(
        http.get(
          "/api/credentials/:service/:provider/:account",
          () => new HttpResponse(null, { status: 500 }),
        ),
      );
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      await renderWithAccounts();

      await chooseAccountAction(user, 0, "View details");

      expect(await screen.findByText(/couldn't load this account's details/i)).toBeInTheDocument();
      expect(actionMenus()[0]).toBeEnabled();
      expect(document.body).not.toHaveClass("modal-open");

      // A new account must not start out as the one that failed to open.
      await user.click(screen.getAllByRole("button", { name: /connect account/i })[0]);
      expect(screen.getByRole("heading", { name: "Connect new account" })).toBeInTheDocument();
      expect(screen.getByText("Choose service type")).toBeInTheDocument();
      consoleError.mockRestore();
    });

    it("shows the account asked for last, whichever answers first", async () => {
      let releaseFirst: () => void = () => {};
      const firstHeld = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      server.use(
        http.get("/api/credentials/:service/:provider/:account", async ({ params }) => {
          if (params.account === "Main Account") await firstHeld;
          return HttpResponse.json({ username: `user of ${String(params.account)}` });
        }),
      );
      const user = userEvent.setup();
      await renderWithAccounts();

      await chooseAccountAction(user, 0, "View details");
      expect(actionMenus()[0]).toHaveAttribute("aria-busy", "true");
      await chooseAccountAction(user, 1, "View details");
      expect(await screen.findByDisplayValue("user of Max Card")).toBeInTheDocument();

      releaseFirst();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.getByDisplayValue("user of Max Card")).toBeInTheDocument();
      expect(screen.getByDisplayValue("Max Card")).toBeInTheDocument();
    });
  });

  describe("adding an account", () => {
    async function openProviderStep(user: ReturnType<typeof userEvent.setup>) {
      renderWithProviders(<DataSources />);
      await screen.findByRole("heading", { name: /Main Account/i });
      await user.click(screen.getAllByRole("button", { name: /connect account/i })[0]);
      await user.click(screen.getByRole("button", { name: /^Bank account/ }));
      await screen.findByText("Select provider");
    }

    it("starts a clean form when another provider is picked", async () => {
      server.use(
        http.get("/api/credentials/fields/:provider", () =>
          HttpResponse.json({ fields: ["username", "password"] }),
        ),
      );
      const user = userEvent.setup();
      await openProviderStep(user);
      await user.click(await screen.findByRole("button", { name: /Leumi/ }));
      const boxes = await screen.findAllByRole("textbox");
      await user.type(boxes[boxes.length - 1], "leumi-user");
      expect(screen.getByDisplayValue("leumi-user")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Back" }));
      await user.click(await screen.findByRole("button", { name: /Discount/ }));

      await screen.findByText(/enter details for/i);
      expect(screen.queryByDisplayValue("leumi-user")).not.toBeInTheDocument();
    });

    it("says so when a provider's login form cannot be loaded", async () => {
      server.use(
        http.get(
          "/api/credentials/fields/:provider",
          () => new HttpResponse(null, { status: 500 }),
        ),
      );
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const user = userEvent.setup();
      await openProviderStep(user);

      await user.click(await screen.findByRole("button", { name: /Leumi/ }));

      expect(await screen.findByText(/couldn't load this provider's login form/i)).toBeInTheDocument();
      expect(screen.getByText("Select provider")).toBeInTheDocument();
      consoleError.mockRestore();
    });

    it("stays open when Escape closes the command palette over it", async () => {
      server.use(
        http.get("/api/credentials/fields/:provider", () =>
          HttpResponse.json({ fields: ["username", "password"] }),
        ),
      );
      const user = userEvent.setup();
      renderWithProviders(<CommandPalette />);
      await openProviderStep(user);
      const providers = await screen.findAllByRole("button", { name: /Hapoalim/ });
      await user.click(providers[providers.length - 1]);
      const username = await screen.findByLabelText(/username/i);
      await user.type(username, "dana");

      await user.keyboard("{Control>}k{/Control}");
      const palette = screen.getByRole("dialog", { name: "Search and commands" });
      // jsdom loads no stylesheet, and the layer is what says which is on top.
      palette.closest<HTMLElement>(".modal-overlay")!.style.zIndex = "70";
      await user.keyboard("{Escape}");
      expect(palette).not.toBeInTheDocument();
      expect(username).toBeInTheDocument();
      expect(username).toHaveValue("dana");

      await user.keyboard("{Escape}");
      expect(username).not.toBeInTheDocument();
    });

    it("lists providers only once the wizard opens, and reads fields without a write", async () => {
      const requested: string[] = [];
      server.use(
        http.get("/api/credentials/providers", () => {
          requested.push("providers");
          return HttpResponse.json({ banks: ["hapoalim"], credit_cards: [], insurances: [] });
        }),
        http.get("/api/credentials/fields/:provider", () =>
          HttpResponse.json({ fields: ["username", "password"] }),
        ),
      );
      const user = userEvent.setup();
      const { queryClient } = renderWithProviders(<DataSources />);
      await screen.findByRole("heading", { name: /Main Account/i });
      expect(requested).toEqual([]);
      const writes: unknown[] = [];
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === "added") writes.push(event.mutation);
      });

      await user.click(screen.getAllByRole("button", { name: /connect account/i })[0]);
      await user.click(screen.getByRole("button", { name: /^Bank account/ }));
      await screen.findByText("Select provider");
      const providerButtons = await screen.findAllByRole("button", { name: /Hapoalim/ });
      await user.click(providerButtons[providerButtons.length - 1]);

      expect((await screen.findAllByText(/username/i)).length).toBeGreaterThan(0);
      expect(requested).toEqual(["providers"]);
      expect(writes).toEqual([]);
    });
  });
});

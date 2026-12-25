import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { renderWithProviders } from "../test-utils";
import { server } from "../mocks/server";
import { useScraping } from "../hooks/useScraping";
import { useCredentialPromptStore } from "../stores/credentialPromptStore";
import { useScrapingStore } from "../stores/scrapingStore";
import { CredentialPrompt } from "./CredentialPrompt";

const PASSWORD = { name: "password", required: true };
const saved = { service: "banks", provider: "hapoalim", account_name: "Saved" };
const asksPassword = { service: "banks", provider: "leumi", account_name: "Asks" };
const asksAll = { service: "credit_cards", provider: "max", account_name: "Card" };

/** Syncs all three accounts the way every sync button does. */
function Harness() {
  const { scrapeAll } = useScraping();
  return (
    <>
      <button onClick={() => scrapeAll([saved, asksPassword, asksAll], 30)}>sync all</button>
      <CredentialPrompt />
    </>
  );
}

describe("CredentialPrompt", () => {
  let started: Record<string, unknown>[];
  let refusal: string | null;

  beforeEach(() => {
    started = [];
    refusal = null;
    server.use(
      http.get("/api/credentials/accounts", () =>
        HttpResponse.json([
          { ...saved, ask_at_sync: [] },
          { ...asksPassword, ask_at_sync: [PASSWORD] },
          {
            ...asksAll,
            ask_at_sync: [
              { name: "username", required: true },
              PASSWORD,
              { name: "id", required: false },
            ],
          },
        ]),
      ),
      http.post("/api/scraping/start", async ({ request }) => {
        if (refusal) return HttpResponse.json({ detail: refusal }, { status: 400 });
        started.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(started.length);
      }),
    );
  });

  afterEach(() => {
    useCredentialPromptStore.getState().clear();
    useScrapingStore.getState().reset();
  });

  it("starts saved accounts at once and asks for the others one by one", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    await user.click(screen.getByRole("button", { name: "sync all" }));

    const password = await screen.findByLabelText("Password");
    await waitFor(() => expect(started.map((s) => s.account)).toEqual(["Saved"]));
    expect(started[0]).not.toHaveProperty("credentials");
    expect(screen.getByText("1 more account to go")).toBeInTheDocument();
    const sync = screen.getByRole("button", { name: "Sync now" });
    expect(sync).toBeDisabled();

    await user.type(password, "s3cret{Enter}");
    await screen.findByLabelText("Username");
    expect(started[1]).toMatchObject({
      account: "Asks",
      scraping_period_days: 30,
      credentials: { password: "s3cret" },
    });

    // The next account starts from empty boxes, and its optional one may stay so.
    expect(screen.getByLabelText("Password")).toHaveValue("");
    await user.type(screen.getByLabelText("Username"), "me");
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(started[2]).toMatchObject({
      account: "Card",
      credentials: { username: "me", password: "pw" },
    });
  });

  it("stays open with the reason when the sync is refused, and can be skipped", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    await user.click(screen.getByRole("button", { name: "sync all" }));
    const password = await screen.findByLabelText("Password");
    await waitFor(() => expect(started).toHaveLength(1));

    refusal = "Not now";
    await user.type(password, "s3cret{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not now");
    expect(password).toHaveValue("s3cret");

    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByLabelText("Username")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(started).toHaveLength(1);
  });
});

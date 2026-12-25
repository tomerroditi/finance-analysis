import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { server } from "../mocks/server";
import api, { testingApi } from "../services/api";
import { DEMO_MODE_STORAGE_KEY } from "../services/demoMode";
import { DemoModeProvider, useDemoMode } from "./DemoModeContext";

function Probe() {
  const { isDemoMode } = useDemoMode();
  return <span data-testid="flag">{String(isDemoMode)}</span>;
}

function renderProbe() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoModeProvider>
        <Probe />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
}

describe("DemoModeProvider", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders children immediately without waiting for the status request", () => {
    renderProbe();
    expect(screen.getByTestId("flag")).toBeInTheDocument();
  });

  it("reads the stored flag synchronously on mount", () => {
    localStorage.setItem(DEMO_MODE_STORAGE_KEY, "1");
    renderProbe();
    expect(screen.getByTestId("flag")).toHaveTextContent("true");
  });

  it("defaults to real mode when nothing is stored", () => {
    renderProbe();
    expect(screen.getByTestId("flag")).toHaveTextContent("false");
  });

  it("adopts the server value when the deployment forces demo mode", async () => {
    server.use(
      http.get("/api/testing/demo_mode_status", () =>
        HttpResponse.json({ demo_mode: true, forced: true }),
      ),
    );
    renderProbe();
    await waitFor(() =>
      expect(screen.getByTestId("flag")).toHaveTextContent("true"),
    );
  });

  it("ignores the server value when the deployment does not force it", async () => {
    // Seed the OPPOSITE of the server's answer: client starts in demo mode,
    // server disagrees (demo_mode: false) but does not force it. An
    // incorrect "always adopt the server value" implementation would flip
    // the flag to "false" and fail this assertion.
    localStorage.setItem(DEMO_MODE_STORAGE_KEY, "1");
    server.use(
      http.get("/api/testing/demo_mode_status", () =>
        HttpResponse.json({ demo_mode: false, forced: false }),
      ),
    );
    const statusSpy = vi.spyOn(testingApi, "getDemoModeStatus");

    renderProbe();

    // Prove the ignore branch was actually exercised — not merely that the
    // initial value never changed — by waiting for the status request to
    // have fired before asserting the flag stayed put.
    await waitFor(() => expect(statusSpy).toHaveBeenCalled());
    expect(screen.getByTestId("flag")).toHaveTextContent("true");
  });
});

/** The database a request was answered from, as the backend would decide it. */
function answerFromDeclaredMode() {
  const answer = ({ request }: { request: Request }) =>
    HttpResponse.json({
      from: request.headers.get("x-fad-demo") === "1" ? "demo" : "real",
    });
  server.use(
    http.get("/api/_test/rows", answer),
    // Slow enough to still be in flight when the mode changes under it.
    http.get("/api/_test/status", async (info) => {
      await delay(200);
      return answer(info);
    }),
  );
}

/** One read keyed by mode (nearly all of them) and one whose key carries none. */
function Reads() {
  const { isDemoMode, toggleDemoMode } = useDemoMode();
  const [draft, setDraft] = useState("");
  const rows = useQuery({
    queryKey: ["rows", isDemoMode],
    queryFn: () => api.get("/_test/rows").then((res) => res.data.from as string),
  });
  const status = useQuery({
    queryKey: ["status"],
    queryFn: () => api.get("/_test/status").then((res) => res.data.from as string),
  });
  return (
    <>
      <span data-testid="flag">{String(isDemoMode)}</span>
      <span data-testid="rows">{rows.data}</span>
      <span data-testid="status">{status.data}</span>
      <input aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button onClick={() => void toggleDemoMode(!isDemoMode)}>toggle</button>
    </>
  );
}

function renderReads() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <DemoModeProvider>
        <Reads />
      </DemoModeProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

/** What this tab sees when another one toggles Demo Mode. */
function toggleInAnotherTab(enabled: boolean) {
  localStorage.setItem(DEMO_MODE_STORAGE_KEY, enabled ? "1" : "0");
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: DEMO_MODE_STORAGE_KEY,
        newValue: enabled ? "1" : "0",
      }),
    );
  });
}

describe("changing mode", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    answerFromDeclaredMode();
  });

  it("follows a toggle made in another tab", async () => {
    // The flag is shared and read on every request, so a tab that went on
    // showing real data was already reading and writing the demo database.
    const queryClient = renderReads();
    await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("real"));

    toggleInAnotherTab(true);

    expect(screen.getByTestId("flag")).toHaveTextContent("true");
    await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("demo"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("demo"));
    expect(queryClient.getQueryData(["rows", false])).toBeUndefined();
  });

  it("drops what was open in this tab when another one changes the mode", async () => {
    // A dialog left open would save against the same id in the other database.
    renderReads();
    fireEvent.change(screen.getByLabelText("draft"), { target: { value: "half typed" } });

    toggleInAnotherTab(true);

    expect(screen.getByLabelText("draft")).toHaveValue("");
  });

  it("never files the new mode's answer under the old mode's key", async () => {
    const queryClient = renderReads();
    await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("real"));

    fireEvent.click(screen.getByText("toggle"));

    await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("demo"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("demo"));
    expect(queryClient.getQueryData(["rows", false])).toBeUndefined();
    expect(queryClient.getQueryData(["rows", true])).toBe("demo");
  });

  it("discards a read that was still in flight under the old mode", async () => {
    // `status` has no mode in its key, so its late real-mode answer would
    // otherwise be shown as the demo's.
    const queryClient = renderReads();
    await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("real"));
    expect(queryClient.getQueryState(["status"])?.fetchStatus).toBe("fetching");
    const seen: unknown[] = [];
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success") {
        seen.push(event.query.state.data);
      }
    });

    toggleInAnotherTab(true);

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("demo"));
    expect(seen).not.toContain("real");
  });

  it("keeps the local draft and ignores other tabs' unrelated keys", () => {
    renderReads();
    fireEvent.change(screen.getByLabelText("draft"), { target: { value: "half typed" } });

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "fa.theme", newValue: "light" }));
    });

    expect(screen.getByTestId("flag")).toHaveTextContent("false");
    expect(screen.getByLabelText("draft")).toHaveValue("half typed");
  });

  it("does not let another tab override a mode the deployment pins", async () => {
    server.use(
      http.get("/api/testing/demo_mode_status", () =>
        HttpResponse.json({ demo_mode: true, forced: true }),
      ),
    );
    renderReads();
    await waitFor(() => expect(screen.getByTestId("flag")).toHaveTextContent("true"));

    toggleInAnotherTab(false);

    expect(screen.getByTestId("flag")).toHaveTextContent("true");
  });
});

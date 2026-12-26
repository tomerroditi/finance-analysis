import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

// Initialize i18n for all tests
import "./src/i18n";
import { server } from "./src/mocks/server";
import { useAppStore } from "./src/stores/appStore";
import { useScrapingStore } from "./src/stores/scrapingStore";
import { clearEntryState } from "./src/utils/entryState";

// Mock window.ResizeObserver for components that use it
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// Most files share a worker (see vitest.config.ts), and this runs before each
// one: start it on empty storage and a fresh app store, as a new tab would.
localStorage.clear();
sessionStorage.clear();
useAppStore.setState(useAppStore.getInitialState(), true);

// MSW lifecycle. Tests assume API calls go through the mock server, not the
// network. Unhandled requests log a warning rather than failing the test —
// pages fire many auxiliary calls (analytics, demo-mode toggle, etc.) and
// not every test cares about handling all of them.
beforeAll(() => server.listen({ onUnhandledRequest: "warn" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  // The scraping store deliberately outlives component mounts — which means
  // it also outlives a test. Without this, one test's started scraper leaves
  // the next test's page believing that account is mid-scrape.
  useScrapingStore.getState().reset();
  // Every MemoryRouter opens on the same keyless entry, so one test's filters
  // would otherwise be restored into the next.
  clearEntryState();
});
afterAll(() => server.close());

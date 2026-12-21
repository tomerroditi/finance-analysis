import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, vi } from "vitest";

// Initialize i18n for all tests
import "./src/i18n";
import { server } from "./src/mocks/server";
import { useScrapingStore } from "./src/stores/scrapingStore";
import { clearEntryState } from "./src/utils/entryState";

// Mock react-plotly.js globally — Plotly requires browser canvas APIs not available in happy-dom
vi.mock("react-plotly.js", () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    const testId =
      typeof props["data-testid"] === "string"
        ? props["data-testid"]
        : "plotly-chart";
    return `<div data-testid="${testId}" />`;
  },
}));

// Mock window.ResizeObserver for components that use it
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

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

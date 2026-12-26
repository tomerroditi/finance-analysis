import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E test configuration.
 *
 * Tests run against Demo Mode, which provides pre-built sample data in an
 * isolated database. The backend and frontend dev servers must be started
 * before running tests:
 *
 *   python .claude/scripts/with_server.py -- npx playwright test
 *
 * Or start them manually:
 *   Backend: poetry run uvicorn backend.main:app --reload (port 8000)
 *   Frontend: npm run dev (port 5173)
 *
 * ## Projects & parallelism
 *
 * Demo Mode is per browser, but the demo DATABASE FILE is shared by every
 * client of a backend, so the suite is split by who writes to it:
 *
 *   demo-setup ─▶ read-only + mutating ─▶ demo-teardown
 *
 * - `demo-setup` builds the demo database file once.
 * - `read-only` holds specs that perform ZERO backend writes, so they may fan
 *   out across workers.
 * - `mutating` holds everything else and must stay serial. Each of its specs
 *   calls `resetDemoData()` in its own `beforeAll`; nothing else rebuilds the
 *   database between files.
 * - `demo-teardown` rebuilds it for the next run.
 *
 * `npm run test:e2e` runs everything serially. `npm run test:e2e:parallel`
 * fans `read-only` out first, which only helps on a machine with spare cores;
 * `npm run test:e2e:isolated` gives each shard its own servers and database,
 * and is the fast option. See `.claude/rules/testing.md`.
 */

/**
 * Specs that perform ZERO backend writes — pure navigate + assert (at most
 * opening a popover, toggling a view, or switching a chart tab). Safe to run
 * concurrently against the single shared Demo Mode snapshot.
 *
 * ⚠️  AIRTIGHT RULE: a spec may ONLY live here if it never mutates backend
 * state — no POST/PUT/DELETE, no form submit, no create/edit/delete/move of
 * data. One writing spec in this list corrupts every sibling running in
 * parallel. When in doubt, leave it OUT: unlisted specs run serially in the
 * `mutating` project, which is always safe. If you add a write to a spec
 * listed here, MOVE IT OUT of this list in the same change.
 */
const READ_ONLY_SPECS = [
  "**/demo-sandbox-notice.spec.ts",
  "**/categories.spec.ts",
  "**/dashboard-block-sizes.spec.ts",
  "**/dashboard-insights-strip.spec.ts",
  "**/dashboard-lazy-cards.spec.ts",
  "**/dashboard-mobile-kpis.spec.ts",
  "**/command-palette.spec.ts",
  "**/data-flow.spec.ts",
  "**/flows/demo-mode-isolation.spec.ts",
  "**/income-expenses-touch.spec.ts",
  "**/info-tooltip-aria-label.spec.ts",
  "**/insurances.spec.ts",
  "**/investment-analysis-kpi-overflow.spec.ts",
  "**/investments.spec.ts",
  "**/liabilities.spec.ts",
  "**/mobile-top-bar.spec.ts",
  "**/money-basis.spec.ts",
  "**/route-prefetch.spec.ts",
  "**/rtl-chevrons.spec.ts",
  "**/rtl-logical-insets.spec.ts",
  "**/loading-states.spec.ts",
  "**/settings-page.spec.ts",
  "**/scroll-to-top.spec.ts",
];

const chromiumUse = {
  ...devices["Desktop Chrome"],
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ? {
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        },
      }
    : {}),
};

export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false, // serial by default — the demo database is shared
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Serial by default so a bare `playwright test` (or a single-spec dev run)
  // is always safe against the shared demo database. `test:e2e:parallel`
  // overrides `--workers` per phase (parallel read-only, serial mutating).
  workers: 1,
  reporter: "html",
  timeout: 120_000,
  expect: {
    // The dashboard fires ~30 React Query requests in parallel on cold
    // load. The browser caps HTTP/1.1 to 6 concurrent connections to one
    // origin, so the slowest endpoints (net-worth-over-time, portfolio
    // analysis, monthly-expenses) end up waiting 13–25s in the queue.
    // KPI labels render only after their query resolves, so the default
    // 5s expect timeout times out before the data lands. 45s is safe
    // for cold-cache navigations on a saturated dev server; the right
    // long-term fix is HTTP/2 on the backend (or batched query
    // endpoints), not bumping the timeout further.
    timeout: 45_000,
  },
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:5173",
    // A click on something that never comes otherwise waits out the whole test
    // timeout: two minutes, on a suite whose jobs take under one.
    actionTimeout: 20_000,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // CI serves the production build (`vite preview`), where the PWA service
    // worker is real and runtime-caches `/api` GETs — a spec would then read
    // a response cached by an earlier page instead of the backend's current
    // answer. The dev server never registers one, so this changes nothing
    // there.
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "demo-setup",
      testMatch: /demo\.setup\.ts$/,
      teardown: "demo-teardown",
      use: chromiumUse,
    },
    {
      name: "demo-teardown",
      testMatch: /demo\.teardown\.ts$/,
      use: chromiumUse,
    },
    {
      name: "read-only",
      testMatch: READ_ONLY_SPECS,
      dependencies: ["demo-setup"],
      fullyParallel: true,
      use: chromiumUse,
    },
    {
      name: "mutating",
      testMatch: /\.spec\.ts$/,
      testIgnore: READ_ONLY_SPECS,
      // Depend on demo-setup only — NOT read-only. Making read-only a
      // dependency would turn it into a non-shardable setup project that
      // re-runs in full in every CI shard (Playwright never shards
      // dependencies). Instead, read-only and mutating are both plain,
      // shardable projects; each writing spec resets the demo data in its own
      // beforeAll, so they can interleave within a shard safely.
      dependencies: ["demo-setup"],
      fullyParallel: false,
      use: chromiumUse,
    },
  ],
});

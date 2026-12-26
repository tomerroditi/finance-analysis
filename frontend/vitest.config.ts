/// <reference types="vitest/config" />
import { globSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const ALL_TESTS = "src/**/*.test.{ts,tsx}";

/**
 * What a test file does when it leaves something behind for the next file in
 * the same worker: replacing a module, or writing browser or store state that
 * a module caches (the dashboard layout, the app store).
 */
const TOUCHES_SHARED_STATE =
  /\bvi\s*\.\s*(mock|doMock|hoisted|resetModules)\b|\b(localStorage|sessionStorage)\b|\bdefineProperty\(|\.setState\(/;

/**
 * These files each get a fresh worker context. All others share one per
 * worker, which skips starting a DOM, i18n and MSW per file — more than half
 * the suite's time. Found by reading the files, so a new test needs no
 * registration.
 */
const isolatedTests = globSync(ALL_TESTS, { cwd: import.meta.dirname })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) =>
    TOUCHES_SHARED_STATE.test(readFileSync(`${import.meta.dirname}/${file}`, "utf8")),
  );

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "happy-dom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    // Vitest empties stylesheets by default; designRules.test.ts reads this one.
    css: { include: [/src\/index\.css/] },
    projects: [
      {
        extends: true,
        test: {
          name: "shared",
          include: [ALL_TESTS],
          exclude: isolatedTests,
          isolate: false,
        },
      },
      {
        extends: true,
        test: { name: "isolated", include: isolatedTests },
      },
    ],
  },
});

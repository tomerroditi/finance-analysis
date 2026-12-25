/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `.test.ts` files that render hooks, use i18n or read browser storage. Every other
// `.test.ts` checks plain functions or source files and runs in the `node`
// project, which skips the DOM, i18n and the mock API server. A new one that
// needs them fails there with "document is not defined" — list it here.
const DOM_TS_TESTS = [
  "src/hooks/use*.test.ts",
  "src/stores/*.test.ts",
  "src/services/{api,apiToken,routePrefetch}.test.ts",
  "src/{queryClient,queryInvalidation}.test.ts",
  "src/utils/dateFormatting.test.ts",
];

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: "dom",
          environment: "happy-dom",
          setupFiles: ["./vitest.setup.ts"],
          include: ["src/**/*.test.tsx", ...DOM_TS_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: DOM_TS_TESTS,
        },
      },
    ],
  },
});

import { describe, it, expect } from "vitest";

/**
 * The back button (Android's gesture, the browser's Back) walks the app the
 * way the user moved through it. Two source-level rules hold that down; the
 * full account is in `.claude/rules/frontend_navigation.md`.
 *
 * 1. **Every overlay closes on Back.** Anything that locks the page behind it
 *    (`useScrollLock`) is an overlay the user sees as a screen of its own, and
 *    must also call `useBackToClose` — otherwise Back skipped past it and
 *    navigated the page underneath away, losing whatever was half-typed in it.
 * 2. **URL state is never read once.** A `useState` seeded from
 *    `searchParams` captures the query string at mount and ignores it from
 *    then on, so a link to the same page with other params (the command
 *    palette's "Budget → Yearly" while on the Budget page) and Back both
 *    changed the URL and left the screen where it was. Derive from the URL on
 *    every render, or react to `location.key` (see `pages/Transactions.tsx`).
 *
 * The behavioural half lives in `e2e/back-button.spec.ts`.
 */

const SOURCES = import.meta.glob("./**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const PRODUCTION = Object.entries(SOURCES).filter(
  ([path]) => !path.endsWith(".test.tsx"),
);

describe("the back button walks the app", () => {
  const overlays = PRODUCTION.filter(([, source]) => /\buseScrollLock\(/.test(source));

  it("finds the overlays it is meant to police", () => {
    expect(overlays.length).toBeGreaterThan(8);
  });

  it.each(overlays.map(([path]) => [path]))("%s closes on Back", (path) => {
    const source = SOURCES[path];
    const locks = source.match(/\buseScrollLock\(/g)?.length ?? 0;
    const backs = source.match(/\buseBackToClose\(/g)?.length ?? 0;
    expect(
      backs,
      `${path} locks the page for an overlay but Back does not close it — call useBackToClose(open, close) beside useScrollLock`,
    ).toBeGreaterThanOrEqual(locks);
  });

  it.each(PRODUCTION.map(([path]) => [path]))(
    "%s does not freeze the query string into state",
    (path) => {
      const offenders = SOURCES[path]
        .split("\n")
        .filter((line) => /\buseState\b[^;]*\bsearchParams\b/.test(line));
      expect(
        offenders,
        `${path} seeds useState from searchParams; it will miss same-page links and Back`,
      ).toEqual([]);
    },
  );
});

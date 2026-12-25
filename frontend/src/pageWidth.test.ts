import { describe, it, expect } from "vitest";

/**
 * Pages fill the content column.
 *
 * The Budget page sat in a `container mx-auto max-w-7xl` box, so on a wide
 * screen it left empty margins on both sides that no other page had. A page's
 * width is the layout's to decide; its root must not box it in again.
 *
 * This scans the first `className` in each page's returned JSX — its root —
 * for a container or a large max-width. A `max-w-*` deeper inside a page (a
 * form, a dialog, a line of prose) is fine and not matched.
 *
 * Read through `import.meta.glob` rather than `node:fs`, because
 * `tsconfig.app.json` is browser-only.
 */

const PAGES = import.meta.glob("./pages/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Pages that are deliberately narrow: a centred first-run flow. */
const NARROW_BY_DESIGN = ["./pages/Onboarding.tsx"];

const BOXED = /(?<![\w-])(container|max-w-(?:[3-7]xl|screen-\w+))(?![\w-])/;

function rootClassNames(source: string): string[] {
  const roots: string[] = [];
  for (const match of source.matchAll(/\n\s*return \(\s*\n\s*<(?:div|main|section)[^>]*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
    roots.push(match[1] ?? match[2] ?? "");
  }
  return roots;
}

describe("page width", () => {
  it("never boxes a page's root into a container or a large max-width", () => {
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(PAGES)) {
      if (/\.test\.tsx$/.test(path) || NARROW_BY_DESIGN.includes(path)) continue;
      for (const cls of rootClassNames(source)) {
        const hit = cls.match(BOXED);
        if (hit) {
          offenders.push(
            `${path} — the page root carries \`${hit[1]}\`, which leaves empty ` +
              `margins on a wide screen. Let the page fill the content column ` +
              `(frontend_pitfalls.md → "Desktop Layout").`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("finds the root of the pages it guards", () => {
    /** Guards the scan itself: a pattern matching nothing would pass vacuously. */
    expect(rootClassNames(PAGES["./pages/Budget.tsx"]).length).toBeGreaterThan(0);
    expect(
      rootClassNames('\n  return (\n    <div className="container mx-auto max-w-7xl">'),
    ).toEqual(["container mx-auto max-w-7xl"]);
  });
});

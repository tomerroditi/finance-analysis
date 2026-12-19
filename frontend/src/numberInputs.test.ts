import { describe, it, expect } from "vitest";

/**
 * A number box must not turn an emptied field into a `0` the user has to
 * type around.
 *
 * `<input type="number" value={n} onChange={(e) => setN(Number(e.target.value))}>`
 * stores `0` the moment the box is cleared, and React writes that `0` back
 * into it — so typing 300 gives "0300", and a freshly added row that starts
 * at `0` can never be typed into cleanly. It shipped in the split dialog, the
 * project budget, the refund link amount, the investment rates and the alert
 * threshold at once.
 *
 * The standard (`.claude/rules/frontend_pitfalls.md` → "Number Boxes Keep
 * What Was Typed"): a form that holds a *number* uses `<NumberInput>`
 * (`components/common/NumberInput.tsx`); a raw `type="number"` input may only
 * keep the typed text (`setX(e.target.value)`), or map an empty box to
 * something that is not a number (`parseAmountInput`, `value ? Number(value) : null`).
 *
 * Source is read through `import.meta.glob` rather than `node:fs` because
 * `tsconfig.app.json` is browser-only.
 */

const SOURCES = import.meta.glob("./**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const COMPONENTS = Object.entries(SOURCES).filter(
  ([path]) => !path.endsWith(".test.tsx") && !path.endsWith("/NumberInput.tsx"),
);

/** Every `<input … />` element in a source file. */
function inputs(source: string): string[] {
  return source.match(/<input\b[\s\S]*?\/>/g) ?? [];
}

/** The event's value turned straight into a number, empty box included. */
const COERCES = /(?<!value \? )\b(Number|parseFloat|parseInt)\(\s*(e|event|ev)\.target\.value/;
/** An empty box spelled out as zero. */
const EMPTY_IS_ZERO = /\.target\.value\s*===?\s*""\s*\?\s*0\b|\|\|\s*0\s*[,})]/;

const NUMBER_BOXES = COMPONENTS.flatMap(([path, source]) =>
  inputs(source)
    .filter((element) => /type="number"/.test(element))
    .map((element) => [path, element] as const),
);

describe("number boxes keep what was typed", () => {
  it("finds the app's number boxes", () => {
    expect(NUMBER_BOXES.length).toBeGreaterThan(10);
  });

  it.each(NUMBER_BOXES)("%s does not store an emptied box as 0", (_path, element) => {
    expect(element).not.toMatch(COERCES);
    expect(element).not.toMatch(EMPTY_IS_ZERO);
  });
});

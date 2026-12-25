import { describe, it, expect } from "vitest";

/**
 * Text is sized by role, not by eye.
 *
 * The dashboard once named its cards in four different sizes, and the app used
 * sixteen, because each card picked its own. The roles are the `type-*`
 * utilities in `index.css`; this scan keeps one-off sizes from coming back.
 * See `.claude/rules/frontend_components.md` → "Type Scale".
 */

const SOURCES = Object.entries(
  import.meta.glob("./**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>,
).filter(([file]) => !file.includes(".test."));

const SIZE = String.raw`text-(?:2xs|xs|sm|base|lg|[2-9]?xl)(?![\w-])`;
const WEIGHT = String.raw`font-(?:thin|light|normal|medium|semibold|bold)(?![\w-])`;

/** `file:line  match` for every match of `pattern` across the sources. */
function offenders(pattern: RegExp): string[] {
  return SOURCES.flatMap(([file, source]) =>
    [...source.matchAll(pattern)].map(
      (m) => `${file}:${source.slice(0, m.index).split("\n").length}  ${m[0].slice(0, 120)}`,
    ),
  );
}

describe("type scale", () => {
  it("uses no arbitrary font size", () => {
    expect(offenders(/text-\[[\d.]+(?:px|rem|em)\]/g)).toEqual([]);
  });

  it("uses no weight heavier than bold", () => {
    expect(offenders(/(?<![\w-])font-(?:extrabold|black)(?![\w-])/g)).toEqual([]);
  });

  it("sizes chart text with CHART_FONT_SIZE", () => {
    expect(offenders(/fontSize(?:=\{|:\s*|=")\d+/g).filter((o) => !o.includes("chartStyle.ts"))).toEqual([]);
  });

  it("writes small caps with type-label", () => {
    expect(offenders(/["'`][^"'`\n]*(?<![\w:-])uppercase(?= [\w[]|["'`])[^"'`\n]*["'`]/g)).toEqual([]);
  });

  it("gives every heading a role instead of a size", () => {
    expect(
      offenders(
        new RegExp(String.raw`<h[1-6]\s[^>]*?className=(?:"[^"]*|\{\`[^\`]*)${SIZE}[^"\`]*`, "g"),
      ).filter((o) => !o.includes(":type-")),
    ).toEqual([]);
  });

  it("puts no size or weight beside a role", () => {
    // A role behind a variant (`text-xs sm:type-item-title`) replaces the base
    // size at that width rather than fighting it, so only bare roles count.
    const role = String.raw`(?<![\w:-])type-[a-z]+(?:-title)?(?![\w-])`;
    const own = String.raw`(?<![\w-])(?:${SIZE}|${WEIGHT})`;
    const text = String.raw`[^"'\`\n]*`;
    expect(
      offenders(new RegExp(String.raw`["'\`]${text}(?:${role}${text}${own}|${own}${text}${role})`, "g")),
    ).toEqual([]);
  });
});

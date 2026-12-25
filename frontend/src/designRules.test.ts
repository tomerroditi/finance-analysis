import { describe, it, expect } from "vitest";
import css from "./index.css?raw";
import en from "./locales/en.json";

/**
 * Design rules a class name can break without anything failing.
 *
 * An undefined colour variable, an animation class nobody defined and a label
 * tied to nothing all render *something*, so they shipped unnoticed: 35
 * entrance animations did nothing, and 36 elements asked for a
 * `--text-primary` that never existed. See
 * `.claude/rules/frontend_design.md`.
 */

const SOURCES = Object.entries(
  import.meta.glob("./**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>,
).filter(([file]) => !file.includes(".test."));

/** `file:line  match` for every match `keep` accepts. */
function offenders(pattern: RegExp, keep: (m: RegExpMatchArray) => boolean = () => true): string[] {
  return SOURCES.flatMap(([file, source]) =>
    [...source.matchAll(pattern)]
      .filter(keep)
      .map((m) => `${file}:${source.slice(0, m.index).split("\n").length}  ${m[0].slice(0, 120)}`),
  );
}

describe("design rules", () => {
  it("reads the real stylesheet", () => {
    expect(css).toContain("--primary-solid:");
  });

  it("uses only CSS variables that are defined", () => {
    const defined = new Set<string>();
    for (const text of [css, ...SOURCES.map(([, source]) => source)]) {
      // `--x: …` in CSS, `[--x:…]` in a class, `"--x": …` in an inline style.
      for (const m of text.matchAll(/(--[a-z][\w-]*)["']?\]?\s*:/g)) defined.add(m[1]);
    }
    expect(offenders(/var\((--[a-z][\w-]*)/g, (m) => !defined.has(m[1]))).toEqual([]);
  });

  it("uses only entrance animations index.css defines", () => {
    const families = [...css.matchAll(/@utility ([\w-]+?)(-\*)? \{/g)].map(([, name, open]) =>
      new RegExp(`^${name}${open ? String.raw`-\d+` : ""}$`),
    );
    expect(
      offenders(
        /(?<![\w-])(?:animate-(?:in|out)|(?:fade|zoom|slide|spin)-(?:in|out)(?:-[a-z0-9-]+)?)(?![\w-])/g,
        (m) => !families.some((family) => family.test(m[0])),
      ),
    ).toEqual([]);
  });

  it("keeps motion to 300ms", () => {
    expect(offenders(/(?<![\w-])duration-(\d+)(?!\w)/g, (m) => Number(m[1]) > 300)).toEqual([]);
  });

  it("puts white text on --primary-solid, not --primary", () => {
    const blue = /(?<![\w:-])bg-\[var\(--primary\)\](?!\/)/;
    const white = /(?<![\w:-])text-white(?![/\w-])/;
    expect(
      offenders(/"[^"\n]*"|`[^`]*`/g, (m) => blue.test(m[0]) && white.test(m[0])),
    ).toEqual([]);
  });

  it("follows the app's theme, not the system's", () => {
    // Tailwind's `dark:` reads the operating system; the app's theme is
    // `data-theme` on <html>. Colour with the CSS variables instead.
    expect(offenders(/(?<![\w-])dark:[a-z][\w-]*/g)).toEqual([]);
  });

  it("ties every label to a control", () => {
    // Either `htmlFor`, or a control written inside the label. A caption over
    // a group of buttons is a <p>, with the group carrying the name.
    const control = /<(?:input|select|textarea|NumberInput|AlertThresholdInput)\b|\{children\}/;
    expect(
      offenders(
        /<label\b((?:[^>]|=>)*)>([\s\S]*?)<\/label>/g,
        (m) => !m[1].includes("htmlFor") && !control.test(m[2]),
      ),
    ).toEqual([]);
  });

  it("writes labels in sentence case", () => {
    // Names keep their capitals. "Total Budget" is a stored rule's name too.
    const names =
      /Finance Analysis|Pension Clearing House|Keren Hishtalmut|Bituach Leumi|Demo Mode|Total Budget|Shpitzer|Spitzer|Pakam|(?:in|to) (?:History|Waiting|Data)\b|e\.g\.,? \w+/g;
    const strings = (node: object, path = ""): [string, string][] =>
      Object.entries(node).flatMap(([key, value]) =>
        typeof value === "string" ? [[path + key, value] as [string, string]] : strings(value, `${path}${key}.`),
      );
    const titled = strings(en).filter(([, text]) => {
      const words = text.split(/\{\{.*?\}\}|<[^>]+>/).join(" ").replace(names, "").match(/[A-Za-z][A-Za-z']*/g) ?? [];
      const isLabel = words.length <= 7 && !/[.!?:—] /.test(text);
      const start = /^[A-Z]/.test(text.replace(names, "").trim()) ? 1 : 0;
      return isLabel && words.slice(start).some((word) => /^[A-Z][a-z]/.test(word));
    });
    expect(titled).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import css from "./index.css?raw";

/**
 * Text is readable on what it sits on, in both themes.
 *
 * One blue used to do every job, and at 3.7:1 under white text (and 3.3:1 on
 * its own tint) it failed WCAG AA at most of them. See
 * `.claude/rules/frontend_components.md` → "Blue Has Three Jobs".
 */

const AA = 4.5;

const SOURCES = Object.entries(
  import.meta.glob("./**/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>,
).filter(([file]) => !file.includes(".test."));

/** The hex variables one top-level block of index.css declares. */
function variables(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  );
}

const dark = variables(":root");
const themes = {
  dark,
  light: { ...dark, ...variables(':root[data-theme="light"]') },
};

type Rgb = number[];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const tint = (over: Rgb, under: Rgb, alpha: number): Rgb =>
  over.map((channel, i) => channel * alpha + under[i] * (1 - alpha));

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function offenders(pattern: RegExp): string[] {
  return SOURCES.flatMap(([file, source]) =>
    source
      .split("\n")
      .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}  ${line.trim()}`] : [])),
  );
}

describe.each(Object.entries(themes))("%s theme", (_name, theme) => {
  const surface = rgb(theme.surface);

  it.each(["surface", "surface-light", "background"])("muted text reads on --%s", (ground) => {
    expect(contrast(rgb(theme["text-muted"]), rgb(theme[ground]))).toBeGreaterThanOrEqual(AA);
  });

  it("white text reads on a solid button, hovered or not", () => {
    for (const fill of ["primary-solid", "primary-solid-hover"]) {
      expect(contrast(rgb(theme["on-solid"]), rgb(theme[fill]))).toBeGreaterThanOrEqual(AA);
    }
  });

  it("blue text reads on a surface and on its own tint", () => {
    const active = tint(rgb(theme.primary), surface, 0.15);
    for (const text of ["primary-text", "primary-text-hover"]) {
      expect(contrast(rgb(theme[text]), surface)).toBeGreaterThanOrEqual(AA);
      expect(contrast(rgb(theme[text]), active)).toBeGreaterThanOrEqual(AA);
    }
  });
});

describe("light theme tints", () => {
  it.each(["emerald-400", "green-400", "rose-400", "red-400", "amber-400"])(
    "%s text reads on white and on its own tint",
    (name) => {
      const color = rgb(themes.light[`color-${name}`]);
      const white = rgb(themes.light.surface);
      expect(contrast(color, white)).toBeGreaterThanOrEqual(AA);
      expect(contrast(color, tint(color, white, 0.1))).toBeGreaterThanOrEqual(AA);
    },
  );
});

describe("blue has three jobs", () => {
  it("writes blue text with --primary-text", () => {
    expect(offenders(/text-\[var\(--primary\)\]/)).toEqual([]);
  });

  it("puts white text on --primary-solid", () => {
    expect(
      offenders(/^(?=.*(?<![\w:-])bg-\[var\(--primary\)\](?!\/))(?=.*(?<![\w:-])text-white)/),
    ).toEqual([]);
  });
});

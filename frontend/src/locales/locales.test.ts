import { describe, expect, it } from "vitest";
import en from "./en.json";
import he from "./he.json";

type Messages = { [key: string]: string | Messages };

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function keysOf(messages: Messages, prefix = ""): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === "string" ? [prefix + key] : keysOf(value, `${prefix}${key}.`),
  );
}

const english = keysOf(en as Messages);
const hebrew = keysOf(he as Messages);
const withoutPlural = (keys: string[]) =>
  new Set(keys.map((key) => key.replace(PLURAL_SUFFIX, "")));

describe("locale files", () => {
  it("translate the same strings", () => {
    const [inEnglish, inHebrew] = [withoutPlural(english), withoutPlural(hebrew)];
    expect([...inEnglish].filter((key) => !inHebrew.has(key))).toEqual([]);
    expect([...inHebrew].filter((key) => !inEnglish.has(key))).toEqual([]);
  });

  it("give every Hebrew plural a form for two", () => {
    // Hebrew counts one, two, many. A count of exactly 2 with neither a
    // `_two` form nor a bare key to fall back on is shown in English.
    const known = new Set(hebrew);
    const missing = hebrew
      .filter((key) => key.endsWith("_other"))
      .map((key) => key.replace(PLURAL_SUFFIX, ""))
      .filter((key) => !known.has(`${key}_two`) && !known.has(key));
    expect(missing).toEqual([]);
  });
});

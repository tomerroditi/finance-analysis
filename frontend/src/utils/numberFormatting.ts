/**
 * Bidi-stable LTR wrapping. Every currency string we emit is wrapped in
 * U+2066 (LRI, Left-to-Right Isolate) ... U+2069 (PDI, Pop Directional
 * Isolate) so the digits + currency render left-to-right regardless of
 * the surrounding paragraph direction, and a U+00A0 (NBSP) glues the
 * digits to ₪ so they never line-wrap apart. This means consumers under
 * RTL no longer have to remember `dir="ltr"` on every span — the string
 * itself is bidi-stable.
 */
const LRI = "⁦";
const PDI = "⁩";
const NBSP = " ";

function wrapCurrency(sign: string, body: string): string {
  return `${LRI}${sign}${body}${NBSP}₪${PDI}`;
}

/** The minus for `v`, unless its digits came out as zero: "-0" is no amount. */
function minusFor(v: number, digits: string): string {
  return v < 0 && /[1-9]/.test(digits) ? "-" : "";
}

/**
 * Whole below a thousand, then K (one decimal below 10K) and M to one decimal.
 * The unit is picked after rounding, so 999,600 reads "1.0M" and not "1000K".
 */
function compact(magnitude: number): string {
  if (Math.round(magnitude) < 1_000) return String(Math.round(magnitude));
  const tenths = (magnitude / 1_000).toFixed(1);
  if (Number(tenths) < 10) return `${tenths}K`;
  const thousands = (magnitude / 1_000).toFixed(0);
  if (Number(thousands) < 1_000) return `${thousands}K`;
  return `${(magnitude / 1_000_000).toFixed(1)}M`;
}

/**
 * Format a number as Israeli Shekel currency (₪).
 * Canonical layout: sign-magnitude-currency with NBSP before ₪
 * (e.g., "1,234 ₪", "-132 ₪"). The result is wrapped in LRI/PDI so the
 * digits-then-shekel order is preserved under both LTR and RTL.
 * Matches `formatCompactCurrency` / `formatChange` so the main KPI
 * value and its delta below render with the shekel sign on the same
 * side (Israeli convention: ₪ after digits).
 * @param value - The numeric value to format
 * @param maximumFractionDigits - Decimal places (default: 0)
 * @param minimumFractionDigits - Decimals always shown (default: 0). Give it
 *   in a table column, so 77.5 and 77.56 line up as 77.50 and 77.56.
 * @returns Formatted currency string (e.g., "1,234 ₪")
 */
export function formatCurrency(
  value: number,
  maximumFractionDigits = 0,
  minimumFractionDigits = 0,
): string {
  const v = value || 0;
  const magnitude = Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits,
    maximumFractionDigits,
  });
  return wrapCurrency(minusFor(v, magnitude), magnitude);
}

/**
 * Format a bare amount — the digits alone, no currency sign.
 *
 * For a line that already says what unit it is in: the dashboard's envelope
 * rows print "979 / 2,000 ₪" and "1,021 left", so one ₪ serves the whole row
 * instead of three competing for the same line. Only reach for it where a ₪
 * sits within a glance of the number; a figure standing on its own uses
 * `formatCurrency`.
 *
 * Wrapped in LRI/PDI like every other helper here, so the digits and their
 * minus sign keep their order under RTL. A caller that joins the output to
 * anything else (" / ", a literal sign) still wraps the join in `dir="ltr"`.
 * @param value - The numeric value to format
 * @param maximumFractionDigits - Decimal places (default: 0)
 * @returns Formatted amount without currency (e.g., "1,234")
 */
export function formatAmount(value: number, maximumFractionDigits = 0): string {
  const v = value || 0;
  const magnitude = Math.abs(v).toLocaleString("en-US", { maximumFractionDigits });
  return `${LRI}${minusFor(v, magnitude)}${magnitude}${PDI}`;
}

/**
 * Format currency in compact form for small UI spaces (KPI cards, badges).
 * Canonical layout: sign-magnitude-currency (e.g., "12K ₪", "-1.5M ₪").
 * Uses K/M suffixes for large values; small values render in full but with the
 * same sign-magnitude-currency layout (e.g., "-132 ₪") so deltas across cards
 * look identical.
 * @param value - The numeric value to format
 * @returns Compact currency string
 */
export function formatCompactCurrency(value: number): string {
  const v = value || 0;
  const magnitude = compact(Math.abs(v));
  return wrapCurrency(minusFor(v, magnitude), magnitude);
}

/** Whole shekels below a thousand, then K to one decimal and M to two, without trailing zeros. */
function shorten(magnitude: number): string {
  const whole = Math.round(magnitude);
  if (whole < 1_000) return String(whole);
  const thousands = Math.round(magnitude / 100) / 10;
  if (thousands < 1_000) return `${thousands}K`;
  return `${Math.round(magnitude / 10_000) / 100}M`;
}

/**
 * Format currency short, for a balance the user watches move ("46.5K ₪").
 *
 * `formatCompactCurrency` rounds to whole thousands from 10K up, which suits
 * axes and badges but hides a 500 ₪ deposit into a 46,000 ₪ goal and prints
 * "5.0K". This keeps one more digit and drops the empty ones: "46.5K ₪",
 * "5K ₪", "1.25M ₪". Use the full `formatCurrency` for an amount the user is
 * about to move or has moved.
 * @param value - The numeric value to format
 * @returns Short currency string
 */
export function formatShortCurrency(value: number): string {
  const v = value || 0;
  return wrapCurrency(Math.round(v) < 0 ? "-" : "", shorten(Math.abs(v)));
}

/**
 * `formatShortCurrency` without the ₪, as `formatAmount` is to `formatCurrency`:
 * only where a ₪ sits within a glance ("46.5K / 150K ₪").
 * @param value - The numeric value to format
 * @returns Short amount without currency
 */
export function formatShortAmount(value: number): string {
  const v = value || 0;
  return `${LRI}${Math.round(v) < 0 ? "-" : ""}${shorten(Math.abs(v))}${PDI}`;
}

/**
 * Format a delta/change value with explicit sign for KPI deltas and trend cards.
 * Canonical layout: sign-magnitude-currency (e.g., "+35K ₪", "-20K ₪", "+150 ₪").
 * Always includes a leading "+" or "-" so positive/negative changes look consistent.
 *
 * `currency: false` drops the ₪ and its NBSP, for a column whose heading
 * already names the unit — the ledger's Net column says "Net (₪)" once rather
 * than repeating the sign down every row. It is the signed sibling of
 * `formatAmount`, and like it, only for a figure with a ₪ within a glance;
 * a number standing on its own keeps the sign. The LRI/PDI wrapper stays
 * either way, so the leading "+" cannot be reordered under RTL.
 * @param value - The change amount
 * @param options.compact - Use K/M suffixes (default: true)
 * @param options.currency - Append the ₪ (default: true)
 * @returns Signed compact currency string
 */
export function formatChange(
  value: number,
  options: { compact?: boolean; currency?: boolean } = {},
): string {
  const { compact: isCompact = true, currency = true } = options;
  const v = value || 0;
  const abs = Math.abs(v);
  const magnitude = isCompact
    ? compact(abs)
    : abs.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const sign = minusFor(v, magnitude) || "+";
  return currency ? wrapCurrency(sign, magnitude) : `${LRI}${sign}${magnitude}${PDI}`;
}

/**
 * Format a percent change with explicit sign (e.g., "+1.6%", "-2.5%").
 * @param value - The percent value (e.g., 1.6 for 1.6%)
 * @param fractionDigits - Decimal places (default: 1)
 * @returns Signed percent string
 */
export function formatPercentChange(value: number, fractionDigits = 1): string {
  const v = value || 0;
  const magnitude = Math.abs(v).toFixed(fractionDigits);
  return `${minusFor(v, magnitude) || "+"}${magnitude}%`;
}

/**
 * Parse a numeric `<input>`'s raw value into form state.
 *
 * Returns `""` for an empty or unparseable field instead of `NaN`. Storing
 * `parseFloat(e.target.value)` directly puts `NaN` in state the moment the
 * user clears the field: React then renders "NaN" back into the controlled
 * input, and `JSON.stringify` serialises it as `null`, so the request hits
 * the backend as `"amount": null` and comes back 422 with a generic
 * "failed to save" toast that names no field.
 *
 * Callers must still reject `""` at submit time — see the `amount` guards in
 * the transaction modals.
 * @param raw - The input element's current `value`
 * @returns The parsed number, or "" when the field is empty/invalid
 */
export function parseAmountInput(raw: string): number | "" {
  if (raw.trim() === "") return "";
  const parsed = parseFloat(raw);
  return Number.isNaN(parsed) ? "" : parsed;
}

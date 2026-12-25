/** The types a user can pick, with the key of each one's label. */
export const INVESTMENT_TYPES = [
  ["stocks", "stocks"],
  ["crypto", "crypto"],
  ["bonds", "bonds"],
  ["deposit", "deposit"],
  ["real_estate", "realEstate"],
  ["pension", "pension"],
  ["brokerage_account", "brokerageAccount"],
  ["hishtalmut", "kerenHishtalmut"],
  ["other", "other"],
] as const;

const TYPE_LABELS = new Map<string, string>([...INVESTMENT_TYPES, ["p2p_lending", "p2pLending"]]);

/** The translation key of a type's label, stored types nobody can pick any more included. */
export const typeLabelKey = (type: string) =>
  `investments.types.${TYPE_LABELS.get(type) ?? "other"}`;

/** Types whose return is an agreed rate, so their form asks for it. */
export const RATE_TYPES = new Set(["bonds", "deposit", "pension", "p2p_lending"]);

/**
 * A form moved to another type. A bank deposit starts out following prime;
 * a type with no rate boxes keeps no rate behind them, or the hidden terms
 * would go on pricing it.
 */
export function withInvestmentType<T extends { type: string; interest_rate_type: string }>(
  form: T,
  type: string,
): T {
  const hadRate = RATE_TYPES.has(form.type);
  if (type === "deposit" && !hadRate) return { ...form, type, interest_rate_type: "prime_linked" };
  if (hadRate && !RATE_TYPES.has(type)) return { ...form, type, interest_rate_type: "variable" };
  return { ...form, type };
}

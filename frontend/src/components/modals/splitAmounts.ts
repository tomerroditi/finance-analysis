/**
 * The split dialog works in plain positive amounts: every part of an expense
 * is spending and every part of an income is money in, so the sign is the
 * transaction's own and never something the user types.
 */

const roundToCents = (value: number) => Math.round(value * 100) / 100;

/** The size of a transaction, whatever its direction. */
export function splitTotal(originalAmount: number): number {
  return Math.abs(originalAmount);
}

/** Two starting parts that add up to the total exactly, to the cent. */
export function initialHalves(total: number): [number, number] {
  const first = roundToCents(total / 2);
  return [first, roundToCents(total - first)];
}

/** What the user typed, as a size: a leading minus is dropped, junk is zero. */
export function parseSplitAmount(text: string): number {
  return Math.abs(parseFloat(text)) || 0;
}

/** A part's size carrying the transaction's own sign, as the API stores it. */
export function signedSplitAmount(originalAmount: number, size: number): number {
  return originalAmount < 0 ? -Math.abs(size) : Math.abs(size);
}

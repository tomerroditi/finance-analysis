import { describe, expect, it } from "vitest";
import {
  bulkBatches,
  isManualEntry,
  isOfSplit,
  isPart,
  linkRowKey,
  rowAddress,
  rowKey,
  sourceAddress,
  sourceRowKey,
  wholeId,
  wholeRowKey,
  writableAddress,
} from "./rowAddress";

const whole = { unique_id: "7", source: "bank_transactions" };
/** Part 12 of bank transaction 7, as the merged lists carry it. */
const part = {
  unique_id: "split_12",
  split_id: 12,
  type: "split_child",
  source: "bank_transactions",
  parent_unique_id: 7,
};
/** A part of a split still being saved: its id is a stand-in. */
const unsaved = { ...part, unique_id: "split_pending_7_0", split_id: -1 };

describe("rowAddress", () => {
  it("names a whole transaction by its own id and a part by its split id", () => {
    expect(rowAddress(whole)).toEqual({
      source: "bank_transactions",
      unique_id: "7",
      split_id: null,
    });
    expect(rowAddress(part)).toEqual({
      source: "bank_transactions",
      unique_id: 7,
      split_id: 12,
    });
  });

  it("has no address for a part that cannot be written to yet", () => {
    expect(rowAddress(unsaved)).toBeNull();
    expect(rowAddress({ ...part, parent_unique_id: null })).toBeNull();
    expect(() => writableAddress(unsaved)).toThrow();
  });

  it("tells parts, split parents and hand-entered rows apart", () => {
    const parent = { ...whole, type: "split_parent" };
    expect([whole, part, parent].map(isPart)).toEqual([false, true, false]);
    expect([whole, part, parent].map(isOfSplit)).toEqual([false, true, true]);

    const cash = { unique_id: "3", source: "cash_transactions" };
    const cashPart = { ...part, source: "cash_transactions" };
    const manual = { unique_id: "4", source: "manual_investment_transactions" };
    expect([whole, cash, manual, cashPart].map(isManualEntry)).toEqual([false, true, true, false]);
  });

  it("finds the transaction behind a row", () => {
    expect(wholeId(whole)).toBe("7");
    expect(wholeId(part)).toBe(7);
    expect(wholeId({ id: "provider-ref", source: "bank_transactions" })).toBeNull();
    expect(wholeRowKey(part)).toBe(rowKey(whole));
    expect(wholeRowKey(whole)).toBe(rowKey(whole));
  });

  it("keys a row the same way from every record that points at it", () => {
    expect(rowKey(part)).toBe("bank_transactions_split_12");
    expect(sourceRowKey(sourceAddress(writableAddress(part)))).toBe(rowKey(part));
    expect(sourceRowKey(sourceAddress(writableAddress(whole)))).toBe(rowKey(whole));

    const link = { refund_source: "bank_transactions", refund_transaction_id: 7 };
    expect(linkRowKey(link)).toBe(rowKey(whole));
    expect(linkRowKey({ ...link, refund_split_id: 12 })).toBe(rowKey(part));
  });

  it("never mixes up split 7 and transaction 7", () => {
    const seventh = { ...part, unique_id: "split_7", split_id: 7, parent_unique_id: 99 };
    expect(rowKey(seventh)).not.toBe(rowKey(whole));
    expect(sourceRowKey(sourceAddress(writableAddress(seventh)))).not.toBe(rowKey(whole));
  });
});

describe("bulkBatches", () => {
  it("makes one request per table, whole transactions and parts apart", () => {
    const card = { unique_id: "7", source: "credit_card_transactions" };

    expect(bulkBatches([whole, part, card])).toEqual([
      { source: "bank_transactions", transaction_ids: ["7"], split_ids: [12] },
      { source: "credit_card_transactions", transaction_ids: ["7"], split_ids: [] },
    ]);
  });

  it("leaves out a row no write can reach yet", () => {
    expect(bulkBatches([unsaved])).toEqual([]);
  });
});

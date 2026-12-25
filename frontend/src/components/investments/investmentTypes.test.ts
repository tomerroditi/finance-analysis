import { describe, expect, it } from "vitest";
import { withInvestmentType } from "./investmentTypes";

const form = (type: string, interest_rate_type: string) => ({ type, interest_rate_type });

describe("withInvestmentType", () => {
  it("starts a bank deposit on prime", () => {
    expect(withInvestmentType(form("stocks", "fixed"), "deposit")).toEqual(
      form("deposit", "prime_linked"),
    );
  });

  it("keeps the rate already chosen between two types that have one", () => {
    expect(withInvestmentType(form("bonds", "fixed"), "deposit")).toEqual(
      form("deposit", "fixed"),
    );
  });

  it("leaves no hidden rate behind on a type without one", () => {
    expect(withInvestmentType(form("deposit", "prime_linked"), "stocks")).toEqual(
      form("stocks", "variable"),
    );
  });
});

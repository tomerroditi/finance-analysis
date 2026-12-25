import type { LoanType } from "../../services/api";

export const LOAN_TYPES: LoanType[] = [
  "fixed_unlinked",
  "prime_linked",
  "variable_unlinked",
];

export const AMORTIZATION_METHODS = [
  "shpitzer",
  "equal_principal",
  "balloon",
] as const;

/** Prime-based types price off the BoI prime series instead of a flat rate. */
export const isPrimeBased = (loanType: string) =>
  loanType === "prime_linked" || loanType === "variable_unlinked";

/** Whether a loan form holds every rate term its type needs. */
export const hasRateTerms = (form: {
  loan_type: string;
  interest_rate: string;
  rate_spread: string;
  rate_reset_months: string;
}) =>
  isPrimeBased(form.loan_type)
    ? form.rate_spread !== "" &&
      (form.loan_type !== "variable_unlinked" || Number(form.rate_reset_months) >= 1)
    : form.interest_rate !== "";

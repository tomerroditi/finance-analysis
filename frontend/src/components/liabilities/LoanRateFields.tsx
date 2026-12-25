import { useId } from "react";
import { useTranslation } from "react-i18next";
import { TrendingUp } from "lucide-react";
import type { CurrentRates } from "../../services/api";
import { formatDate } from "../../utils/dateFormatting";
import { isPrimeBased } from "./loanTypes";

const LABEL =
  "type-label block text-[var(--text-muted)] mb-2";
const INPUT =
  "w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium";

/** The part of a loan form its rate is worked out from, as typed. */
export interface LoanRateForm {
  loan_type: string;
  interest_rate: string;
  rate_spread: string;
  rate_reset_months: string;
}

interface Props {
  form: LoanRateForm;
  onChange: (fields: Partial<LoanRateForm>) => void;
  currentRates?: CurrentRates | null;
}

/** The rate boxes for a loan type: a flat rate, or a spread over prime. */
export function LoanRateFields({ form, onChange, currentRates }: Props) {
  const { t } = useTranslation();
  const fieldId = useId();

  if (!isPrimeBased(form.loan_type)) {
    return (
      <div>
        <label htmlFor={`${fieldId}-interest-rate`} className={LABEL}>{t("liabilities.interestRate")} (%) *</label>
        <input
          id={`${fieldId}-interest-rate`}
          type="number"
          step="0.01"
          aria-label={t("liabilities.interestRate")}
          className={INPUT}
          value={form.interest_rate}
          onChange={(e) => onChange({ interest_rate: e.target.value })}
        />
      </div>
    );
  }

  const prime = currentRates?.prime;
  return (
    <>
      {!!prime && (
        <div className="flex items-start gap-2 p-3 bg-sky-500/10 border border-sky-500/30 rounded-xl text-sm text-sky-400">
          <TrendingUp size={16} className="shrink-0 mt-0.5" />
          <div>
            <p>
              {t("liabilities.currentPrimeHint", {
                prime,
                boi: currentRates.boi_rate,
                date: currentRates.as_of ? formatDate(currentRates.as_of) : "",
              })}
            </p>
            {form.rate_spread !== "" && form.loan_type === "prime_linked" && (
              <p className="mt-1 font-bold">
                {t("liabilities.rateToday", {
                  rate: Number((prime + Number(form.rate_spread)).toFixed(2)),
                })}
              </p>
            )}
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor={`${fieldId}-rate-spread`} className={LABEL}>{t("liabilities.rateSpread")} (%) *</label>
          <input
            id={`${fieldId}-rate-spread`}
            type="number"
            step="0.01"
            aria-label={t("liabilities.rateSpread")}
            placeholder={t("liabilities.spreadPlaceholder")}
            dir={form.rate_spread ? "ltr" : undefined}
            className={`${INPUT} rtl:text-right`}
            value={form.rate_spread}
            onChange={(e) => onChange({ rate_spread: e.target.value })}
          />
        </div>
        {form.loan_type === "variable_unlinked" && (
          <div>
            <label htmlFor={`${fieldId}-rate-reset-months`} className={LABEL}>{t("liabilities.rateResetMonths")} *</label>
            <input
              id={`${fieldId}-rate-reset-months`}
              type="number"
              min="1"
              aria-label={t("liabilities.rateResetMonths")}
              className={INPUT}
              value={form.rate_reset_months}
              onChange={(e) => onChange({ rate_reset_months: e.target.value })}
            />
          </div>
        )}
      </div>
    </>
  );
}

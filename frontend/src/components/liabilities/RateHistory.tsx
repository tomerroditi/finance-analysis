import { useTranslation } from "react-i18next";
import { formatMonthYear } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import type { RatePeriod } from "./analysisView";

/** Every rate a prime-based loan has had, and what a payment came to at it. */
export function RateHistory({ periods }: { periods: RatePeriod[] }) {
  const { t } = useTranslation();

  return (
    <ul data-testid="rate-history" className="divide-y divide-[var(--surface-light)]">
      {periods.map((period) => (
        <li key={period.date} className="flex items-center justify-between gap-3 px-1 py-2.5">
          <div>
            <p className="text-sm font-semibold">
              {t("liabilities.rateFrom", { date: formatMonthYear(period.date) })}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {t("liabilities.paymentOf", { amount: formatCurrency(period.payment) })}
            </p>
          </div>
          <div className="flex items-center gap-3 tabular-nums" dir="ltr">
            {period.change != null && (
              <span
                className={`text-xs font-bold ${period.change > 0 ? "text-rose-400" : "text-emerald-400"}`}
              >
                {period.change > 0 ? "+" : ""}
                {period.change.toFixed(2)}
              </span>
            )}
            <span className="font-bold">{period.rate}%</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

import { useTranslation } from "react-i18next";
import { PiggyBank, Sunrise } from "lucide-react";
import type { ClearingHouseReport } from "../../services/api";
import { formatDate } from "../../utils/dateFormatting";
import { formatChange, formatCurrency } from "../../utils/numberFormatting";
import type { PensionKpis } from "../../utils/pensionKpis";

/**
 * The page's answer in one card: what is saved, what it is expected to pay a
 * month at retirement, and how both moved lately. Everything else on the page
 * explains these figures and stays folded until asked for.
 */
export function PensionHeadline({
  kpis,
  report,
}: {
  kpis: PensionKpis;
  report: ClearingHouseReport | undefined;
}) {
  const { t } = useTranslation();
  const pension = report?.forecast_monthly_pension;

  return (
    <section
      data-testid="pension-headline"
      className="rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-6"
    >
      <div className={`grid gap-3 sm:gap-5 ${pension != null ? "grid-cols-2" : "grid-cols-1"}`}>
        <div data-testid="pension-kpi-balance">
          <p className="flex items-center gap-1.5 text-sm text-[var(--text-muted)]">
            <PiggyBank size={16} className="shrink-0 text-blue-400" />
            {t("insurance.headline.saved")}
          </p>
          <p className="mt-1 whitespace-nowrap text-2xl font-black text-[var(--text)] md:text-4xl">
            {formatCurrency(kpis.totalBalance)}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {kpis.balanceAsOf
              ? t("insurance.kpis.fundsAsOf", {
                  count: kpis.fundCount,
                  date: formatDate(new Date(kpis.balanceAsOf)),
                })
              : t("insurance.kpis.funds", { count: kpis.fundCount })}
          </p>
        </div>
        {pension != null && (
          <div>
            <p className="flex items-center gap-1.5 text-sm text-[var(--text-muted)]">
              <Sunrise size={16} className="shrink-0 text-amber-400" />
              {t("insurance.headline.atRetirement")}
            </p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
              <span
                data-testid="clearing-house-monthly-pension"
                className="whitespace-nowrap text-2xl font-black text-[var(--text)] md:text-4xl"
              >
                {formatCurrency(pension)}
              </span>
              <span className="text-sm text-[var(--text-muted)]">{t("insurance.perMonth")}</span>
            </p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{t("insurance.headline.ifDepositsContinue")}</p>
          </div>
        )}
      </div>
      {(kpis.monthlyDepositAvg != null || kpis.ytdProfit != null) && (
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[var(--surface-light)] pt-3 sm:gap-5">
          {kpis.monthlyDepositAvg != null && (
            <div data-testid="pension-kpi-deposits">
              <p className="text-xs text-[var(--text-muted)]">{t("insurance.headline.goesIn")}</p>
              <p className="mt-0.5 text-base font-bold text-[var(--text)]">
                {formatCurrency(kpis.monthlyDepositAvg)}
              </p>
            </div>
          )}
          {kpis.ytdProfit != null && (
            <div data-testid="pension-kpi-profit">
              <p className="text-xs text-[var(--text-muted)]">{t("insurance.earnedThisYear")}</p>
              <p
                className={`mt-0.5 text-base font-bold ${kpis.ytdProfit < 0 ? "text-rose-400" : "text-emerald-400"}`}
              >
                {formatChange(kpis.ytdProfit, { compact: false })}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

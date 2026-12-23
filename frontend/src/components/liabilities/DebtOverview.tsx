import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, Plus } from "lucide-react";
import type { Liability } from "../../services/api";
import { formatDate, formatMonthYearShort } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { summarizeOpenLoans, summarizePaidOffLoans } from "./debtSummary";

const CARD =
  "grid grid-cols-1 gap-4 rounded-2xl border bg-[var(--surface)] p-4 md:p-6 lg:grid-cols-5 lg:gap-8";

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-[var(--surface-base)] p-3 md:p-4">
      <p className="text-xs text-[var(--text-muted)]">{label}</p>
      <p className="mt-1 text-lg font-bold tabular-nums md:text-xl">{value}</p>
      {hint && (
        <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]" title={hint}>
          <bdi>{hint}</bdi>
        </p>
      )}
    </div>
  );
}

/** The page's headline while something is owed: how much, and until when. */
export function OpenDebtOverview({ loans }: { loans: Liability[] }) {
  const { t } = useTranslation();
  const { debt, monthly, interest, paid, cost, percentPaid, last } = summarizeOpenLoans(loans);

  return (
    <section data-testid="debt-overview" className={`${CARD} border-[var(--surface-light)]`}>
      <div className="flex flex-col justify-center lg:col-span-2">
        <p className="text-sm text-[var(--text-muted)]">{t("liabilities.totalDebt")}</p>
        <p className="mt-1 text-3xl font-black tabular-nums md:text-4xl">{formatCurrency(debt)}</p>
        <div
          role="progressbar"
          aria-label={t("liabilities.percentPaid")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percentPaid)}
          className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-light)]"
        >
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percentPaid}%` }} />
        </div>
        <p className="mt-2 text-xs text-[var(--text-muted)]">
          {t("liabilities.paidOfCost", {
            paid: formatCurrency(paid),
            cost: formatCurrency(cost),
          })}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:col-span-3">
        <Stat
          label={t("liabilities.monthlyPayments")}
          value={formatCurrency(monthly)}
          hint={t("wealth.debtHint", { count: loans.length })}
        />
        <Stat
          label={t("liabilities.debtFreeBy")}
          value={last ? formatMonthYearShort(last.date) : "—"}
          hint={last ? last.name : t("liabilities.pastPlannedEnd")}
        />
        <Stat
          label={t("liabilities.totalInterest")}
          value={formatCurrency(interest)}
          hint={t("liabilities.overLoanLife")}
        />
      </div>
    </section>
  );
}

/** The page's headline once every tracked loan is paid off. */
export function NoOpenDebtOverview({ loans, onAdd }: { loans: Liability[]; onAdd: () => void }) {
  const { t } = useTranslation();
  const { count, borrowed, paid, lastPaidOff } = summarizePaidOffLoans(loans);

  return (
    <section data-testid="debt-free-overview" className={`${CARD} border-emerald-500/30`}>
      <div className="flex flex-col items-start justify-center lg:col-span-2">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-emerald-500/10 p-3 text-emerald-400">
            <CircleCheck size={24} />
          </span>
          <h2 className="text-xl font-bold md:text-2xl">{t("liabilities.noOpenDebt")}</h2>
        </div>
        <p className="mt-3 text-sm text-[var(--text-muted)]">{t("liabilities.noOpenDebtHint")}</p>
        <button
          type="button"
          onClick={onAdd}
          className="mt-4 flex items-center gap-2 rounded-xl bg-[var(--primary)] px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-[var(--primary-dark)]"
        >
          <Plus size={18} /> {t("liabilities.addLiability")}
        </button>
      </div>
      <div className="grid grid-cols-2 content-center gap-2 sm:grid-cols-3 lg:col-span-3">
        <Stat
          label={t("liabilities.loansPaidOff")}
          value={count}
          hint={
            lastPaidOff
              ? t("liabilities.lastPaidOff", { date: formatDate(lastPaidOff) })
              : undefined
          }
        />
        <Stat label={t("liabilities.totalBorrowed")} value={formatCurrency(borrowed)} />
        <Stat
          label={t("liabilities.totalRepaid")}
          value={paid > 0 ? formatCurrency(paid) : "—"}
          hint={t(paid > 0 ? "liabilities.interestIncluded" : "liabilities.noPaymentsOnFile")}
        />
      </div>
    </section>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BarChart2, Info, Landmark, Pencil, Power, PowerOff, Trash2 } from "lucide-react";
import type { Liability } from "../../services/api";
import { useConfirm } from "../../context/DialogContext";
import { formatDate, formatMonthYearShort, todayISO } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { PendingButton } from "../common/PendingButton";
import { plannedEnd } from "./debtSummary";

function CardStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-center p-3 rounded-lg bg-[var(--surface-base)]">
      <p className="text-xs text-[var(--text-muted)]">{label}</p>
      <p className="text-base font-bold tabular-nums mt-1">{value}</p>
    </div>
  );
}

interface Props {
  liability: Liability;
  onAnalysis: (id: number) => void;
  onEdit: (l: Liability) => void;
  onPayOff: (l: Liability) => void;
  onReopen: (id: number) => void;
  onDelete: (id: number) => void;
  /** This card's reopen or delete is waiting for the server. */
  writing?: "reopen" | "delete" | null;
}

/** One loan: what is left, how far along it is, and what can be done with it. */
export function LiabilityCard({
  liability,
  onAnalysis,
  onEdit,
  onPayOff,
  onReopen,
  onDelete,
  writing = null,
}: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isPaidOff = !!liability.is_paid_off;
  const [showNotes, setShowNotes] = useState(false);
  const endsOn = plannedEnd(liability);

  const stats: Array<[string, string]> = isPaidOff
    ? [
        [t("liabilities.loanAmount"), formatCurrency(liability.principal_amount)],
        [
          t("liabilities.totalRepaid"),
          liability.total_paid > 0 ? formatCurrency(liability.total_paid) : "—",
        ],
        [
          t("liabilities.paidOffDate"),
          liability.paid_off_date ? formatDate(liability.paid_off_date) : "—",
        ],
      ]
    : [
        [t("liabilities.loanAmount"), formatCurrency(liability.principal_amount)],
        [t("liabilities.remainingBalance"), formatCurrency(liability.remaining_balance)],
        [t("liabilities.monthlyPayment"), formatCurrency(liability.monthly_payment)],
        [t("liabilities.totalInterestCost"), formatCurrency(liability.total_interest)],
      ];

  return (
    <div
      className={`group bg-[var(--surface)] rounded-2xl border ${isPaidOff ? "border-emerald-500/20" : "border-[var(--surface-light)]"} p-4 md:p-6 shadow-sm hover:shadow-xl transition-all flex flex-col`}
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-4">
          <div
            className={`p-3 rounded-xl ${isPaidOff ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400"}`}
          >
            <Landmark size={24} />
          </div>
          <div>
            <h3 className="font-bold text-lg">{liability.name}</h3>
            {liability.lender && (
              <p className="text-xs text-[var(--text-muted)] font-medium mt-0.5">
                {liability.lender}
              </p>
            )}
            {liability.insurance_loan_key && (
              <p
                data-testid="liability-clearing-house-badge"
                className="text-[10px] font-bold text-blue-400 mt-0.5"
              >
                {t("liabilities.fromClearingHouse")}
              </p>
            )}
          </div>
        </div>
        <div
          className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-bold ${isPaidOff ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"}`}
        >
          {isPaidOff ? t("liabilities.paidOff") : t("liabilities.active")}
        </div>
      </div>

      {/* Metadata */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)] font-medium mb-4 px-1">
        <span>{t(`liabilities.loanTypes.${liability.loan_type}`)}</span>
        {liability.amortization_method !== "shpitzer" && (
          <>
            <span>·</span>
            <span>
              {t(`liabilities.amortizationMethods.${liability.amortization_method}`)}
            </span>
          </>
        )}
        <span>·</span>
        <span dir="ltr">
          {liability.current_rate ?? liability.interest_rate}%{" "}
          {t("liabilities.interest")}
        </span>
        {liability.loan_type !== "fixed_unlinked" &&
          liability.rate_spread != null && (
            <>
              <span>·</span>
              <span dir="ltr">
                {t("liabilities.primeLabel")}
                {liability.rate_spread >= 0 ? "+" : ""}
                {liability.rate_spread}%
              </span>
            </>
          )}
        <span>·</span>
        <span>
          {t("liabilities.termMonthsCount", { count: liability.term_months })}
        </span>
        <span>·</span>
        <span>
          {t("liabilities.startDate")} <span dir="ltr">{formatDate(liability.start_date)}</span>
        </span>
      </div>

      {/* Progress: a paid-off loan has none left to show */}
      {!isPaidOff && (
        <div className="mb-5">
          <div className="flex justify-between text-xs font-bold text-[var(--text-muted)] mb-1.5">
            <span>{t("liabilities.percentPaid")}</span>
            <span dir="ltr">{liability.percent_paid.toFixed(1)}%</span>
          </div>
          <div className="w-full h-2.5 bg-[var(--surface-light)] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all bg-emerald-500"
              style={{ width: `${Math.min(liability.percent_paid, 100)}%` }}
            />
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 text-xs text-[var(--text-muted)] mt-1.5">
            <span>
              {t("liabilities.paymentsProgress", {
                made: liability.payments_made,
                total: liability.term_months,
              })}
            </span>
            <span className={endsOn < todayISO() ? "text-amber-400" : ""}>
              {t("liabilities.plannedEnd", { date: formatMonthYearShort(endsOn) })}
            </span>
          </div>
        </div>
      )}

      {/* Stats */}
      <div
        className={`grid gap-3 mb-4 ${isPaidOff ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}
      >
        {stats.map(([label, value]) => (
          <CardStat key={label} label={label} value={value} />
        ))}
      </div>

      {/* Actions */}
      <div className="mt-auto flex items-center justify-between pt-4 border-t border-[var(--surface-light)]">
        <div className="flex gap-2">
          {!isPaidOff && (
            <button
              onClick={() => onPayOff(liability)}
              className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-all"
              title={t("liabilities.payOff")}
            >
              <PowerOff size={16} />
            </button>
          )}
          {/* A loan its own payments cleared has nothing to reopen. */}
          {isPaidOff && !liability.fully_repaid && (
            <PendingButton
              pending={writing === "reopen"}
              disabled={writing !== null}
              onClick={() => onReopen(liability.id)}
              className="p-2 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-all disabled:opacity-60"
              title={t("liabilities.reopen")}
              icon={<Power size={16} />}
              spinnerSize={16}
            />
          )}
          <PendingButton
            pending={writing === "delete"}
            disabled={writing !== null}
            onClick={async () => {
              const ok = await confirm({
                title: t("common.deleteTitle"),
                message: t("liabilities.confirmDelete"),
                confirmLabel: t("common.delete"),
                isDestructive: true,
              });
              if (ok) onDelete(liability.id);
            }}
            className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-red-400 transition-all disabled:opacity-60"
            title={t("common.delete")}
            icon={<Trash2 size={16} />}
            spinnerSize={16}
          />
          {liability.notes && (
            <div className="relative">
              <button
                className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] cursor-help hover:text-white transition-colors"
                onClick={() => setShowNotes(!showNotes)}
                aria-label={t("liabilities.notes")}
              >
                <Info size={16} />
              </button>
              {showNotes && (
                <>
                  <div className="fixed inset-0 z-[9]" onClick={() => setShowNotes(false)} />
                  <div className="absolute bottom-full start-0 mb-2 w-48 max-w-[calc(100vw-3rem)] p-2 rounded-lg bg-[var(--surface-light)] text-xs z-10 shadow-xl border border-white/5">
                    {liability.notes}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onEdit(liability)}
            className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-all"
            title={t("common.edit")}
          >
            <Pencil size={16} />
          </button>
          <button
            onClick={() => onAnalysis(liability.id)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-bold bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-all"
          >
            <BarChart2 size={16} /> {t("liabilities.analysis")}
          </button>
        </div>
      </div>
    </div>
  );
}

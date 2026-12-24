import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMonthYear } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { PendingButton } from "../common/PendingButton";
import type { PaymentRow, PaymentStatus } from "./analysisView";

/** Rows shown before "show all": the last year. */
const RECENT_ROWS = 12;

const STATUS_STYLE: Record<PaymentStatus, string> = {
  paid: "bg-emerald-500/10 text-emerald-400",
  over: "bg-blue-500/10 text-blue-400",
  under: "bg-amber-500/10 text-amber-400",
  missing: "bg-rose-500/10 text-rose-400",
  due: "bg-[var(--surface-light)] text-[var(--text-muted)]",
};

interface Props {
  rows: PaymentRow[];
  onGenerate: () => void;
  isGenerating: boolean;
}

/** What was paid each month beside what the plan asked for, newest first. */
export function PaymentHistory({ rows, onGenerate, isGenerating }: Props) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const missing = rows.filter((row) => row.status === "missing").length;
  const shown = showAll ? rows : rows.slice(0, RECENT_ROWS);

  if (rows.length === 0)
    return (
      <p className="py-8 text-center text-sm text-[var(--text-muted)]">
        {t("liabilities.noPaymentsDue")}
      </p>
    );

  return (
    <div>
      {missing > 0 && (
        <div className="mb-3 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold">{t("liabilities.missingMonths", { count: missing })}</p>
            <p className="text-xs text-[var(--text-muted)]">{t("liabilities.missingMonthsHint")}</p>
          </div>
          <PendingButton
            pending={isGenerating}
            onClick={onGenerate}
            className="shrink-0 rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-amber-700 disabled:opacity-50"
          >
            {t("liabilities.generateMissing")}
          </PendingButton>
        </div>
      )}
      <ul className="divide-y divide-[var(--surface-light)]">
        {shown.map((row) => (
          <li key={row.date} className="flex items-center justify-between gap-3 px-1 py-2.5">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{formatMonthYear(row.date)}</p>
              <p className="text-xs text-[var(--text-muted)]">
                {t("liabilities.plannedAmount", { amount: formatCurrency(row.expected_payment) })}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_STYLE[row.status]}`}
              >
                {t(`liabilities.paymentStatus.${row.status}`, {
                  amount: formatCurrency(Math.abs(row.difference)),
                })}
              </span>
              <span className="min-w-20 text-end text-sm font-bold tabular-nums">
                {row.actual_payment > 0 ? formatCurrency(row.actual_payment) : "—"}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {rows.length > RECENT_ROWS && (
        <button
          type="button"
          onClick={() => setShowAll((current) => !current)}
          className="mt-2 w-full rounded-lg py-2 text-sm font-bold text-[var(--primary-text)] transition-colors hover:bg-[var(--surface-light)]"
        >
          {showAll
            ? t("liabilities.showRecentPayments")
            : t("liabilities.showAllPayments", { count: rows.length })}
        </button>
      )}
    </div>
  );
}

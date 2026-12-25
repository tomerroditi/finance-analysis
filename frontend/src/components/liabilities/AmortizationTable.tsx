import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { formatDate, todayISO } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { scheduleByYear, type ScheduleEntry } from "./analysisView";

const CELL = "px-3 py-2 text-center whitespace-nowrap tabular-nums";

interface Props {
  schedule: ScheduleEntry[];
  paymentsMade: number;
}

/**
 * The loan's plan a year per row, each opening onto its months: a mortgage is
 * 240 payments, and nobody reads those to learn what next year costs. The
 * current year starts open.
 */
export function AmortizationTable({ schedule, paymentsMade }: Props) {
  const { t } = useTranslation();
  const [openYears, setOpenYears] = useState(() => new Set([todayISO().slice(0, 4)]));

  const toggle = (year: string) =>
    setOpenYears((current) => {
      const next = new Set(current);
      if (!next.delete(year)) next.add(year);
      return next;
    });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-[var(--surface-light)] text-xs text-[var(--text-muted)]">
            <th className="px-3 py-2 text-start font-bold whitespace-nowrap">{t("common.date")}</th>
            <th className="px-3 py-2 text-center font-bold whitespace-nowrap">
              {t("liabilities.payment")}
            </th>
            <th className="px-3 py-2 text-center font-bold whitespace-nowrap">
              {t("liabilities.principalPortion")}
            </th>
            <th className="px-3 py-2 text-center font-bold whitespace-nowrap">
              {t("liabilities.interestPortion")}
            </th>
            <th className="px-3 py-2 text-center font-bold whitespace-nowrap">
              {t("liabilities.remainingBalance")}
            </th>
          </tr>
        </thead>
        <tbody>
          {scheduleByYear(schedule).map((row) => {
            const open = openYears.has(row.year);
            return (
              <Fragment key={row.year}>
                <tr className="border-b border-[var(--surface-light)]/50 font-semibold">
                  <td className="px-1 py-1 text-start whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggle(row.year)}
                      aria-expanded={open}
                      className="flex items-center gap-1.5 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--surface-light)]"
                    >
                      <ChevronDown
                        size={16}
                        className={`text-[var(--text-muted)] transition-transform ${open ? "rotate-180" : ""}`}
                      />
                      {row.year}
                    </button>
                  </td>
                  <td className={CELL}>{formatCurrency(row.payment)}</td>
                  <td className={CELL}>{formatCurrency(row.principal)}</td>
                  <td className={CELL}>{formatCurrency(row.interest)}</td>
                  <td className={CELL}>{formatCurrency(row.balance)}</td>
                </tr>
                {open &&
                  row.entries.map((entry) => (
                    <tr
                      key={entry.payment_number}
                      className={`border-b border-[var(--surface-light)]/50 bg-[var(--surface-base)] ${
                        entry.payment_number <= paymentsMade ? "text-[var(--text-muted)]" : ""
                      }`}
                    >
                      <td className="px-3 py-2 ps-10 text-start whitespace-nowrap">
                        <span dir="ltr">{formatDate(entry.date)}</span>
                      </td>
                      <td className={CELL}>{formatCurrency(entry.payment)}</td>
                      <td className={CELL}>{formatCurrency(entry.principal_portion)}</td>
                      <td className={CELL}>{formatCurrency(entry.interest_portion)}</td>
                      <td className={CELL}>{formatCurrency(entry.remaining_balance)}</td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

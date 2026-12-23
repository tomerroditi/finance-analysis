import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { formatMonthYearShort } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import type { UntrackedPayments } from "./debtSummary";

interface Props {
  payments: UntrackedPayments[];
  /** Opens the new-loan form on this tag. */
  onTrack: (tag: string) => void;
}

/** Loan payments already in the ledger whose loan the page knows nothing about. */
export function UntrackedLoans({ payments, onTrack }: Props) {
  const { t } = useTranslation();
  if (payments.length === 0) return null;

  return (
    <section
      data-testid="untracked-loans"
      className="rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-6"
    >
      <h2 className="text-base font-bold">{t("liabilities.untrackedTitle")}</h2>
      <p className="mt-1 text-sm text-[var(--text-muted)]">{t("liabilities.untrackedHint")}</p>
      <ul className="mt-3 divide-y divide-[var(--surface-light)]">
        {payments.map((entry) => (
          <li key={entry.tag} className="flex items-center justify-between gap-3 py-3 last:pb-0">
            <div className="min-w-0">
              <p className="font-semibold">
                <bdi>{entry.tag}</bdi>
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {t("liabilities.untrackedPaid", {
                  amount: formatCurrency(entry.total),
                  count: entry.months,
                  date: formatMonthYearShort(`${entry.lastMonth}-01`),
                })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onTrack(entry.tag)}
              aria-label={t("liabilities.trackLoanNamed", { name: entry.tag })}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--surface-light)] px-3 py-2 text-sm font-bold transition-colors hover:bg-[var(--surface-light)]"
            >
              <Plus size={16} /> {t("liabilities.trackLoan")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

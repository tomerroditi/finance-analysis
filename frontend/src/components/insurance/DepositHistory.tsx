import { useTranslation } from "react-i18next";
import { useScrollCap } from "../../hooks/useScrollCap";
import { formatDate } from "../../utils/dateFormatting";
import { formatChange, formatCurrency } from "../../utils/numberFormatting";
import { parseDepositMemo, type InsuranceTransaction } from "../../utils/insurancePolicy";

/**
 * A fund's deposits, newest first. Each is a date and an amount, with who paid
 * what beneath it — a list rather than a table, so a phone shows all of it
 * without scrolling sideways.
 */
export function DepositHistory({ transactions }: { transactions: InsuranceTransaction[] }) {
  const { t } = useTranslation();
  const [listRef, capped] = useScrollCap(320, transactions.length);

  if (transactions.length === 0) {
    return <p className="py-2 text-sm text-[var(--text-muted)]">{t("insurance.noDeposits")}</p>;
  }
  return (
    <div ref={listRef} className={capped ? "max-h-80 overflow-y-auto pe-2" : ""}>
      <ul className="divide-y divide-[var(--surface-light)]/50">
        {transactions.map((tx) => {
          const { employee, employer, compensation } = parseDepositMemo(tx.memo);
          const parts = [
            employee !== null && `${t("insurance.employee")} ${formatCurrency(employee)}`,
            employer !== null && `${t("insurance.employer")} ${formatCurrency(employer)}`,
            compensation !== null && `${t("insurance.compensation")} ${formatCurrency(compensation)}`,
          ].filter(Boolean);
          return (
            <li
              key={tx.unique_id}
              data-testid="insurance-deposit-row"
              className="flex items-baseline justify-between gap-4 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="text-[var(--text)]">{formatDate(new Date(tx.date))}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {parts.length > 0 ? parts.join(" · ") : <bdi>{tx.description}</bdi>}
                </p>
              </div>
              <span
                className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${tx.amount < 0 ? "text-rose-400" : "text-emerald-400"}`}
              >
                {formatChange(tx.amount, { compact: false })}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

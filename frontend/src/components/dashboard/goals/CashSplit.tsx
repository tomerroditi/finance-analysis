import { useTranslation } from "react-i18next";
import type { SavingsGoalFreeCash } from "../../../services/api";
import { formatCurrency, formatShortCurrency } from "../../../utils/numberFormatting";
import { PendingButton } from "../../common/PendingButton";
import { showsShekels } from "./goalState";

/**
 * Bank and cash as one bar: what the goals hold, and the free cash beside it.
 *
 * When more is set aside than there is, the part with no money behind it is
 * red, free cash is negative, and "Cover it" offers to take the difference
 * back from the lowest-priority goals first.
 */
export function CashSplit({
  pool,
  covering,
  onCover,
}: {
  pool: SavingsGoalFreeCash;
  covering: boolean;
  onCover: () => void;
}) {
  const { t } = useTranslation();
  const short = showsShekels(pool.shortfall);
  const backed = Math.min(pool.earmarked, Math.max(0, pool.liquid));
  const free = Math.max(0, pool.free_cash);
  const unbacked = short ? pool.earmarked - backed : 0;
  const total = backed + free + unbacked;

  const parts = [
    { key: "goals", amount: backed, color: "bg-[var(--primary)]" },
    { key: "free", amount: free, color: "bg-slate-500" },
    { key: "short", amount: unbacked, color: "bg-red-400" },
  ].filter((part) => showsShekels(part.amount));

  return (
    <div data-testid="goals-free-cash">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-[var(--surface-light)]">
        {parts.map((part) => (
          <div
            key={part.key}
            className={`h-2 rounded-full transition-all duration-500 ${part.color}`}
            style={{ width: `${(part.amount / total) * 100}%` }}
            data-testid={`cash-bar-${part.key}`}
          />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs md:text-sm">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]" aria-hidden />
          <span className="text-[var(--text-muted)]">{t("dashboard.goals.inGoals")}</span>
          <span data-testid="goals-earmarked-amount" title={formatCurrency(pool.earmarked)}>
            {formatShortCurrency(pool.earmarked)}
          </span>
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${short ? "bg-red-400" : "bg-slate-500"}`}
            aria-hidden
          />
          <span className="text-[var(--text-muted)]">{t("dashboard.goals.freeCash")}</span>
          <span
            className={`font-bold ${pool.free_cash < -0.5 ? "text-red-400" : ""}`}
            title={formatCurrency(pool.free_cash)}
            data-testid="goals-free-cash-amount"
          >
            {formatShortCurrency(pool.free_cash)}
          </span>
        </span>
      </div>
      {short && showsShekels(pool.earmarked) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs md:text-sm text-red-400">
            {t("dashboard.goals.shortfall", { amount: formatShortCurrency(pool.shortfall) })}
          </p>
          {pool.cover_plan.length > 0 && (
            <PendingButton
              pending={covering}
              onClick={onCover}
              className="flex items-center rounded-[10px] bg-red-500/15 px-3.5 py-2 text-xs md:text-sm font-semibold text-red-400 hover:bg-red-500/25 disabled:opacity-50 transition-colors"
              spinnerSize={14}
            >
              {t("dashboard.goals.coverIt")}
            </PendingButton>
          )}
        </div>
      )}
    </div>
  );
}

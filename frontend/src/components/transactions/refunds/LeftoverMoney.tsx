import { useState } from "react";
import { ChevronDown, Coins, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { RefundSource } from "../../../services/api";
import { formatRecentDate } from "../../../utils/dateFormatting";
import { formatCurrency } from "../../../utils/numberFormatting";
import { sourceKey } from "./refundMatching";

interface LeftoverMoneyProps {
  /** Every incoming transaction linked for only part of its amount. */
  leftovers: RefundSource[];
  onLink: (source: RefundSource) => void;
  onSetDismissed: (sources: RefundSource[], dismissed: boolean) => void;
}

/** A quiet action still has to read as something to press: a border and a fill. */
const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/30 font-medium text-[var(--text-default)] transition-colors hover:bg-[var(--surface-light)]/60";

/**
 * Refund money no purchase has claimed: the unlinked remainder of incoming
 * transactions that were linked for only part of their amount.
 *
 * Some of it pays back another purchase and is linked from here. Much of it
 * was never a refund — the rest of a salary, a reimbursement — and is
 * dismissed, one at a time or all at once. No verdict is final: dismissed
 * remainders fold away behind a count and can be restored.
 */
export function LeftoverMoney({ leftovers, onLink, onSetDismissed }: LeftoverMoneyProps) {
  const { t } = useTranslation();
  const [showDismissed, setShowDismissed] = useState(false);
  const active = leftovers.filter((source) => !source.leftover_dismissed);
  const dismissed = leftovers.filter((source) => !!source.leftover_dismissed);

  if (leftovers.length === 0) return null;

  const details = (source: RefundSource, muted: boolean) => (
    <div className="min-w-0 flex-1">
      <p className="flex items-baseline gap-2 text-sm">
        <span className={`shrink-0 font-semibold ${muted ? "text-[var(--text-muted)]" : "text-blue-400"}`}>
          {formatCurrency(source.available ?? 0)}
        </span>
        <span
          className={`truncate ${muted ? "text-[var(--text-muted)]" : "text-[var(--text-default)]"}`}
          dir="auto"
        >
          {source.description || t("transactions.refunds.refundTransaction")}
        </span>
      </p>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
        {[
          t("transactions.refunds.leftover.ofTotal", {
            amount: formatCurrency(source.transaction_amount ?? source.total_allocated),
          }),
          source.date ? formatRecentDate(source.date) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );

  const dismissedList = dismissed.length > 0 && (
    <>
      <button
        type="button"
        aria-expanded={showDismissed}
        onClick={() => setShowDismissed((value) => !value)}
        className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-start text-xs text-[var(--text-muted)] transition-colors hover:text-[var(--text-default)]"
      >
        <span>{t("transactions.refunds.leftover.dismissedCount", { count: dismissed.length })}</span>
        <span className="flex shrink-0 items-center gap-1">
          {showDismissed
            ? t("transactions.refunds.leftover.hideDismissed")
            : t("transactions.refunds.leftover.showDismissed")}
          <ChevronDown
            size={14}
            className={`transition-transform ${showDismissed ? "rotate-180" : ""}`}
          />
        </span>
      </button>
      {showDismissed && (
        <ul className="mt-2 space-y-2">
          {dismissed.map((source) => (
            <li
              key={sourceKey(source.refund_source, source.refund_transaction_id)}
              data-testid="refund-leftover-dismissed"
              className="flex items-center gap-2 rounded-xl bg-[var(--surface-light)]/20 p-3"
            >
              {details(source, true)}
              <button
                type="button"
                onClick={() => onSetDismissed([source], false)}
                className={`${SECONDARY_BUTTON} shrink-0 px-3 py-2 text-sm`}
              >
                <RotateCcw size={14} className="shrink-0" />
                {t("transactions.refunds.leftover.restore")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  // Nothing left to decide: only the folded-away verdicts remain, as one quiet line.
  if (active.length === 0) {
    return (
      <section
        aria-label={t("transactions.refunds.leftover.title")}
        className="w-full rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] px-4 py-2"
      >
        {dismissedList}
      </section>
    );
  }

  return (
    <section
      aria-label={t("transactions.refunds.leftover.title")}
      className="w-full rounded-2xl border border-blue-500/40 bg-blue-500/10 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-[var(--text-default)]">
          <Coins size={16} className="shrink-0 text-blue-400" />
          {t("transactions.refunds.leftover.title")}
        </p>
        {active.length > 1 && (
          <button
            type="button"
            onClick={() => onSetDismissed(active, true)}
            className={`${SECONDARY_BUTTON} -my-1 shrink-0 px-2.5 py-1.5 text-xs`}
          >
            <X size={13} className="shrink-0" />
            {t("transactions.refunds.leftover.dismissAll")}
          </button>
        )}
      </div>
      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
        {t("transactions.refunds.leftover.hint")}
      </p>
      <ul className="mt-3 space-y-2">
        {active.map((source) => (
          <li
            key={sourceKey(source.refund_source, source.refund_transaction_id)}
            data-testid="refund-leftover-item"
            className="flex flex-col gap-2 rounded-xl bg-[var(--surface)] p-3 sm:flex-row sm:items-center"
          >
            {details(source, false)}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onLink(source)}
                className="flex-1 whitespace-nowrap rounded-lg border border-blue-500/30 bg-blue-500/15 px-3.5 py-2 text-sm font-medium text-blue-400 transition-colors hover:bg-blue-500/25 sm:flex-none"
              >
                {t("transactions.refunds.leftover.link")}
              </button>
              <button
                type="button"
                onClick={() => onSetDismissed([source], true)}
                className={`${SECONDARY_BUTTON} flex-1 px-3 py-2 text-sm sm:flex-none`}
              >
                <X size={14} className="shrink-0" />
                {t("transactions.refunds.leftover.dismiss")}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {dismissed.length > 0 && (
        <div className="mt-3 border-t border-blue-500/20 pt-2">{dismissedList}</div>
      )}
    </section>
  );
}

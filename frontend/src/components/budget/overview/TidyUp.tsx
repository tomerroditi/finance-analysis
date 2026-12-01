import React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ChevronLeft, ChevronRight, HelpCircle, Undo2, Wallet } from "lucide-react";
import { formatCurrency } from "../../../utils/numberFormatting";

interface TidyUpProps {
  /** Spend no rule claimed, and how many rows it is. */
  unbudgetedAmount: number;
  unbudgetedCount: number;
  /** Rows with no category at all — left out of the budget entirely. */
  uncategorizedCount: number;
  uncategorizedAmount: number;
  /** Refunds still expected back. */
  refundsAmount: number;
  refundsCount: number;
  /** Open the Monthly tab on the viewed month. */
  onOpenMonthly: () => void;
}

/**
 * The month's unfinished bookkeeping, each item a way to the place it is fixed.
 *
 * Only what actually needs doing is listed, and the whole card steps aside
 * when nothing does — four tiles of zeros used to take the same room as four
 * real chores.
 */
export const TidyUp: React.FC<TidyUpProps> = ({
  unbudgetedAmount,
  unbudgetedCount,
  uncategorizedCount,
  uncategorizedAmount,
  refundsAmount,
  refundsCount,
  onOpenMonthly,
}) => {
  const { t, i18n } = useTranslation();
  const Chevron = i18n.language === "he" ? ChevronLeft : ChevronRight;

  const rowClass =
    "group flex items-center gap-3 px-3 py-2.5 rounded-xl border border-[var(--surface-light)] text-start hover:bg-[var(--surface-light)]/40 transition-colors";

  const body = (
    Icon: typeof Wallet,
    figure: string,
    title: string,
    hint: string,
    warn: boolean,
  ) => (
    <>
      <span className="inline-flex p-1.5 rounded-lg bg-[var(--surface-light)]/60 text-[var(--text-muted)] shrink-0">
        <Icon size={16} />
      </span>
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="text-sm font-semibold text-pretty">{title}</span>
        <span className="text-[11px] text-[var(--text-muted)] text-pretty">{hint}</span>
      </span>
      <span className={`text-[13px] font-mono font-bold shrink-0 ${warn ? "text-amber-400" : ""}`}>
        {figure}
      </span>
      <Chevron
        size={16}
        className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--text-default)] transition-colors"
      />
    </>
  );

  const rows: React.ReactNode[] = [];
  if (uncategorizedCount > 0) {
    rows.push(
      <Link
        key="uncategorized"
        to="/transactions?untagged=1"
        data-testid="overview-tidy-uncategorized"
        className={rowClass}
      >
        {body(
          HelpCircle,
          formatCurrency(uncategorizedAmount),
          t("budget.overview.uncategorizedCount", { count: uncategorizedCount }),
          t("budget.overview.uncategorizedHint"),
          true,
        )}
      </Link>,
    );
  }
  if (unbudgetedAmount > 0) {
    rows.push(
      <button
        key="unbudgeted"
        type="button"
        onClick={onOpenMonthly}
        data-testid="overview-tidy-unbudgeted"
        className={rowClass}
      >
        {body(
          Wallet,
          formatCurrency(unbudgetedAmount),
          t("budget.overview.unbudgetedSpend"),
          t("budget.overview.unbudgetedHint", { count: unbudgetedCount }),
          true,
        )}
      </button>,
    );
  }
  if (refundsCount > 0) {
    rows.push(
      <button
        key="refunds"
        type="button"
        onClick={onOpenMonthly}
        data-testid="overview-tidy-refunds"
        className={rowClass}
      >
        {body(
          Undo2,
          formatCurrency(refundsAmount),
          t("budget.pendingRefunds"),
          t("budget.overview.expectedBackCount", { count: refundsCount }),
          false,
        )}
      </button>,
    );
  }

  if (rows.length === 0) return null;

  return (
    <div
      data-testid="overview-tidy-up"
      className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3 h-full"
    >
      <p className="font-bold text-sm md:text-base">{t("budget.overview.tidyUp")}</p>
      <div className="flex flex-col gap-1.5">{rows}</div>
    </div>
  );
};

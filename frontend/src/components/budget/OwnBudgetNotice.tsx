import React from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { budgetApi } from "../../services/api";
import { useConfirm } from "../../context/DialogContext";
import { formatMonthYear } from "../../utils/dateFormatting";
import { PendingButton } from "../common/PendingButton";
import { monthlyRulePlan } from "./budgetPlans";

interface OwnBudgetNoticeProps {
  year: number;
  /** The viewed month, 1–12. */
  month: number;
}

/**
 * Shown on a future month the user edited: it kept its own budget, so changes
 * to the month before no longer reach it. The button makes it follow again,
 * which replaces its rules — hence the confirmation.
 */
export const OwnBudgetNotice: React.FC<OwnBudgetNoticeProps> = ({ year, month }) => {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const previous = formatMonthYear(new Date(year, month - 2));

  const follow = useMutation({
    mutationFn: (target: { year: number; month: number }) =>
      budgetApi.copyPreviousMonth(target.year, target.month),
    onMutate: (target) => ({ refresh: monthlyRulePlan(target.year, target.month) }),
  });

  const handleFollow = async () => {
    const ok = await confirm({
      title: t("budget.ownBudget.follow", { month: previous }),
      message: t("budget.ownBudget.confirm", { month: previous }),
      confirmLabel: t("budget.ownBudget.confirmLabel"),
    });
    if (ok) follow.mutate({ year, month });
  };

  return (
    <div
      data-testid="own-budget-notice"
      className="w-full flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] px-3 py-2.5 text-xs md:text-sm"
    >
      <span className="min-w-0 text-[var(--text-muted)]" dir="auto">
        {t("budget.ownBudget.notice", { month: previous })}
      </span>
      <PendingButton
        pending={follow.isPending}
        onClick={handleFollow}
        icon={<Link2 size={14} aria-hidden="true" />}
        className="shrink-0 rounded-lg border border-[var(--surface-light)] px-3 py-1.5 font-medium text-[var(--primary-text)] hover:bg-[var(--surface-light)] transition-colors"
      >
        {t("budget.ownBudget.follow", { month: previous })}
      </PendingButton>
    </div>
  );
};

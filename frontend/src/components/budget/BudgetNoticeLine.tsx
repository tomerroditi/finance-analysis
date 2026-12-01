import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, X } from "lucide-react";
import { budgetApi, type CategoryConflict } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";

const DISMISSED_KEY = "fad_budget_conflicts_dismissed";

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

/**
 * The category-conflict warning, in one dismissible line.
 *
 * It used to be a collapsed chip that only restated the names and had to be
 * expanded before it could be dismissed. Now the sentence itself is the line
 * and its dismiss button is always there. A dismissal is remembered for the
 * exact set of conflicting categories, so a new conflict shows again.
 *
 * The auto-copy notice is not here: it is a one-time toast raised when the
 * copy happens (`useRulesCopiedToast`).
 *
 * Over-budget alerts are deliberately NOT here either. Every rule row already
 * carries a red dot, its own over-by figure and a >100% percentage; the bell
 * in the app shell (BudgetAlertsPopup) is the cross-page surface for them.
 */
export const BudgetNoticeLine: React.FC = () => {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);

  const { data: conflicts } = useQuery({
    queryKey: qk.budget.categoryConflicts(),
    queryFn: () =>
      budgetApi.getCategoryConflicts().then((r) => r.data.conflicts as CategoryConflict[]),
  });

  const names = (conflicts ?? []).map((c) => c.category).join(", ");
  if (!names || dismissed === names) return null;

  const dismiss = () => {
    setDismissed(names);
    try {
      localStorage.setItem(DISMISSED_KEY, names);
    } catch {
      // Private mode: the dismissal lasts for this visit only.
    }
  };

  return (
    <div
      data-testid="budget-notice-line"
      className="w-full flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs md:text-sm"
    >
      <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-400" aria-hidden />
      <span className="flex-1 min-w-0" dir="auto">
        {t("budget.categoryConflict.banner", { names })}
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("common.dismiss")}
        className="shrink-0 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-default)]"
      >
        <X size={16} />
      </button>
    </div>
  );
};

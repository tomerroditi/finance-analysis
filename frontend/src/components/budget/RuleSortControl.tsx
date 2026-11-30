import { useTranslation } from "react-i18next";
import { SORT_MODES, type RuleSortMode } from "./ruleSort";

interface RuleSortControlProps {
  value: RuleSortMode;
  onChange: (mode: RuleSortMode) => void;
}

export function RuleSortControl({ value, onChange }: RuleSortControlProps) {
  const { t } = useTranslation();
  // A card spanning the ledger's width, like the rows under it: the label
  // sits inside it and the options share what is left, so the row has no
  // stray gap beside a control parked at one end (frontend_pitfalls.md →
  // "Cards Fill Their Row").
  return (
    <div
      className="w-full flex items-center gap-2 rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] shadow-sm p-1 ps-3"
      role="group"
      aria-label={t("budget.sort.label")}
      data-testid="rule-sort"
    >
      <span className="shrink-0 text-[10px] sm:text-xs text-[var(--text-muted)] uppercase tracking-wide">
        {t("budget.sort.label")}
      </span>
      <div className="flex flex-1 min-w-0 gap-1">
        {SORT_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value === mode}
            onClick={() => onChange(mode)}
            className={`flex-1 min-w-0 px-2 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
              value === mode
                ? "bg-[var(--surface-light)] text-[var(--text-default)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-default)] hover:bg-[var(--surface-light)]/40"
            }`}
          >
            {t(`budget.sort.${mode}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

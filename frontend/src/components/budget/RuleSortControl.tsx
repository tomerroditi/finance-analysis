import { useTranslation } from "react-i18next";
import { SORT_MODES, type RuleSortMode } from "./ruleSort";

interface RuleSortControlProps {
  value: RuleSortMode;
  onChange: (mode: RuleSortMode) => void;
}

export function RuleSortControl({ value, onChange }: RuleSortControlProps) {
  const { t } = useTranslation();
  return (
    <div
      className="flex items-center justify-end gap-2 px-1"
      role="group"
      aria-label={t("budget.sort.label")}
      data-testid="rule-sort"
    >
      <span className="text-[10px] sm:text-xs text-[var(--text-muted)] uppercase tracking-wide">
        {t("budget.sort.label")}
      </span>
      <div className="flex rounded-lg bg-[var(--surface)] border border-[var(--surface-light)] p-0.5">
        {SORT_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value === mode}
            onClick={() => onChange(mode)}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              value === mode
                ? "bg-[var(--surface-light)] text-[var(--text-default)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-default)]"
            }`}
          >
            {t(`budget.sort.${mode}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

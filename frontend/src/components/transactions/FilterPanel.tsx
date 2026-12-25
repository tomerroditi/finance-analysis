import React, { useId } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MultiSelect } from "../common/MultiSelect";
import type {
  AmountDirection,
  TransactionFilterState,
  FilterOptions,
} from "../../hooks/useTransactionFilters";

const DIRECTIONS: AmountDirection[] = ["all", "expense", "income"];

interface FilterPanelProps {
  filters: TransactionFilterState;
  options: FilterOptions;
  onFilterChange: (updates: Partial<TransactionFilterState>) => void;
  onReset: () => void;
  activeFilterCount: number;
  compact?: boolean;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  filters,
  options,
  onFilterChange,
  onReset,
  activeFilterCount,
  compact = false,
}) => {
  const { t } = useTranslation();
  const fieldId = useId();
  return (
    <div
      className={`w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl animate-in slide-in-from-top-2 fade-in duration-200 ${compact ? "p-3" : "p-4"}`}
    >
      <div className="flex items-center justify-between mb-3">
        <h3 className="type-label text-[var(--text-muted)]">
          {t("transactions.filters.advancedFilters")}
        </h3>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="text-xs text-red-400 hover:text-red-300 transition-colors flex items-center gap-1"
          >
            <X size={12} /> {t("transactions.filters.clearAll")}
          </button>
        )}
      </div>

      <div
        className={`grid ${compact ? "grid-cols-1 sm:grid-cols-2 gap-3" : "grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 md:gap-4"}`}
      >
        {/* Account Multi-Select */}
        <div>
          <label id={`${fieldId}-account-label`} htmlFor={`${fieldId}-account`} className="type-label text-[var(--text-muted)] mb-1.5 block">
            {t("common.account")}
          </label>
          <MultiSelect
            id={`${fieldId}-account`}
            options={options.accounts}
            selected={filters.selectedAccounts}
            onChange={(v) => onFilterChange({ selectedAccounts: v })}
            placeholder={t("transactions.filters.allAccounts")}
          />
        </div>

        {/* Category Multi-Select */}
        <div>
          <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label text-[var(--text-muted)] mb-1.5 block">
            {t("common.category")}
          </label>
          <MultiSelect
            id={`${fieldId}-category`}
            options={options.categories}
            selected={filters.selectedCategories}
            onChange={(v) => onFilterChange({ selectedCategories: v })}
            placeholder={t("transactions.filters.allCategories")}
          />
        </div>

        {/* Tag Multi-Select */}
        <div>
          <label id={`${fieldId}-tag-label`} htmlFor={`${fieldId}-tag`} className="type-label text-[var(--text-muted)] mb-1.5 block">
            {t("common.tag")}
          </label>
          <MultiSelect
            id={`${fieldId}-tag`}
            options={options.tags}
            selected={filters.selectedTags}
            onChange={(v) => onFilterChange({ selectedTags: v })}
            placeholder={t("transactions.filters.allTags")}
          />
        </div>

        {/* Amount: which side of zero, then how large */}
        <div>
          <p className="type-label text-[var(--text-muted)] mb-1.5 block">
            {t("transactions.filters.amountRange")}
          </p>
          <div
            role="group"
            aria-label={t("transactions.filters.direction")}
            data-testid="filter-direction"
            className="mb-2 flex gap-1 rounded-lg bg-[var(--surface-light)] p-0.5"
          >
            {DIRECTIONS.map((direction) => (
              <button
                key={direction}
                type="button"
                aria-pressed={filters.direction === direction}
                onClick={() => onFilterChange({ direction })}
                className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-1 text-xs font-semibold transition-colors ${
                  filters.direction === direction
                    ? "bg-[var(--surface)] text-[var(--primary-text)] shadow-sm"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {t(`transactions.filters.direction_${direction}`)}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="number"
              min={0}
              inputMode="decimal"
              aria-label={`${t("transactions.filters.amountRange")} · ${t("ruleBuilder.min")}`}
              placeholder={t("ruleBuilder.min")}
              value={filters.amountMin ?? ""}
              onChange={(e) =>
                onFilterChange({
                  amountMin: e.target.value ? Number(e.target.value) : null,
                })
              }
              className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-[var(--surface)] border border-[var(--surface-light)] rounded-lg focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] outline-none text-[var(--text-default)] placeholder:text-[var(--text-muted)]"
            />
            <input
              type="number"
              min={0}
              inputMode="decimal"
              aria-label={`${t("transactions.filters.amountRange")} · ${t("ruleBuilder.max")}`}
              placeholder={t("ruleBuilder.max")}
              value={filters.amountMax ?? ""}
              onChange={(e) =>
                onFilterChange({
                  amountMax: e.target.value ? Number(e.target.value) : null,
                })
              }
              className="w-full min-w-0 px-2.5 py-1.5 text-xs bg-[var(--surface)] border border-[var(--surface-light)] rounded-lg focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] outline-none text-[var(--text-default)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        {/* Date Range */}
        <div className="min-w-0">
          <p className="type-label text-[var(--text-muted)] mb-1.5 block">
            {t("transactions.filters.dateRange")}
          </p>
          <div className="flex gap-2">
            <input
              type="date"
              aria-label={t("transactions.filters.dateFrom")}
              value={filters.dateStart ?? ""}
              onChange={(e) =>
                onFilterChange({
                  dateStart: e.target.value || null,
                })
              }
              className="w-full min-w-0 px-2 py-1.5 text-xs bg-[var(--surface)] border border-[var(--surface-light)] rounded-lg focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] outline-none text-[var(--text-default)]"
            />
            <input
              type="date"
              aria-label={t("transactions.filters.dateTo")}
              value={filters.dateEnd ?? ""}
              onChange={(e) =>
                onFilterChange({
                  dateEnd: e.target.value || null,
                })
              }
              className="w-full min-w-0 px-2 py-1.5 text-xs bg-[var(--surface)] border border-[var(--surface-light)] rounded-lg focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] outline-none text-[var(--text-default)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

import { useState, useEffect, useId } from "react";
import { useTranslation } from "react-i18next";
import { useCategories } from "../../hooks/useCategories";
import { SelectDropdown } from "../common/SelectDropdown";
import { useCategoryTagCreate } from "../../hooks/useCategoryTagCreate";
import { Modal } from "../common/Modal";
import { PendingButton } from "../common/PendingButton";
import { TOTAL_BUDGET } from "../budget/monthTransactions";

interface BudgetRuleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (rule: object) => void;
  initialData?: { id: number; name: string; amount: number; category: string; tags?: string | string[] } | null;
  selectedYear: number;
  selectedMonth: number;
}

export function BudgetRuleModal({
  isOpen,
  onClose,
  onSave,
  initialData,
  selectedYear,
  selectedMonth,
}: BudgetRuleModalProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const { createCategory } = useCategoryTagCreate();
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mounted closed beside every budget view, so only fetched once opened.
  const { data: categoriesMap } = useCategories({ enabled: isOpen });

  const categories = categoriesMap ? Object.keys(categoriesMap) : [];
  const availableTags =
    category && categoriesMap && (categoriesMap as Record<string, string[]>)[category]
      ? (categoriesMap as Record<string, string[]>)[category]
      : [];

  useEffect(() => {
    if (isOpen) {
      setError(null);
      if (initialData) {
        setName(initialData.name);
        setAmount(initialData.amount.toString());
        setCategory(initialData.category);

        // Handle tags as array or string
        let parsedTags: string[] = [];
        if (Array.isArray(initialData.tags)) {
          parsedTags = initialData.tags;
        } else if (typeof initialData.tags === "string") {
          parsedTags = initialData.tags
            .split(";")
            .map((tagName: string) => tagName.trim())
            .filter((tagName: string) => tagName !== "");
        }
        setSelectedTags(parsedTags);
      } else {
        // New rule defaults
        setName("");
        setAmount("");
        setCategory("");
        setSelectedTags([]);
      }
    }
  }, [isOpen, initialData]);

  const handleTagToggle = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((tagName) => tagName !== tag) : [...prev, tag],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await onSave({
        name,
        amount: parseFloat(amount),
        category,
        tags: selectedTags, // Send as array, budget_service handles conversion
        year: selectedYear === 0 ? null : selectedYear,
        month: selectedMonth === 0 ? null : selectedMonth,
      });
      onClose();
    } catch (err) {
      console.error("Failed to save budget rule", err);
      setError(
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ??
          t("budget.categoryConflict.saveFailed"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const isProjectRule = selectedYear === 0;
  // The month's cap has no real category or tags — only its name and amount
  // are the user's to change.
  const isTotalBudgetRule = !!initialData && initialData.category === TOTAL_BUDGET;

  const modalTitle = initialData
    ? isTotalBudgetRule
      ? t("budget.editTotalBudget")
      : isProjectRule
      ? `${t("modals.budgetRule.editRule")}: ${category} - ${Array.isArray(initialData.tags) ? initialData.tags.join(", ") : initialData.tags}`
      : t("modals.budgetRule.editRule")
    : t("modals.budgetRule.addRule");

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      titleId="budget-rule-modal-title"
    >
        <form onSubmit={handleSubmit} className="p-4 md:p-6 space-y-4 overflow-y-auto">
          <div>
            <label htmlFor={`${fieldId}-rule-name`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("modals.budgetRule.ruleName")}
            </label>
            <input
              id={`${fieldId}-rule-name`}
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("modals.budgetRule.ruleNamePlaceholder")}
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-50"
              disabled={isProjectRule && !!initialData}
            />
          </div>

          <div>
            <label htmlFor={`${fieldId}-amount`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("common.amount")} (ILS)
            </label>
            <input
              id={`${fieldId}-amount`}
              type="number"
              required
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
            />
          </div>

          {!isTotalBudgetRule && (
          <>
          <div>
            <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("common.category")}
            </label>
            <SelectDropdown
              id={`${fieldId}-category`}
              options={categories.map((c: string) => ({ label: c, value: c }))}
              value={category}
              onChange={(val) => {
                setCategory(val);
                if (categoriesMap && (categoriesMap as Record<string, string[]>)[val]) {
                  setSelectedTags((categoriesMap as Record<string, string[]>)[val]);
                } else {
                  setSelectedTags([]);
                }
              }}
              placeholder={t("modals.transactionForm.selectCategory")}
              required
              disabled={isProjectRule && !!initialData}
              onCreateNew={async (name) => {
                const formatted = await createCategory(name);
                setCategory(formatted);
                setSelectedTags([]);
              }}
            />
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <span className="type-label block text-[var(--text-muted)]">
                {t("modals.budgetRule.tags")}
              </span>
              {availableTags.length > 0 && !isProjectRule && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedTags.length === availableTags.length) {
                      setSelectedTags([]);
                    } else {
                      setSelectedTags([...(availableTags as string[])]);
                    }
                  }}
                  className="text-xs text-[var(--primary-text)] hover:underline font-medium"
                >
                  {selectedTags.length === availableTags.length
                    ? t("modals.budgetRule.deselectAll")
                    : t("modals.budgetRule.selectAll")}
                </button>
              )}
            </div>
            {isProjectRule && !!initialData ? (
              <input
                type="text"
                value={selectedTags.join(", ")}
                aria-label={t("modals.budgetRule.tags")}
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none font-medium disabled:opacity-50"
                disabled
              />
            ) : (
              <div className="bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl overflow-hidden">
              <div className="p-3 max-h-48 overflow-y-auto space-y-2">
                {availableTags.length > 0 ? (
                  <div role="group" aria-label={t("modals.budgetRule.tags")} className="flex flex-wrap gap-2">
                    {(availableTags as string[]).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={selectedTags.includes(tag)}
                        onClick={() => handleTagToggle(tag)}
                        className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                          selectedTags.includes(tag)
                            ? "bg-[var(--primary-solid)] text-white shadow-sm"
                            : "bg-[var(--surface-light)] text-[var(--text-muted)] hover:bg-[var(--surface-base)] border border-transparent hover:border-[var(--surface-light)]"
                        }`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[var(--text-muted)] italic">
                    {category
                      ? t("modals.budgetRule.noTagsForCategory")
                      : t("modals.budgetRule.selectCategoryFirst")}
                  </p>
                )}
              </div>
              </div>
            )}
          </div>
          </>
          )}

          {error && (
            <p className="text-xs text-[var(--danger)] mt-2" dir="auto">
              {error}
            </p>
          )}

          <div className="pt-4 flex gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 font-bold text-[var(--text-muted)] hover:text-white transition-colors"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={isSubmitting}
              type="submit"
              className="flex-1 py-3 bg-[var(--primary-solid)] text-white font-bold rounded-xl hover:bg-[var(--primary-solid-hover)] transition-all shadow-lg shadow-[var(--primary)]/20 disabled:opacity-50"
            >
              {isSubmitting ? t("modals.budgetRule.saving") : t("modals.budgetRule.saveRule")}
            </PendingButton>
          </div>
        </form>
    </Modal>
  );
}

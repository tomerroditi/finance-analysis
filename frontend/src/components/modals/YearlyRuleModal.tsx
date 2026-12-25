import type React from "react";
import { useEffect, useState, useId } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Modal } from "../common/Modal";
import { MultiSelect } from "../common/MultiSelect";
import { SelectDropdown } from "../common/SelectDropdown";
import { useCategories } from "../../hooks/useCategories";
import { budgetApi, type YearlyAnalysis } from "../../services/api";
import { yearlyRulePlan } from "../budget/budgetPlans";
import { PendingButton } from "../common/PendingButton";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  year: number;
  editRule: YearlyAnalysis["rules"][number]["rule"] | null;
}

/**
 * Create/edit modal for yearly budget rules. Stages name/category/tags/amount
 * locally and commits once on Save. Tags are selected via MultiSelect and
 * scoped to the staged category. A 400 conflict from the backend (a tag
 * already used by the monthly budget for this year) is surfaced inline
 * under the Tags field.
 */
export const YearlyRuleModal: React.FC<Props> = ({ isOpen, onClose, year, editRule }) => {
  const { t } = useTranslation();
  const fieldId = useId();
  // Mounted closed beside every yearly view, so only fetched once opened.
  const { data: categoriesMap } = useCategories({ enabled: isOpen });

  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      // Re-seed the staged form fields (and clear any stale conflict error)
      // from `editRule` every time the modal opens — this is the "stage
      // locally, commit on Done" pattern, not a derived-state loop: deps
      // are `isOpen`/`editRule`, and the writes only happen on the
      // open transition. Matches the SelectDropdown precedent for
      // resetting local state when a modal/panel opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(editRule?.name ?? "");
      setCategory(editRule?.category ?? "");
      setTags(editRule?.tags ?? []);
      setAmount(editRule ? String(editRule.amount) : "");
      setError(null);
    }
  }, [isOpen, editRule]);

  const categories = categoriesMap ? Object.keys(categoriesMap) : [];
  const tagOptions = category && categoriesMap ? (categoriesMap[category] ?? []) : [];

  const mutation = useMutation({
    // `await` both branches rather than returning the axios promise: axios
    // threads the request-body type through `AxiosResponse<T, D>`, and
    // update/create send different bodies, so returning the ternary gives a
    // union of two `AxiosResponse` types that `MutationFunction` rejects.
    // Nothing here reads the response, so collapse it to `Promise<void>`.
    mutationFn: async () => {
      if (editRule) {
        await budgetApi.updateYearlyRule(editRule.id, {
          name,
          amount: Number(amount),
          category,
          tags,
        });
      } else {
        await budgetApi.createYearlyRule({
          name,
          amount: Number(amount),
          category,
          tags,
          year,
        });
      }
    },
    // This year's tab and the Overview refetch first, along the plan.
    onMutate: () => ({ refresh: yearlyRulePlan(year) }),
    onSuccess: () => onClose(),
    onError: (err: unknown) => {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ??
        t("budget.yearly.saveFailed");
      setError(detail);
    },
  });

  const canSave = !!name && !!category && tags.length > 0 && !!amount;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editRule ? t("budget.yearly.editTitle") : t("budget.yearly.addTitle")}
      maxWidth="md"
    >
      <div className="p-4 md:p-6 space-y-4 overflow-y-auto">
        <div>
          <label htmlFor={`${fieldId}-name`} className="type-label block text-[var(--text-muted)] mb-1.5">
            {t("budget.yearly.nameLabel")}
          </label>
          <input
            id={`${fieldId}-name`}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("budget.yearly.namePlaceholder")}
            className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("budget.yearly.categoryLabel")}
            </label>
            <SelectDropdown
              id={`${fieldId}-category`}
              value={category}
              onChange={(v) => {
                setCategory(v);
                setTags([]);
              }}
              options={categories.map((c) => ({ label: c, value: c }))}
              placeholder={t("budget.yearly.categoryPlaceholder")}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-amount`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("budget.yearly.amountLabel")}
            </label>
            <input
              id={`${fieldId}-amount`}
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={t("budget.yearly.amountPlaceholder")}
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
            />
          </div>
        </div>

        <div>
          <label id={`${fieldId}-tags-label`} htmlFor={`${fieldId}-tags`} className="type-label block text-[var(--text-muted)] mb-1.5">
            {t("budget.yearly.tagsLabel")}
          </label>
          {/* An envelope usually covers a whole category (every "Vacations"
              tag), so picking the tags one by one is the common case, not the
              exception — hence the select-all row. The monthly rule modal
              has had the same control for as long as it has had tags. */}
          <MultiSelect
            id={`${fieldId}-tags`}
            options={tagOptions}
            selected={tags}
            onChange={(selected) => {
              setTags(selected);
              setError(null);
            }}
            placeholder={t("budget.yearly.tagsPlaceholder")}
            showSelectAll
          />
          {error && (
            <p className="text-xs text-red-400 mt-2" dir="auto">
              {error}
            </p>
          )}
        </div>

        <div className="pt-4 flex gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 font-bold text-[var(--text-muted)] hover:text-white transition-colors"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            pending={mutation.isPending}
            type="button"
            onClick={() => {
              setError(null);
              mutation.mutate();
            }}
            disabled={!canSave}
            className="flex-1 py-3 bg-[var(--primary-solid)] text-white font-bold rounded-xl hover:bg-[var(--primary-solid-hover)] transition-all shadow-lg shadow-[var(--primary)]/20 disabled:opacity-50"
          >
            {t("common.save")}
          </PendingButton>
        </div>
      </div>
    </Modal>
  );
};

import React, { useState, useEffect, useId } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { budgetApi } from "../../services/api";
import { SelectDropdown } from "../common/SelectDropdown";
import { Modal } from "../common/Modal";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { PendingButton } from "../common/PendingButton";
import { NumberInput } from "../common/NumberInput";

interface ProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: { category: string; total_budget: number }) => void;
  initialData?: { category: string; total_budget: number } | null;
  isEdit?: boolean;
  /** The submitted write is out: the dialog stays open, its button busy, until the host closes it on success. */
  isSaving?: boolean;
}

export const ProjectModal: React.FC<ProjectModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  isEdit = false,
  isSaving = false,
}) => {
  const { t } = useTranslation();
  const fieldId = useId();
  const qk = useQueryKeys();
  const [category, setCategory] = useState("");
  const [totalBudget, setTotalBudget] = useState<number>(0);

  const { data: availableCategories = [], isPending: isCategoriesLoading } = useQuery({
    queryKey: qk.budget.availableProjects(),
    queryFn: () => budgetApi.getAvailableProjects().then((res) => res.data),
    enabled: isOpen && !isEdit,
  });

  // Filled once per opening: the host derives `initialData` afresh on every
  // render, and a refetch while the dialog is up must not reset what was typed.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setCategory(initialData?.category ?? "");
      setTotalBudget(initialData?.total_budget ?? 0);
    }
  }

  // Auto-select first available category when list loads and not in edit mode
  useEffect(() => {
    if (!isEdit && !category && availableCategories.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCategory(availableCategories[0]);
    }
  }, [availableCategories, category, isEdit]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!category) return;
    onSubmit({ category, total_budget: Number(totalBudget) });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? `${t("modals.project.editProject")}: ${category} - ${t("common.total")}` : t("modals.project.newProject")}
      titleId="project-modal-title"
    >
        <form onSubmit={handleSubmit} className="p-4 md:p-6 space-y-4">
          <div>
            <label id={`${fieldId}-project-name-label`} htmlFor={`${fieldId}-project-name`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("modals.project.projectName")} ({t("common.category")})
            </label>
            {isEdit ? (
              <input
                id={`${fieldId}-project-name`}
                type="text"
                value={category}
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-50"
                required
                disabled
              />
            ) : (
              <SelectDropdown
                id={`${fieldId}-project-name`}
                options={availableCategories.map((cat: string) => ({ label: cat, value: cat }))}
                value={category}
                onChange={(val) => setCategory(val)}
                placeholder={t("modals.transactionForm.selectCategory")}
                required
              />
            )}
            {!isEdit && !isCategoriesLoading && availableCategories.length === 0 && (
              <p className="mt-1 text-xs text-amber-500">
                {t("modals.project.noCategoriesAvailable")}
              </p>
            )}
          </div>
          <div>
            <label htmlFor={`${fieldId}-total-budget`} className="type-label block text-[var(--text-muted)] mb-1.5">
              {t("budget.totalBudget")}
            </label>
            <NumberInput
              id={`${fieldId}-total-budget`}
              step="0.01"
              value={totalBudget}
              onValueChange={setTotalBudget}
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
              required
            />
          </div>
          <div className="pt-4 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 font-bold text-[var(--text-muted)] hover:text-[var(--text-default)] transition-colors"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={isSaving}
              type="submit"
              className="flex-1 py-3 bg-[var(--primary-solid)] text-white font-bold rounded-xl hover:bg-[var(--primary-solid-hover)] transition-all shadow-lg shadow-[var(--primary)]/20 disabled:opacity-50"
            >
              {isEdit ? t("modals.project.update") : t("modals.project.create")}
            </PendingButton>
          </div>
        </form>
    </Modal>
  );
};

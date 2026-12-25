import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "../common/Modal";
import { SelectDropdown } from "../common/SelectDropdown";
import type { CurrentRates } from "../../services/api";
import { LOAN_TYPES, hasRateTerms } from "./loanTypes";
import { LoanRateFields, type LoanRateForm } from "./LoanRateFields";
import { PendingButton } from "../common/PendingButton";

export interface EditLiabilityForm extends LoanRateForm {
  id: number | null;
  name: string;
  lender: string;
  notes: string;
}

interface Props {
  form: EditLiabilityForm;
  setForm: React.Dispatch<React.SetStateAction<EditLiabilityForm>>;
  onClose: () => void;
  currentRates?: CurrentRates | null;
  isPending: boolean;
  onSubmit: () => void;
}

/** "Edit Liability" modal: name / lender / loan type and rate / notes. */
export function LiabilityEditModal({
  form,
  setForm,
  onClose,
  currentRates,
  isPending,
  onSubmit,
}: Props) {
  const { t } = useTranslation();
  const fieldId = useId();

  return (
    <Modal
      isOpen={form.id != null}
      onClose={onClose}
      title={t("liabilities.editLiability")}
      maxWidth="md"
    >
      <div className="p-4 md:p-6 overflow-y-auto">
        <div className="space-y-4">
          <div>
            <label htmlFor={`${fieldId}-name`} className="type-label block text-[var(--text-muted)] mb-2">
              {t("liabilities.name")}
            </label>
            <input
              id={`${fieldId}-name`}
              type="text"
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-lender`} className="type-label block text-[var(--text-muted)] mb-2">
              {t("liabilities.lender")}
            </label>
            <input
              id={`${fieldId}-lender`}
              type="text"
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
              value={form.lender}
              onChange={(e) => setForm({ ...form, lender: e.target.value })}
            />
          </div>
          <div>
            <label id={`${fieldId}-loan-type-label`} htmlFor={`${fieldId}-loan-type`} className="type-label block text-[var(--text-muted)] mb-2">
              {t("liabilities.loanType")}
            </label>
            <SelectDropdown
              id={`${fieldId}-loan-type`}
              options={LOAN_TYPES.map((value) => ({
                label: t(`liabilities.loanTypes.${value}`),
                value,
              }))}
              value={form.loan_type}
              onChange={(loan_type: string) => setForm({ ...form, loan_type })}
            />
          </div>
          <LoanRateFields
            form={form}
            onChange={(fields) => setForm({ ...form, ...fields })}
            currentRates={currentRates}
          />
          <div>
            <label htmlFor={`${fieldId}-notes`} className="type-label block text-[var(--text-muted)] mb-2">
              {t("liabilities.notes")}
            </label>
            <textarea
              id={`${fieldId}-notes`}
              className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium resize-none"
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
        <div className="flex gap-3 mt-6">
          <button
            onClick={onClose}
            className="flex-1 py-3 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            pending={isPending}
            disabled={!form.name || !hasRateTerms(form)}
            onClick={onSubmit}
            className="flex-1 py-3 text-sm font-bold bg-[var(--primary-solid)] text-white rounded-xl hover:bg-[var(--primary-solid-hover)] transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t("common.save")}
          </PendingButton>
        </div>
      </div>
    </Modal>
  );
}

import { useTranslation } from "react-i18next";
import { Modal } from "../common/Modal";
import type { CurrentRates } from "../../services/api";
import { hasRateTerms } from "./loanTypes";
import { LiabilityField, LiabilityNotesField, LoanTypeField } from "./LiabilityFields";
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

  return (
    <Modal
      isOpen={form.id != null}
      onClose={onClose}
      title={t("liabilities.editLiability")}
      maxWidth="md"
    >
      <div className="p-4 md:p-6 overflow-y-auto">
        <div className="space-y-4">
          <LiabilityField
            label={t("liabilities.name")}
            value={form.name}
            onChange={(name) => setForm({ ...form, name })}
          />
          <LiabilityField
            label={t("liabilities.lender")}
            value={form.lender}
            onChange={(lender) => setForm({ ...form, lender })}
          />
          <LoanTypeField
            label={t("liabilities.loanType")}
            value={form.loan_type}
            onChange={(loan_type) => setForm({ ...form, loan_type })}
          />
          <LoanRateFields
            form={form}
            onChange={(fields) => setForm({ ...form, ...fields })}
            currentRates={currentRates}
          />
          <LiabilityNotesField
            value={form.notes}
            onChange={(notes) => setForm({ ...form, notes })}
          />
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

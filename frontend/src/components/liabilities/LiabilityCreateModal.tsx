import { useId } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle } from "lucide-react";
import { Modal } from "../common/Modal";
import { SelectDropdown } from "../common/SelectDropdown";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatDate } from "../../utils/dateFormatting";
import type { CurrentRates } from "../../services/api";
import { AMORTIZATION_METHODS, FIELD_LABEL, hasRateTerms } from "./loanTypes";
import { LiabilityField, LiabilityNotesField, LoanTypeField } from "./LiabilityFields";
import { LoanRateFields, type LoanRateForm } from "./LoanRateFields";
import { PendingButton } from "../common/PendingButton";

export interface NewLiabilityForm extends LoanRateForm {
  name: string;
  lender: string;
  tag: string;
  principal_amount: string;
  amortization_method: string;
  term_months: string;
  start_date: string;
  notes: string;
}

export interface TagDetection {
  has_receipt: boolean;
  receipt: { date: string; amount: number } | null;
  payments: Array<{ date: string; amount: number }>;
  /** The lookup itself failed, so nothing is known about the tag. */
  failed?: boolean;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  form: NewLiabilityForm;
  setForm: React.Dispatch<React.SetStateAction<NewLiabilityForm>>;
  tagDetection: TagDetection | null;
  availableTags: string[];
  onTagChange: (tag: string) => Promise<void>;
  onCreateTag: (name: string) => Promise<void>;
  currentRates: CurrentRates | null;
  isPending: boolean;
  onSubmit: () => void;
}

/** "Add Liability" modal: tag-driven detection + manual fallback fields. */
export function LiabilityCreateModal({
  isOpen,
  onClose,
  form,
  setForm,
  tagDetection,
  availableTags,
  onTagChange,
  onCreateTag,
  currentRates,
  isPending,
  onSubmit,
}: Props) {
  const { t } = useTranslation();
  const fieldId = useId();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t("liabilities.addLiability")}
      maxWidth="md"
    >
      <div className="p-4 md:p-6 overflow-y-auto">
        <div className="space-y-4">
          <LiabilityField
            label={`${t("liabilities.name")} *`}
            value={form.name}
            onChange={(name) => setForm({ ...form, name })}
          />
          <LiabilityField
            label={t("liabilities.lender")}
            value={form.lender}
            onChange={(lender) => setForm({ ...form, lender })}
          />
          <div>
            <label id={`${fieldId}-tag-label`} htmlFor={`${fieldId}-tag`} className={FIELD_LABEL}>
              {t("liabilities.tag")} *
            </label>
            <SelectDropdown
              id={`${fieldId}-tag`}
              options={availableTags.map((tag: string) => ({ label: tag, value: tag }))}
              value={form.tag}
              onChange={onTagChange}
              placeholder={t("liabilities.selectTag")}
              onCreateNew={onCreateTag}
            />
            {tagDetection && !tagDetection.has_receipt && (
              <div className="flex items-start gap-2 mt-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-sm">
                <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                <span className="text-amber-300">
                  {t(
                    tagDetection.failed
                      ? "liabilities.detectionFailed"
                      : "liabilities.noReceiptWarning",
                  )}
                </span>
              </div>
            )}
            {tagDetection?.has_receipt && (
              <div className="flex items-start gap-2 mt-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-sm">
                <CheckCircle size={16} className="text-emerald-400 shrink-0 mt-0.5" />
                <span className="text-emerald-300">
                  {t("liabilities.receiptDetected", {
                    amount: formatCurrency(tagDetection.receipt?.amount ?? 0),
                    date: tagDetection.receipt ? formatDate(tagDetection.receipt.date) : "",
                    payments: tagDetection.payments.length,
                  })}
                </span>
              </div>
            )}
          </div>
          {tagDetection && !tagDetection.has_receipt && (
            <>
              <LiabilityField
                label={`${t("liabilities.principalAmount")} *`}
                type="number"
                step="0.01"
                value={form.principal_amount}
                onChange={(principal_amount) => setForm({ ...form, principal_amount })}
              />
              <LiabilityField
                label={`${t("liabilities.startDate")} *`}
                type="date"
                value={form.start_date}
                onChange={(start_date) => setForm({ ...form, start_date })}
              />
            </>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <LoanTypeField
              label={`${t("liabilities.loanType")} *`}
              value={form.loan_type}
              onChange={(loan_type) => setForm({ ...form, loan_type })}
            />
            <div>
              <label id={`${fieldId}-amortization-method-label`} htmlFor={`${fieldId}-amortization-method`} className={FIELD_LABEL}>
                {t("liabilities.amortizationMethod")} *
              </label>
              <SelectDropdown
                id={`${fieldId}-amortization-method`}
                options={AMORTIZATION_METHODS.map((value) => ({
                  label: t(`liabilities.amortizationMethods.${value}`),
                  value,
                }))}
                value={form.amortization_method}
                onChange={(amortization_method: string) =>
                  setForm({ ...form, amortization_method })
                }
              />
            </div>
          </div>
          <LoanRateFields
            form={form}
            onChange={(fields) => setForm({ ...form, ...fields })}
            currentRates={currentRates}
          />
          <LiabilityField
            label={`${t("liabilities.termMonths")} *`}
            type="number"
            value={form.term_months}
            onChange={(term_months) => setForm({ ...form, term_months })}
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
            disabled={
              !form.name ||
              !form.tag ||
              !tagDetection ||
              (!tagDetection.has_receipt &&
                (!form.principal_amount || !form.start_date)) ||
              !hasRateTerms(form) ||
              !form.term_months
            }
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

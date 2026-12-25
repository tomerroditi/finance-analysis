import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { todayISO } from "../../utils/dateFormatting";
import { Modal } from "../common/Modal";
import { NumberInput } from "../common/NumberInput";
import { PendingButton } from "../common/PendingButton";
import { canBePayment, type RecordedPayment } from "./analysisView";

/** The boxes both payment dialogs type a date and an amount into. */
export const PAYMENT_FIELD =
  "rounded-lg border border-[var(--surface-light)] bg-[var(--surface-base)] px-3 py-2.5 text-sm font-medium outline-none transition-colors focus:border-[var(--primary)] disabled:opacity-60";

interface Props {
  /** The recorded payment being changed; none adds one. */
  payment?: RecordedPayment;
  /** What a new payment's amount starts at: the plan's own. */
  suggestedAmount: number;
  loanStart: string;
  onClose: () => void;
  onSave: (payment: { date: string; amount: number }) => void;
  isSaving: boolean;
}

/** Add one payment to a loan, or change one added this way. Mounted while open. */
export function LoanPaymentModal({
  payment,
  suggestedAmount,
  loanStart,
  onClose,
  onSave,
  isSaving,
}: Props) {
  const { t } = useTranslation();
  const dateId = useId();
  const amountId = useId();
  const [form, setForm] = useState({
    date: payment?.date ?? todayISO(),
    amount: payment?.amount ?? suggestedAmount,
  });
  const isValid = canBePayment(form, loanStart);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t(payment ? "liabilities.editPayment" : "liabilities.addPayment")}
      maxWidth="sm"
      zIndex="z-[60]"
    >
      <div className="space-y-4 p-4 md:p-6">
        <div>
          <label htmlFor={dateId} className="type-label mb-2 block text-[var(--text-muted)]">
            {t("liabilities.paymentDate")}
          </label>
          <input
            id={dateId}
            type="date"
            className={`${PAYMENT_FIELD} w-full`}
            value={form.date}
            min={loanStart}
            max={todayISO()}
            onChange={(event) => setForm({ ...form, date: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor={amountId} className="type-label mb-2 block text-[var(--text-muted)]">
            {t("liabilities.paymentAmount")}
          </label>
          <NumberInput
            id={amountId}
            className={`${PAYMENT_FIELD} w-full tabular-nums`}
            value={form.amount}
            allowNegative={false}
            step="any"
            onValueChange={(amount) => setForm({ ...form, amount })}
          />
        </div>
        {!isValid && (
          <p role="alert" className="text-xs text-rose-400">
            {t("liabilities.invalidPayment")}
          </p>
        )}
        <p className="text-xs text-[var(--text-muted)]">{t("liabilities.paymentOnLoanOnly")}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 text-sm font-bold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            pending={isSaving}
            disabled={!isValid}
            onClick={() => onSave(form)}
            className="flex-1 rounded-xl bg-[var(--primary-solid)] py-2.5 text-sm font-bold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("common.save")}
          </PendingButton>
        </div>
      </div>
    </Modal>
  );
}

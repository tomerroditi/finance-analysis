import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { NewLoanPayment } from "../../services/api";
import { formatCurrency } from "../../utils/numberFormatting";
import { Modal } from "../common/Modal";
import { NumberInput } from "../common/NumberInput";
import { PendingButton } from "../common/PendingButton";
import { canBePayment, type MissingPayment } from "./analysisView";
import { PAYMENT_FIELD } from "./LoanPaymentModal";

interface Props {
  missing: MissingPayment[];
  loanStart: string;
  onClose: () => void;
  onSave: (payments: NewLoanPayment[]) => void;
  isSaving: boolean;
}

/**
 * The scheduled payments nothing on file covers, offered at the plan's dates
 * and amounts to correct or leave out before any is saved. Mounted while open:
 * its rows are a copy taken then, so a refetch cannot undo a correction.
 */
export function FillPaymentsModal({ missing, loanStart, onClose, onSave, isSaving }: Props) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(() => missing.map((row) => ({ ...row, included: true })));

  const change = (index: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const included = rows.filter((row) => row.included);
  const isValid = (row: MissingPayment) => canBePayment(row, loanStart);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("liabilities.fillMissingTitle")}
      maxWidth="lg"
      zIndex="z-[60]"
    >
      <div className="space-y-2 p-4 pb-2 text-sm text-[var(--text-muted)] md:px-6">
        <p>{t("liabilities.fillMissingHint")}</p>
        <p>{t("liabilities.paymentOnLoanOnly")}</p>
      </div>
      <label className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm font-bold md:px-6">
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--primary)]"
          checked={included.length === rows.length}
          onChange={(event) =>
            setRows((current) =>
              current.map((row) => ({ ...row, included: event.target.checked })),
            )
          }
        />
        {t("liabilities.selectAllPayments")}
      </label>
      <ul className="divide-y divide-[var(--surface-light)] border-y border-[var(--surface-light)]">
        {rows.map((row, index) => (
          <li
            key={row.payment_number}
            data-testid="fill-payment-row"
            className={`px-4 py-3 md:px-6 ${row.included ? "" : "opacity-60"}`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex w-full cursor-pointer items-center gap-3 text-sm sm:w-32">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                  aria-label={t("liabilities.includePayment", { number: row.payment_number })}
                  checked={row.included}
                  onChange={(event) => change(index, { included: event.target.checked })}
                />
                {t("liabilities.scheduledPaymentNumber", { number: row.payment_number })}
              </label>
              <input
                type="date"
                aria-label={t("liabilities.paymentDate")}
                className={`${PAYMENT_FIELD} min-w-0 flex-1`}
                value={row.date}
                disabled={!row.included}
                onChange={(event) => change(index, { date: event.target.value })}
              />
              <NumberInput
                aria-label={t("liabilities.paymentAmount")}
                className={`${PAYMENT_FIELD} w-28 text-end tabular-nums`}
                value={row.amount}
                allowNegative={false}
                step="any"
                disabled={!row.included}
                onValueChange={(amount) => change(index, { amount })}
              />
            </div>
            {row.included && !isValid(row) && (
              <p role="alert" className="mt-1.5 text-xs text-rose-400">
                {t("liabilities.invalidPayment")}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 bg-[var(--surface)] p-4 md:px-6">
        <p className="text-sm font-bold tabular-nums">
          {t("liabilities.paymentsTotal", {
            amount: formatCurrency(included.reduce((sum, row) => sum + row.amount, 0)),
          })}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2.5 text-sm font-bold text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            pending={isSaving}
            disabled={included.length === 0 || !included.every(isValid)}
            onClick={() =>
              onSave(
                included.map(({ payment_number, date, amount }) => ({
                  payment_number,
                  date,
                  amount,
                })),
              )
            }
            className="rounded-xl bg-[var(--primary-solid)] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("liabilities.savePayments", { count: included.length })}
          </PendingButton>
        </div>
      </div>
    </Modal>
  );
}

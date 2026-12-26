import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Pencil } from "lucide-react";
import { pendingRefundsApi, type PendingRefund } from "../../../services/api";
import { formatCurrency } from "../../../utils/numberFormatting";
import { serverMessage } from "../../../utils/serverMessage";
import { REFUND_WRITE_PLAN } from "../../../writePlans";
import { Modal } from "../../common/Modal";
import { NumberInput } from "../../common/NumberInput";
import { PendingButton } from "../../common/PendingButton";
import { EPS } from "./refundMatching";

interface EditRefundAmountModalProps {
  refund: PendingRefund;
  onClose: () => void;
}

/** Change how much a refund expects back: no more than the purchase cost, no less than what came. */
export function EditRefundAmountModal({ refund, onClose }: EditRefundAmountModalProps) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(refund.expected_amount);
  const refunded = refund.total_refunded ?? 0;
  const cost = refund.source_amount;

  const save = useMutation({
    mutationFn: () => pendingRefundsApi.updateExpectedAmount(refund.id, amount),
    onMutate: () => ({ refresh: REFUND_WRITE_PLAN }),
    onSuccess: onClose,
    // The dialog shows the failure itself.
    onError: () => {},
  });

  const problem =
    cost !== undefined && amount > cost + EPS
      ? t("transactions.refunds.editAmount.tooHigh", { amount: formatCurrency(cost) })
      : amount > 0 && amount < refunded - EPS
        ? t("transactions.refunds.editAmount.tooLow", { amount: formatCurrency(refunded) })
        : save.isError
          ? (serverMessage(save.error) ?? t("transactions.refunds.editAmount.failed"))
          : null;
  const canSave =
    amount > 0 &&
    amount !== refund.expected_amount &&
    amount >= refunded - EPS &&
    (cost === undefined || amount <= cost + EPS);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("transactions.refunds.menu.editAmount")}
      titleIcon={<Pencil size={18} className="text-[var(--text-muted)]" />}
      maxWidth="md"
    >
      <form
        className="space-y-4 p-4 md:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave && !save.isPending) save.mutate();
        }}
      >
        <p dir="auto" className="break-words text-sm font-medium text-[var(--text-default)]">
          {refund.description || t("transactions.refunds.unknownExpense")}
        </p>
        <div>
          <label
            htmlFor="refund-expected-amount"
            className="mb-1.5 block text-sm font-medium text-[var(--text-muted)]"
          >
            {t("transactions.refunds.editAmount.label")}
          </label>
          <NumberInput
            id="refund-expected-amount"
            value={amount}
            onValueChange={setAmount}
            allowNegative={false}
            min={0}
            step="any"
            dir="ltr"
            className="w-full rounded-lg border border-[var(--surface-light)] bg-[var(--surface-base)] px-3 py-2 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
          />
          {cost !== undefined && (
            <p className="mt-1.5 text-xs text-[var(--text-muted)]">
              {t("transactions.refunds.editAmount.cost", { amount: formatCurrency(cost) })}
            </p>
          )}
          {problem && (
            <p role="alert" className="mt-1.5 text-xs text-red-400" dir="auto">
              {problem}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-sm font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)]"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            type="submit"
            pending={save.isPending}
            disabled={!canSave}
            className="rounded-xl bg-[var(--primary-solid)] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("common.save")}
          </PendingButton>
        </div>
      </form>
    </Modal>
  );
}

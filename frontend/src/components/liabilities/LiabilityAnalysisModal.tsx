import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useConfirm } from "../../context/DialogContext";
import { useLoanPayments } from "../../hooks/useLoanPayments";
import type { Liability } from "../../services/api";
import { LoadError } from "../common/LoadError";
import { Modal } from "../common/Modal";
import { Skeleton } from "../common/Skeleton";
import { FillPaymentsModal } from "./FillPaymentsModal";
import { LiabilityAnalysis } from "./LiabilityAnalysis";
import { LoanPaymentModal } from "./LoanPaymentModal";
import type { AnalysisData, RecordedPayment } from "./analysisView";

interface Props {
  /** The loan being looked at; none closes the dialog. */
  liability: Liability | undefined;
  onClose: () => void;
  analysisData: AnalysisData | undefined;
  /** The analysis could not be read, so there is nothing to wait for. */
  loadFailed: boolean;
  onRetry: () => unknown;
}

/**
 * The dialog around one loan's {@link LiabilityAnalysis} — loading, failed, or
 * shown — and the dialogs that record payments on it, over the first.
 */
export function LiabilityAnalysisModal({
  liability,
  onClose,
  analysisData,
  loadFailed,
  onRetry,
}: Props) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const { add, change, remove } = useLoanPayments(liability?.id ?? 0);
  const [dialog, setDialog] = useState<"fill" | "add" | RecordedPayment | null>(null);
  const closeDialog = () => setDialog(null);
  const edited = dialog !== null && typeof dialog === "object" ? dialog : undefined;

  const removePayment = async (payment: RecordedPayment) => {
    const ok = await confirm({
      title: t("liabilities.removePayment"),
      message: t("liabilities.confirmRemovePayment"),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (ok) remove.mutate(payment.id);
  };

  return (
    <>
      <Modal
        isOpen={!!liability}
        onClose={onClose}
        title={liability?.name ?? t("liabilities.analysis")}
        maxWidth="3xl"
      >
        <div className="p-4 md:p-6">
          {liability && analysisData ? (
            <LiabilityAnalysis
              key={liability.id}
              liability={liability}
              data={analysisData}
              paymentActions={{
                onFill: () => setDialog("fill"),
                onAdd: () => setDialog("add"),
                onEdit: setDialog,
                onRemove: removePayment,
                removingId: remove.isPending ? remove.variables : null,
              }}
            />
          ) : loadFailed ? (
            <LoadError onRetry={onRetry} />
          ) : (
            <div className="space-y-4">
              <Skeleton variant="card" className="h-24" />
              <Skeleton variant="card" className="h-20" />
              <Skeleton variant="card" className="h-64" />
            </div>
          )}
        </div>
      </Modal>
      {liability && analysisData && dialog === "fill" && (
        <FillPaymentsModal
          missing={analysisData.missing_payments ?? []}
          loanStart={liability.start_date}
          onClose={closeDialog}
          onSave={(payments) => add.mutate(payments, { onSuccess: closeDialog })}
          isSaving={add.isPending}
        />
      )}
      {liability && analysisData && (dialog === "add" || edited) && (
        <LoanPaymentModal
          payment={edited}
          suggestedAmount={analysisData.summary.monthly_payment}
          loanStart={liability.start_date}
          onClose={closeDialog}
          onSave={(payment) =>
            edited
              ? change.mutate({ id: edited.id, ...payment }, { onSuccess: closeDialog })
              : add.mutate([payment], { onSuccess: closeDialog })
          }
          isSaving={add.isPending || change.isPending}
        />
      )}
    </>
  );
}

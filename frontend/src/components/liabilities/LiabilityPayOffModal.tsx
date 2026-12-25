import { useTranslation } from "react-i18next";
import { Modal } from "../common/Modal";
import { PendingButton } from "../common/PendingButton";
import { LiabilityField } from "./LiabilityFields";

export interface PayOffForm {
  id: number | null;
  date: string;
}

interface Props {
  form: PayOffForm;
  setForm: React.Dispatch<React.SetStateAction<PayOffForm>>;
  onClose: () => void;
  isPending: boolean;
  onSubmit: () => void;
}

/** "Pay Off" modal: pick the paid-off date and confirm. */
export function LiabilityPayOffModal({
  form,
  setForm,
  onClose,
  isPending,
  onSubmit,
}: Props) {
  const { t } = useTranslation();

  return (
    <Modal
      isOpen={form.id != null}
      onClose={onClose}
      title={t("liabilities.payOff")}
      maxWidth="sm"
    >
      <div className="p-4 md:p-6 overflow-y-auto">
        <LiabilityField
          label={t("liabilities.paidOffDate")}
          type="date"
          value={form.date}
          onChange={(date) => setForm({ ...form, date })}
        />
        <div className="flex gap-3 mt-6">
          <button
            onClick={onClose}
            className="flex-1 py-3 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
          >
            {t("common.cancel")}
          </button>
          <PendingButton
            pending={isPending}
            disabled={!form.date}
            onClick={onSubmit}
            className="flex-1 py-3 text-sm font-bold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {t("liabilities.payOff")}
          </PendingButton>
        </div>
      </div>
    </Modal>
  );
}

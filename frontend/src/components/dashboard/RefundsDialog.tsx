import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { Modal } from "../common/Modal";
import RefundsView from "../transactions/RefundsView";

/** The Refunds view over the dashboard, for the "Needs you" row about it. */
export function RefundsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("dashboard.refunds")}
      titleIcon={<Undo2 size={18} className="text-amber-400" />}
      maxWidth="4xl"
    >
      <div data-testid="refunds-dialog" className="p-3 md:p-6">
        <RefundsView />
      </div>
    </Modal>
  );
}

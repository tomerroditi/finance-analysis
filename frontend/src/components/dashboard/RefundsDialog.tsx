import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Undo2 } from "lucide-react";
import { Modal } from "../common/Modal";
import RefundsView from "../transactions/RefundsView";
import type { TransactionsLinkState } from "../../hooks/useTransactionsService";

/** The Refunds view over the dashboard, for the "Needs you" row about it. */
export function RefundsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("dashboard.refunds")}
      titleIcon={<Undo2 size={18} className="text-amber-400" />}
      maxWidth="4xl"
    >
      <div data-testid="refunds-dialog" className="p-3 md:p-6">
        <RefundsView
          onBrowseTransactions={() =>
            navigate("/transactions", {
              state: { service: "all" } satisfies TransactionsLinkState,
            })
          }
        />
      </div>
    </Modal>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDemoMode } from "../../context/DemoModeContext";
import { useNotify } from "../../context/DialogContext";
import { PendingButton } from "./PendingButton";

interface DemoModeConfirmPopoverProps {
  onClose: () => void;
}

export function DemoModeConfirmPopover({
  onClose,
}: DemoModeConfirmPopoverProps) {
  const { toggleDemoMode } = useDemoMode();
  const { t } = useTranslation();
  const notify = useNotify();
  const [isPending, setIsPending] = useState(false);

  const handleConfirm = async () => {
    setIsPending(true);
    try {
      await toggleDemoMode(true);
      onClose();
    } catch {
      notify.error(t("settings.demoModeToggleFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="mt-2 p-4 bg-[var(--surface-light)] rounded-xl border border-[var(--surface-light)] text-sm text-center">
      <p className="text-[var(--text-muted)] mb-3">
        {t("emptyStates.demoConfirmDescription")}
      </p>
      <div className="flex items-center justify-center gap-3">
        <PendingButton
          pending={isPending}
          type="button"
          onClick={handleConfirm}
          className="px-4 py-1.5 rounded-lg bg-[var(--primary-solid)] text-white font-medium hover:bg-[var(--primary-solid-hover)] transition-colors disabled:opacity-50"
        >
          {t("emptyStates.demoConfirmEnable")}
        </PendingButton>
        <button
          type="button"
          onClick={onClose}
          disabled={isPending}
          className="text-sm text-[var(--text-muted)] hover:text-[var(--text)] transition-colors disabled:opacity-50 disabled:pointer-events-none"
        >
          {t("emptyStates.demoConfirmCancel")}
        </button>
      </div>
    </div>
  );
}

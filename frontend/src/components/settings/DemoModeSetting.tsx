import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDemoMode } from "../../context/DemoModeContext";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { testingApi } from "../../services/api";
import { PendingButton } from "../common/PendingButton";
import { SETTINGS_BUTTON, SettingSwitchRow } from "./SettingsPrimitives";

/** Browse sample data instead of the user's own, and start that data over. */
export function DemoModeSetting() {
  const { t } = useTranslation();
  const { isDemoMode, toggleDemoMode } = useDemoMode();
  const confirm = useConfirm();
  const notify = useNotify();
  const queryClient = useQueryClient();

  const resetDemoData = useMutation({
    mutationFn: () => testingApi.resetDemo(),
    onSuccess: () => {
      void queryClient.resetQueries();
      notify.success(t("settings.resetDemoDataSuccess"));
    },
    onError: () => notify.error(t("settings.resetDemoDataFailed")),
  });

  const handleToggle = async () => {
    try {
      await toggleDemoMode(!isDemoMode);
    } catch {
      notify.error(t("settings.demoModeToggleFailed"));
    }
  };

  const handleReset = async () => {
    const ok = await confirm({
      title: t("settings.resetDemoData"),
      message: t("settings.resetDemoDataConfirmMessage"),
      confirmLabel: t("settings.resetDemoData"),
      isDestructive: true,
    });
    if (ok) resetDemoData.mutate();
  };

  return (
    <SettingSwitchRow
      data-testid="settings-demo"
      label={t("settings.demoMode")}
      description={t("settings.demoModeHelp")}
      checked={isDemoMode}
      onToggle={() => void handleToggle()}
      onColor="bg-amber-500"
    >
      {isDemoMode && (
        <PendingButton
          pending={resetDemoData.isPending}
          onClick={() => void handleReset()}
          className={SETTINGS_BUTTON}
        >
          {resetDemoData.isPending ? t("settings.resettingDemoData") : t("settings.resetDemoData")}
        </PendingButton>
      )}
    </SettingSwitchRow>
  );
}

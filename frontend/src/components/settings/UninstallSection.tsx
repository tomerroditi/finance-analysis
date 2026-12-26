import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { uninstallApi } from "../../services/api";
import { useVersionInfo } from "../../hooks/useVersionInfo";
import { PendingButton } from "../common/PendingButton";
import { SettingRow } from "./SettingsPrimitives";

/**
 * Settings → Advanced → Uninstall (macOS only).
 *
 * Renders nothing on Windows/Linux: Windows uninstalls happen through
 * Add/Remove Programs (NSIS), and Linux has no installer to uninstall.
 * The visibility check uses ``versionApi.platform`` rather than the
 * browser's ``navigator.platform`` so we test against where the
 * backend is running (the Mac), not where the request originates.
 */
export function UninstallSection() {
  const { t } = useTranslation();
  const { data: version } = useVersionInfo();
  const confirm = useConfirm();
  const notify = useNotify();
  const [wipeData, setWipeData] = useState(false);

  const uninstallMutation = useMutation({
    mutationFn: (wipe: boolean) =>
      uninstallApi.uninstall(wipe).then((res) => res.data),
    // The backend is about to exit: refetching anything would only fail.
    onMutate: () => ({ refresh: { only: [] } }),
    onSuccess: () => {
      notify.success(t("uninstall.running"));
      // Backend will exit shortly; close the popup window after a moment.
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          /* close blocked by browser; user closes manually */
        }
      }, 1500);
    },
    onError: () => {
      notify.error(t("uninstall.failed"));
    },
  });

  if (version?.platform !== "darwin") return null;

  const handleClick = async () => {
    const ok = await confirm({
      title: t("uninstall.confirmTitle"),
      message: wipeData
        ? t("uninstall.confirmWipeBody")
        : t("uninstall.confirmKeepBody"),
      confirmLabel: t("uninstall.confirmAction"),
      cancelLabel: t("uninstall.confirmCancel"),
      isDestructive: true,
    });
    if (!ok) return;
    uninstallMutation.mutate(wipeData);
  };

  return (
    <SettingRow
      label={t("uninstall.sectionTitle")}
      description={t("uninstall.sectionBlurb")}
      control={
        <PendingButton
          pending={uninstallMutation.isPending}
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--danger)]/15 px-3 py-2 text-sm font-medium text-red-400 transition-colors hover:bg-[var(--danger)]/25 disabled:opacity-50"
          icon={<Trash2 size={14} />}
        >
          {t("uninstall.openButton")}
        </PendingButton>
      }
    >
      <label className="flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          checked={wipeData}
          onChange={(e) => setWipeData(e.target.checked)}
          className="mt-0.5 accent-[var(--danger)]"
        />
        <span className="text-xs">
          <span className="block font-medium text-[var(--text)]">
            {t("uninstall.wipeCheckboxLabel")}
          </span>
          <span className="text-[var(--text-muted)]">{t("uninstall.wipeCheckboxHelp")}</span>
        </span>
      </label>
    </SettingRow>
  );
}

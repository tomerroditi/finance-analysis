import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useScrollCap } from "../../hooks/useScrollCap";
import { backupApi } from "../../services/api";
import { qkPrefix } from "../../services/queryKeys";
import { LoadError } from "../common/LoadError";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { PendingButton } from "../common/PendingButton";
import { SETTINGS_BUTTON, SETTINGS_BUTTON_PRIMARY, SettingRow } from "./SettingsPrimitives";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Copies of the database: make one, or go back to one. */
export function BackupsSetting() {
  const { t, i18n } = useTranslation();
  const confirm = useConfirm();
  const notify = useNotify();
  const qk = useQueryKeys();
  const [restoringFile, setRestoringFile] = useState<string | null>(null);

  const {
    data: backups = [],
    isPending,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: qk.backups.list(),
    queryFn: () => backupApi.list().then((res) => res.data),
  });
  const [listRef, capped] = useScrollCap(256, backups.length);

  const createBackup = useMutation({
    mutationFn: () => backupApi.create(),
    // A backup changes the backup list and nothing else. (Returning the
    // invalidation from onSuccess made TanStack await the refetch.)
    onMutate: () => ({ refresh: { only: [qkPrefix.backups] } }),
    onError: () => notify.error(t("settings.backupFailed")),
  });

  const handleRestore = async (filename: string) => {
    const ok = await confirm({
      title: t("settings.restoreBackup"),
      message: t("settings.restoreConfirm"),
      confirmLabel: t("settings.restoreBackup"),
    });
    if (!ok) return;
    setRestoringFile(filename);
    try {
      await backupApi.restore(filename);
      notify.success(t("settings.backupRestored"));
      window.location.reload();
    } catch {
      notify.error(t("settings.restoreFailed"));
      setRestoringFile(null);
    }
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language === "he" ? "he-IL" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });

  return (
    <SettingRow
      data-testid="settings-backup"
      label={t("settings.backup")}
      description={t("settings.backupHelp")}
      control={
        <PendingButton
          pending={createBackup.isPending}
          onClick={() => createBackup.mutate()}
          className={SETTINGS_BUTTON_PRIMARY}
        >
          {createBackup.isPending ? t("settings.creatingBackup") : t("settings.createBackup")}
        </PendingButton>
      }
    >
      {isPending ? (
        <LoadingSpinner size="inline" />
      ) : isLoadingError ? (
        <LoadError size="inline" onRetry={refetch} />
      ) : backups.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">{t("settings.noBackups")}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-[var(--surface-light)]">
          <div
            ref={listRef}
            role="list"
            className={`divide-y divide-[var(--surface-light)] ${
              capped ? "max-h-64 overflow-y-auto" : ""
            }`}
          >
            {backups.map((backup) => (
              <div
                role="listitem"
                key={backup.filename}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm">{formatDate(backup.created_at)}</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    <span dir="ltr">{formatBytes(backup.size_bytes)}</span>
                  </p>
                </div>
                <PendingButton
                  pending={restoringFile === backup.filename}
                  onClick={() => void handleRestore(backup.filename)}
                  disabled={restoringFile !== null}
                  className={SETTINGS_BUTTON}
                >
                  {restoringFile === backup.filename
                    ? t("settings.restoring")
                    : t("settings.restoreBackup")}
                </PendingButton>
              </div>
            ))}
          </div>
        </div>
      )}
    </SettingRow>
  );
}

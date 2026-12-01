import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Moon, Sun, X } from "lucide-react";
import { useDemoMode } from "../../context/DemoModeContext";
import { useBudgetAlertSettings } from "../../hooks/useBudgetAlertSettings";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { useTheme } from "../../hooks/useTheme";
import { useScrollLock } from "../../hooks/useScrollLock";
import { backupApi, testingApi } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { qkPrefix } from "../../services/queryKeys";
import { AboutPanel } from "../settings/AboutPanel";
import { UninstallSection } from "../settings/UninstallSection";
import { DashboardLayoutManager } from "../settings/DashboardLayoutManager";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { PendingButton } from "../common/PendingButton";

interface SettingsPopupProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SettingsPopup({
  isOpen,
  onClose,
}: SettingsPopupProps) {
  const { t, i18n } = useTranslation();
  const popupRef = useRef<HTMLDivElement>(null);
  const { isDemoMode, toggleDemoMode } = useDemoMode();
  const {
    enabled: alertsEnabled,
    threshold: alertsThreshold,
    setEnabled: setAlertsEnabled,
    setThreshold: setAlertsThreshold,
  } = useBudgetAlertSettings();
  const { theme, setTheme } = useTheme();
  const confirm = useConfirm();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const [restoringFile, setRestoringFile] = useState<string | null>(null);
  const [tab, setTab] = useState<"general" | "dashboard">("general");
  useScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const { data: backups = [], isPending: isBackupsLoading } = useQuery({
    queryKey: qk.backups.list(),
    queryFn: () => backupApi.list().then((res) => res.data),
    enabled: isOpen,
  });

  const createBackupMutation = useMutation({
    mutationFn: () => backupApi.create(),
    // A backup changes the backup list and nothing else. (Returning the
    // invalidation from onSuccess made TanStack await the refetch.)
    onMutate: () => ({ refresh: { only: [qkPrefix.backups] } }),
    onError: () => notify.error(t("settings.backupFailed")),
  });

  const resetDemoDataMutation = useMutation({
    mutationFn: () => testingApi.resetDemo(),
    onSuccess: () => {
      void queryClient.resetQueries();
      notify.success(t("settings.resetDemoDataSuccess"));
    },
    onError: () => notify.error(t("settings.resetDemoDataFailed")),
  });

  if (!isOpen) return null;

  const changeLanguage = (lng: string) => {
    i18n.changeLanguage(lng);
  };

  const handleToggleDemoMode = async () => {
    try {
      await toggleDemoMode(!isDemoMode);
    } catch {
      notify.error(t("settings.demoModeToggleFailed"));
    }
  };

  const handleResetDemoData = async () => {
    const ok = await confirm({
      title: t("settings.resetDemoData"),
      message: t("settings.resetDemoDataConfirmMessage"),
      confirmLabel: t("settings.resetDemoData"),
      isDestructive: true,
    });
    if (!ok) return;
    resetDemoDataMutation.mutate();
  };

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

  return (
    <div
      className="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={popupRef}
        className="w-full max-w-[calc(100vw-2rem)] sm:max-w-96 bg-[var(--surface)] border border-[var(--surface-light)] rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col"
      >
        {/* Header — title + tabs stay pinned while the body scrolls */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-6 shrink-0">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-bold text-[var(--text-default)]">
            {t("settings.title")}
          </h2>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="p-2 -me-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-default)] hover:bg-[var(--surface-light)] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex bg-[var(--surface-light)] p-1 rounded-xl gap-1 mb-5">
          {([
            { key: "general" as const, label: t("settings.tabGeneral") },
            { key: "dashboard" as const, label: t("settings.tabDashboard") },
          ]).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex-1 text-center px-3 py-1.5 rounded-lg text-sm font-bold transition-all ${
                tab === key
                  ? "bg-[var(--surface)] text-[var(--primary)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text-default)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 pb-4 sm:pb-6">
        {tab === "dashboard" && <DashboardLayoutManager />}

        {tab === "general" && (
        <div className="space-y-5">
        {/* Language Toggle */}
        <div>
          <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2 block">
            {t("settings.language")}
          </label>
          <div
            className="relative flex bg-[var(--surface-light)] rounded-lg p-1 cursor-pointer select-none"
            dir="ltr"
            onClick={() => changeLanguage(i18n.language === "en" ? "he" : "en")}
          >
            {/* Sliding highlight - always uses left/right to avoid RTL flip */}
            <div
              className="absolute top-1 bottom-1 w-[calc(50%-2px)] bg-[var(--primary)] rounded-md shadow-sm transition-all duration-200"
              style={{ left: i18n.language === "en" ? "4px" : "calc(50% + 2px)" }}
            />
            <span
              className={`relative z-10 flex-1 py-1.5 text-sm font-medium text-center rounded-md transition-colors ${
                i18n.language === "en" ? "text-white" : "text-[var(--text-muted)]"
              }`}
            >
              English
            </span>
            <span
              className={`relative z-10 flex-1 py-1.5 text-sm font-medium text-center rounded-md transition-colors ${
                i18n.language === "he" ? "text-white" : "text-[var(--text-muted)]"
              }`}
            >
              עברית
            </span>
          </div>
        </div>

        {/* Theme */}
        <div>
          <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2 block">
            {t("settings.theme")}
          </label>
          <div className="flex bg-[var(--surface-light)] rounded-lg p-1" data-testid="theme-toggle">
            {(["dark", "light"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                onClick={() => setTheme(option)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium transition-colors ${
                  theme === option
                    ? "bg-[var(--primary)] text-white shadow-sm"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {option === "dark" ? <Moon size={14} /> : <Sun size={14} />}
                {t(option === "dark" ? "settings.themeDark" : "settings.themeLight")}
              </button>
            ))}
          </div>
        </div>

        {/* Demo Mode Toggle */}
        <div>
          <div
            className="flex items-center justify-between cursor-pointer"
            onClick={() => void handleToggleDemoMode()}
          >
            <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider cursor-pointer">
              {t("settings.demoMode")}
            </label>
            <div
              className={`w-9 h-5 rounded-full relative transition-colors ${
                isDemoMode ? "bg-amber-500" : "bg-[var(--surface-light)]"
              }`}
            >
              <div
                className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${
                  isDemoMode ? "start-[calc(100%-18px)]" : "start-0.5"
                }`}
              />
            </div>
          </div>
          {isDemoMode && (
            <PendingButton
              pending={resetDemoDataMutation.isPending}
              type="button"
              onClick={() => void handleResetDemoData()}
              className="mt-2 text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--surface-light)] text-[var(--text)] hover:bg-[var(--surface-light)]/80 transition-colors disabled:opacity-50"
            >
              {resetDemoDataMutation.isPending
                ? t("settings.resettingDemoData")
                : t("settings.resetDemoData")}
            </PendingButton>
          )}
        </div>

        {/* Budget Alerts */}
        <div className="space-y-3">
          <div
            className="flex items-center justify-between cursor-pointer"
            onClick={() => setAlertsEnabled(!alertsEnabled)}
          >
            <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider cursor-pointer">
              {t("settings.budgetAlertsEnabled")}
            </label>
            <div
              className={`w-9 h-5 rounded-full relative transition-colors ${
                alertsEnabled ? "bg-[var(--primary)]" : "bg-[var(--surface-light)]"
              }`}
            >
              <div
                className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${
                  alertsEnabled
                    ? "start-[calc(100%-18px)]"
                    : "start-0.5"
                }`}
              />
            </div>
          </div>
          {alertsEnabled && (
            <>
              <label className="flex items-center justify-between gap-3 rounded-lg bg-[var(--surface-light)] p-3">
                <span className="text-sm text-[var(--text-default)]">
                  {t("settings.budgetAlertsThreshold")}
                </span>
                <span className="flex items-center gap-1" dir="ltr">
                  <input
                    type="number"
                    min={50}
                    max={100}
                    step={5}
                    value={Math.round(alertsThreshold * 100)}
                    onChange={(e) => {
                      const pct = Number(e.target.value);
                      if (Number.isFinite(pct)) {
                        setAlertsThreshold(Math.min(100, Math.max(0, pct)) / 100);
                      }
                    }}
                    className="w-16 bg-[var(--surface)] border border-[var(--surface-light)] rounded-md px-2 py-1 text-white text-sm outline-none text-end"
                  />
                  <span className="text-sm text-[var(--text-muted)]">%</span>
                </span>
              </label>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t("settings.budgetAlertsThresholdHelp")}
              </p>
            </>
          )}
        </div>

        {/* Database Backup */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider">
              {t("settings.backup")}
            </label>
            <PendingButton
              pending={createBackupMutation.isPending}
              onClick={() => createBackupMutation.mutate()}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--primary)] text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {createBackupMutation.isPending
                ? t("settings.creatingBackup")
                : t("settings.createBackup")}
            </PendingButton>
          </div>

          {isBackupsLoading ? (
            <LoadingSpinner size="inline" />
          ) : backups.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] text-center py-3">
              {t("settings.noBackups")}
            </p>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {backups.map((b) => (
                <div
                  key={b.filename}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--surface-light)]/50 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[var(--text)] truncate" dir="ltr">
                      {new Date(b.created_at).toLocaleString(
                        i18n.language === "he" ? "he-IL" : "en-US",
                        {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        },
                      )}
                    </div>
                    <div className="text-[var(--text-muted)]" dir="ltr">
                      {formatBytes(b.size_bytes)}
                    </div>
                  </div>
                  <button
                    onClick={() => handleRestore(b.filename)}
                    disabled={restoringFile !== null}
                    className="shrink-0 text-xs font-medium px-2.5 py-1 rounded-md bg-[var(--surface-light)] text-[var(--text)] hover:bg-[var(--surface-light)]/80 transition-colors disabled:opacity-50"
                  >
                    {restoringFile === b.filename
                      ? t("settings.restoring")
                      : t("settings.restoreBackup")}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* About / Updates */}
        <AboutPanel />

        {/* macOS-only Uninstall section (hidden on Windows/Linux) */}
        <UninstallSection />
        </div>
        )}
        </div>
      </div>
    </div>
  );
}

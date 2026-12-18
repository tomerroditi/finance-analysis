import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import { useDemoMode } from "../context/DemoModeContext";
import { useBudgetAlertSettings } from "../hooks/useBudgetAlertSettings";
import { useConfirm, useNotify } from "../context/DialogContext";
import { useTheme } from "../hooks/useTheme";
import { useScrollCap } from "../hooks/useScrollCap";
import { backupApi, testingApi } from "../services/api";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { qkPrefix } from "../services/queryKeys";
import { AboutPanel } from "../components/settings/AboutPanel";
import { UninstallSection } from "../components/settings/UninstallSection";
import { DashboardLayoutManager } from "../components/settings/DashboardLayoutManager";
import { NotificationsSection } from "../components/settings/NotificationsSection";
import { LoadingSpinner } from "../components/common/LoadingSpinner";
import { PendingButton } from "../components/common/PendingButton";

const CARD =
  "rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-5";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The Settings page: how the app looks and speaks (language, theme), Demo
 * Mode, budget alerts, backups and the app's version on one side; which
 * dashboard cards show, and in what order, on the other. It is a page of the
 * Setup section rather than a popup, so it has room, a URL and a place in the
 * navigation like everything else there.
 */
export function Settings() {
  const { t, i18n } = useTranslation();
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

  const { data: backups = [], isPending: isBackupsLoading } = useQuery({
    queryKey: qk.backups.list(),
    queryFn: () => backupApi.list().then((res) => res.data),
  });

  const [backupListRef, backupsCapped] = useScrollCap(192, backups.length);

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
    <div className="space-y-1.5 animate-in fade-in duration-300">
      <h1 className="px-1 text-xl font-semibold">{t("settings.title")}</h1>
      <div className="grid grid-cols-1 items-start gap-1.5 lg:grid-cols-2">
        <div className="space-y-1.5">
          <section data-testid="settings-appearance" className={CARD}>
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
          </div>
          </section>
          <section data-testid="settings-demo" className={CARD}>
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
          </section>
          <section data-testid="settings-notifications" className={CARD}>
            <NotificationsSection />
          </section>
          <section data-testid="settings-alerts" className={CARD}>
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
          </section>
          <section data-testid="settings-backup" className={CARD}>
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
            <div
              ref={backupListRef}
              className={`space-y-1.5 ${backupsCapped ? "max-h-48 overflow-y-auto" : ""}`}
            >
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
          </section>
          <section data-testid="settings-about" className={CARD}>
            <AboutPanel />
          </section>
          <UninstallSection />
        </div>
        <section data-testid="settings-dashboard" className={CARD}>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t("settings.tabDashboard")}
          </h2>
          <DashboardLayoutManager />
        </section>
      </div>
    </div>
  );
}

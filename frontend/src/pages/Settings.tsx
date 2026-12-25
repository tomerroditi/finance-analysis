import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import { useDemoMode } from "../context/DemoModeContext";
import { useBudgetAlertSettings } from "../hooks/useBudgetAlertSettings";
import { useConfirm, useNotify } from "../context/DialogContext";
import { useMoneyBasis, type MoneyBasis } from "../hooks/useMoneyBasis";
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
import { LoadError } from "../components/common/LoadError";
import { PendingButton } from "../components/common/PendingButton";
import { NumberInput } from "../components/common/NumberInput";

const CARD =
  "rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-5";

/** Each language under its own name, so it is readable whichever is on. */
const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "he", name: "עברית" },
];

const MONEY_BASES: MoneyBasis[] = ["net_cost", "cash_flow"];

const MIN_ALERT_PERCENT = 50;

/** A settings row that is on or off: the whole row is the switch. */
function SwitchRow({
  label,
  checked,
  onToggle,
  onColor = "bg-[var(--primary)]",
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  onColor?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-3 text-start"
    >
      <span className="type-label text-[var(--text-muted)]">
        {label}
      </span>
      <span
        className={`block shrink-0 w-9 h-5 rounded-full relative transition-colors ${
          checked ? onColor : "bg-[var(--surface-light)]"
        }`}
      >
        <span
          className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all shadow-sm ${
            checked ? "start-[calc(100%-18px)]" : "start-0.5"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * The share of a budget at which its alert fires, as a percentage.
 *
 * Every keystroke of "85" passes through "8", so what is typed is kept apart
 * from what is stored: a value under the minimum never becomes the setting,
 * and leaving the box on one brings the stored value back.
 */
function AlertThresholdInput({
  threshold,
  onChange,
}: {
  threshold: number;
  onChange: (threshold: number) => void;
}) {
  const [typed, setTyped] = useState<number | null>(null);
  return (
    <NumberInput
      min={MIN_ALERT_PERCENT}
      max={100}
      step={5}
      inputMode="numeric"
      allowNegative={false}
      value={typed ?? Math.round(threshold * 100)}
      onValueChange={(value) => {
        const percent = Math.min(100, value);
        setTyped(percent);
        if (percent >= MIN_ALERT_PERCENT) onChange(percent / 100);
      }}
      onBlur={() => setTyped(null)}
      className="w-16 bg-[var(--surface)] border border-[var(--surface-light)] rounded-md px-2 py-1 text-white text-sm outline-none focus:border-[var(--primary)] text-end"
    />
  );
}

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
  const { basis, setBasis } = useMoneyBasis();
  const confirm = useConfirm();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const [restoringFile, setRestoringFile] = useState<string | null>(null);

  const {
    data: backups = [],
    isPending: isBackupsLoading,
    isLoadingError: backupsFailed,
    refetch: refetchBackups,
  } = useQuery({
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
    <div className="space-y-1.5">
      <h1 className="type-page-title px-1">{t("settings.title")}</h1>
      <div className="grid grid-cols-1 items-start gap-1.5 lg:grid-cols-2">
        <div className="space-y-1.5">
          <section data-testid="settings-appearance" className={CARD}>
          <div className="space-y-5">
        {/* Language Toggle */}
        <div>
          <p className="type-label text-[var(--text-muted)] mb-2 block">
            {t("settings.language")}
          </p>
          <div role="group" aria-label={t("settings.language")} className="relative flex bg-[var(--surface-light)] rounded-lg p-1" dir="ltr">
            {/* Sliding highlight - always uses left/right to avoid RTL flip */}
            <div
              className="absolute top-1 bottom-1 w-[calc(50%-2px)] bg-[var(--primary-solid)] rounded-md shadow-sm transition-all duration-200"
              style={{ left: i18n.language === "en" ? "4px" : "calc(50% + 2px)" }}
            />
            {LANGUAGES.map(({ code, name }) => (
              <button
                key={code}
                type="button"
                lang={code}
                aria-pressed={i18n.language === code}
                onClick={() => void i18n.changeLanguage(code)}
                className={`relative z-10 flex-1 py-1.5 text-sm font-medium text-center rounded-md transition-colors ${
                  i18n.language === code ? "text-[var(--on-solid)]" : "text-[var(--text-muted)]"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        {/* Theme */}
        <div>
          <p className="type-label text-[var(--text-muted)] mb-2 block">
            {t("settings.theme")}
          </p>
          <div role="group" aria-label={t("settings.theme")} className="flex bg-[var(--surface-light)] rounded-lg p-1" data-testid="theme-toggle">
            {(["dark", "light"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                onClick={() => setTheme(option)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm font-medium transition-colors ${
                  theme === option
                    ? "bg-[var(--primary-solid)] text-white shadow-sm"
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
          <section data-testid="settings-money-basis" className={CARD}>
            <p className="type-label text-[var(--text-muted)] mb-2 block">{t("basis.title")}</p>
            <div
              role="group"
              aria-label={t("basis.title")}
              className="flex bg-[var(--surface-light)] rounded-lg p-1"
            >
              {MONEY_BASES.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={basis === option}
                  onClick={() => setBasis(option)}
                  className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
                    basis === option
                      ? "bg-[var(--primary-solid)] text-white shadow-sm"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {t(`basis.${option}`)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-2xs text-[var(--text-muted)]" data-testid="money-basis-help">
              {t(`basis.explain.${basis}`)}
            </p>
          </section>
          <section data-testid="settings-demo" className={CARD}>
        {/* Demo Mode Toggle */}
        <div>
          <SwitchRow
            label={t("settings.demoMode")}
            checked={isDemoMode}
            onToggle={() => void handleToggleDemoMode()}
            onColor="bg-amber-500"
          />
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
          <SwitchRow
            label={t("settings.budgetAlertsEnabled")}
            checked={alertsEnabled}
            onToggle={() => setAlertsEnabled(!alertsEnabled)}
          />
          {alertsEnabled && (
            <>
              <label className="flex items-center justify-between gap-3 rounded-lg bg-[var(--surface-light)] p-3">
                <span className="text-sm text-[var(--text-default)]">
                  {t("settings.budgetAlertsThreshold")}
                </span>
                <span className="flex items-center gap-1" dir="ltr">
                  <AlertThresholdInput
                    threshold={alertsThreshold}
                    onChange={setAlertsThreshold}
                  />
                  <span className="text-sm text-[var(--text-muted)]">%</span>
                </span>
              </label>
              <p className="text-2xs text-[var(--text-muted)]">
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
            <span className="type-label text-[var(--text-muted)]">
              {t("settings.backup")}
            </span>
            <PendingButton
              pending={createBackupMutation.isPending}
              onClick={() => createBackupMutation.mutate()}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[var(--primary-solid)] text-white hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {createBackupMutation.isPending
                ? t("settings.creatingBackup")
                : t("settings.createBackup")}
            </PendingButton>
          </div>

          {isBackupsLoading ? (
            <LoadingSpinner size="inline" />
          ) : backupsFailed ? (
            <LoadError size="inline" onRetry={refetchBackups} />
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
          <h2 className="type-label mb-3 text-[var(--text-muted)]">
            {t("settings.tabDashboard")}
          </h2>
          <DashboardLayoutManager />
        </section>
      </div>
    </div>
  );
}

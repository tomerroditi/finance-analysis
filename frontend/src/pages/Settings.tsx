import { useEffect, useId } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import {
  Bell,
  Database,
  Info,
  LayoutDashboard,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { AboutPanel } from "../components/settings/AboutPanel";
import { BackupsSetting } from "../components/settings/BackupsSetting";
import { BudgetAlertsSetting } from "../components/settings/BudgetAlertsSetting";
import { DashboardLayoutManager } from "../components/settings/DashboardLayoutManager";
import { DemoModeSetting } from "../components/settings/DemoModeSetting";
import { GeneralSettings } from "../components/settings/GeneralSettings";
import { NotificationsSection } from "../components/settings/NotificationsSection";
import { SettingsPanel, SettingsTabs } from "../components/settings/SettingsPrimitives";
import { UninstallSection } from "../components/settings/UninstallSection";
import { updatePushLanguage } from "../services/pushNotifications";

const TABS = ["general", "alerts", "dashboard", "data", "about"] as const;
type SettingsTabId = (typeof TABS)[number];

const TAB_ICONS = {
  general: SlidersHorizontal,
  alerts: Bell,
  dashboard: LayoutDashboard,
  data: Database,
  about: Info,
} satisfies Record<SettingsTabId, LucideIcon>;

/**
 * The Settings page: one tab per group of settings, each a card of rows. The
 * URL owns the open tab (`?tab=`), so it survives a refresh and can be linked
 * to. A new setting is a `SettingRow` (or `SettingSwitchRow`) in the tab it
 * belongs to, saying what it does under its name.
 */
export function Settings() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("tab");
  const active = TABS.find((tab) => tab === requested) ?? "general";
  const baseId = useId();

  // Notifications are written in the UI's language, which changes on another
  // tab than theirs. Does nothing while this browser is not subscribed.
  useEffect(() => {
    void updatePushLanguage(i18n.language).catch(() => undefined);
  }, [i18n.language]);

  return (
    <div className="space-y-4 pb-6">
      <h1 className="type-page-title px-2">{t("settings.title")}</h1>
      <div className="overflow-hidden rounded-xl border border-[var(--surface-light)]">
        <SettingsTabs
          label={t("settings.title")}
          tabs={TABS.map((id) => ({
            id,
            label: t(`settings.tabs.${id}`),
            icon: TAB_ICONS[id],
          }))}
          active={active}
          onSelect={(tab) => setSearchParams({ tab }, { replace: true })}
          baseId={baseId}
        />
      </div>
      <SettingsPanel tab={active} baseId={baseId} description={t(`settings.tabHelp.${active}`)}>
        {active === "general" && <GeneralSettings />}
        {active === "alerts" && (
          <>
            <BudgetAlertsSetting />
            <NotificationsSection />
          </>
        )}
        {active === "dashboard" && <DashboardLayoutManager />}
        {active === "data" && (
          <>
            <BackupsSetting />
            <DemoModeSetting />
          </>
        )}
        {active === "about" && (
          <>
            <AboutPanel />
            <UninstallSection />
          </>
        )}
      </SettingsPanel>
    </div>
  );
}

import { useTranslation } from "react-i18next";
import { Moon, Sun } from "lucide-react";
import { useMoneyBasis, type MoneyBasis } from "../hooks/useMoneyBasis";
import { useTheme } from "../hooks/useTheme";
import { AboutPanel } from "../components/settings/AboutPanel";
import { BackupsSetting } from "../components/settings/BackupsSetting";
import { BudgetAlertsSetting } from "../components/settings/BudgetAlertsSetting";
import { DashboardLayoutManager } from "../components/settings/DashboardLayoutManager";
import { DemoModeSetting } from "../components/settings/DemoModeSetting";
import { NotificationsSection } from "../components/settings/NotificationsSection";
import {
  SegmentedChoice,
  SettingRow,
  SettingsGroup,
} from "../components/settings/SettingsPrimitives";
import { UninstallSection } from "../components/settings/UninstallSection";

/** Each language under its own name, so it is readable whichever is on. */
const LANGUAGES = [
  { value: "en", label: "English", lang: "en" },
  { value: "he", label: "עברית", lang: "he" },
];

const MONEY_BASES: MoneyBasis[] = ["net_cost", "cash_flow"];

/**
 * The Settings page: groups of settings, each a name with one card of rows
 * beside it. A new setting is a `SettingRow` (or `SettingSwitchRow`) in the
 * group it belongs to, saying what it does under its name.
 */
export function Settings() {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { basis, setBasis } = useMoneyBasis();

  return (
    <div className="space-y-8 pb-6">
      <h1 className="type-page-title px-2">{t("settings.title")}</h1>

      <SettingsGroup
        title={t("settings.groups.general")}
        description={t("settings.groups.generalHelp")}
        data-testid="settings-general"
      >
        <SettingRow
          label={t("settings.language")}
          description={t("settings.languageHelp")}
          control={
            <SegmentedChoice
              label={t("settings.language")}
              options={LANGUAGES}
              value={i18n.language}
              onChange={(code) => void i18n.changeLanguage(code)}
            />
          }
        />
        <SettingRow
          label={t("settings.theme")}
          description={t("settings.themeHelp")}
          control={
            <SegmentedChoice
              data-testid="theme-toggle"
              label={t("settings.theme")}
              options={[
                { value: "dark", label: t("settings.themeDark"), icon: <Moon size={14} /> },
                { value: "light", label: t("settings.themeLight"), icon: <Sun size={14} /> },
              ]}
              value={theme}
              onChange={setTheme}
            />
          }
        />
        <SettingRow
          data-testid="settings-money-basis"
          label={t("basis.title")}
          description={<p data-testid="money-basis-help">{t(`basis.explain.${basis}`)}</p>}
          control={
            <SegmentedChoice
              label={t("basis.title")}
              options={MONEY_BASES.map((value) => ({ value, label: t(`basis.${value}`) }))}
              value={basis}
              onChange={setBasis}
            />
          }
        />
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.groups.alerts")}
        description={t("settings.groups.alertsHelp")}
      >
        <BudgetAlertsSetting />
        <NotificationsSection />
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.tabDashboard")}
        description={t("settings.dashboardLayoutHelp")}
        data-testid="settings-dashboard"
      >
        <DashboardLayoutManager />
      </SettingsGroup>

      <SettingsGroup
        title={t("settings.groups.data")}
        description={t("settings.groups.dataHelp")}
      >
        <BackupsSetting />
        <DemoModeSetting />
      </SettingsGroup>

      <SettingsGroup
        title={t("updates.aboutTitle")}
        description={t("settings.groups.aboutHelp")}
      >
        <AboutPanel />
        <UninstallSection />
      </SettingsGroup>
    </div>
  );
}

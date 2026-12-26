import { useTranslation } from "react-i18next";
import { Moon, Sun } from "lucide-react";
import { useMoneyBasis, type MoneyBasis } from "../../hooks/useMoneyBasis";
import { useTheme } from "../../hooks/useTheme";
import { SegmentedChoice, SettingRow } from "./SettingsPrimitives";

/** Each language under its own name, so it is readable whichever is on. */
const LANGUAGES = [
  { value: "en", label: "English", lang: "en" },
  { value: "he", label: "עברית", lang: "he" },
];

const MONEY_BASES: MoneyBasis[] = ["net_cost", "cash_flow"];

/** How the app looks and speaks, and how it counts money. */
export function GeneralSettings() {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { basis, setBasis } = useMoneyBasis();
  return (
    <>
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
    </>
  );
}

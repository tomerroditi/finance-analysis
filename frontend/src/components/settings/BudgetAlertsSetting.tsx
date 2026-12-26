import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useBudgetAlertSettings } from "../../hooks/useBudgetAlertSettings";
import { NumberInput } from "../common/NumberInput";
import { SettingSwitchRow } from "./SettingsPrimitives";

const MIN_ALERT_PERCENT = 50;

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
      className="w-16 rounded-md border border-[var(--surface-light)] bg-[var(--background)] px-2 py-1.5 text-end text-sm text-[var(--text)] outline-none focus:border-[var(--primary)]"
    />
  );
}

/** Whether budgets raise alerts, and how full one has to be to do it. */
export function BudgetAlertsSetting() {
  const { t } = useTranslation();
  const { enabled, threshold, setEnabled, setThreshold } = useBudgetAlertSettings();
  return (
    <SettingSwitchRow
      data-testid="settings-budget-alerts"
      label={t("settings.budgetAlertsEnabled")}
      description={t("settings.budgetAlertsHelp")}
      checked={enabled}
      onToggle={() => setEnabled(!enabled)}
    >
      {enabled && (
        <label className="flex items-center justify-between gap-3">
          <span className="text-sm">{t("settings.budgetAlertsThreshold")}</span>
          <span className="flex items-center gap-1.5" dir="ltr">
            <AlertThresholdInput threshold={threshold} onChange={setThreshold} />
            <span className="text-sm text-[var(--text-muted)]">%</span>
          </span>
        </label>
      )}
    </SettingSwitchRow>
  );
}

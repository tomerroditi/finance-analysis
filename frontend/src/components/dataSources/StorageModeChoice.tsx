import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { CredentialStorageMode } from "../../services/api";

interface StorageModeChoiceProps {
  value: CredentialStorageMode;
  onChange: (mode: CredentialStorageMode) => void;
  /** Whether the provider's login has a password; without one it isn't offered. */
  hasPassword: boolean;
}

/** Pick which of an account's login details the app may save. */
export function StorageModeChoice({ value, onChange, hasPassword }: StorageModeChoiceProps) {
  const { t } = useTranslation();
  const groupName = useId();
  const modes: CredentialStorageMode[] = hasPassword
    ? ["all", "no_password", "nothing"]
    : ["all", "nothing"];

  return (
    <fieldset className="space-y-2" data-testid="storage-mode">
      <legend className="type-label text-[var(--text-muted)] mb-2">
        {t("dataSources.storage.legend")}
      </legend>
      {modes.map((mode) => (
        <label
          key={mode}
          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
            value === mode
              ? "border-[var(--primary)] bg-[var(--primary)]/5"
              : "border-[var(--surface-light)] bg-[var(--surface-base)] hover:border-[var(--primary)]/40"
          }`}
        >
          <input
            type="radio"
            name={groupName}
            checked={value === mode}
            onChange={() => onChange(mode)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
          />
          <span className="text-start">
            <span className="block text-sm font-bold text-white">
              {t(`dataSources.storage.${mode}.title`)}
            </span>
            <span className="block mt-0.5 text-xs text-[var(--text-muted)] leading-relaxed">
              {t(`dataSources.storage.${mode}.desc`)}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

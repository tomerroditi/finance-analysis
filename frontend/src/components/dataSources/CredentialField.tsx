import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff } from "lucide-react";
import {
  INTERNATIONAL_PHONE_PROVIDERS,
  ISRAEL_DIAL_PREFIX,
  isValidIsraeliMobile,
  toInternationalMobile,
  toSubscriberDigits,
} from "../../utils/phoneNumbers";

// Sentinel the backend returns in place of stored secrets; sending it back
// on save keeps the stored value (see backend CredentialsService.MASK_SENTINEL).
const MASKED_VALUE = "__unchanged__";

interface CredentialFieldProps {
  id: string;
  provider: string;
  /** The provider's name for the field (`username`, `card6Digits`, …). */
  field: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  optional?: boolean;
  autoComplete?: string;
}

/** One login detail of a provider: a labelled box, masked when it is a secret. */
export function CredentialField({
  id,
  provider,
  field,
  value,
  onChange,
  disabled = false,
  optional = false,
  autoComplete,
}: CredentialFieldProps) {
  const { t } = useTranslation();
  const [isShown, setIsShown] = useState(false);
  const [wasLeft, setWasLeft] = useState(false);

  // Known credential fields get a translated label; unknown fields fall back
  // to humanized camelCase.
  const label = (
    <label htmlFor={id} className="type-label block text-[var(--text-muted)] mb-2">
      {t(`dataSources.fields.${field}`, {
        defaultValue: field.replace(/([A-Z])/g, " $1"),
      })}
      {optional && ` (${t("dataSources.storage.optional")})`}
    </label>
  );

  if (field === "phoneNumber" && INTERNATIONAL_PHONE_PROVIDERS.has(provider)) {
    // Legacy accounts may hold the local 05X form; normalize before judging it.
    const showError =
      wasLeft && !disabled && !!value && !isValidIsraeliMobile(toInternationalMobile(value));
    return (
      <div>
        {label}
        {/* The dial prefix is fixed chrome, so the pair is always LTR —
            "+972" must lead even in Hebrew. */}
        <div
          dir="ltr"
          className={`flex items-stretch bg-[var(--surface-base)] border rounded-xl transition-all focus-within:border-[var(--primary)] ${
            showError ? "border-red-500/60" : "border-[var(--surface-light)]"
          }`}
        >
          <span className="flex items-center ps-4 pe-2 font-medium text-[var(--text-muted)] select-none">
            {ISRAEL_DIAL_PREFIX}
          </span>
          <input
            id={id}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            disabled={disabled}
            placeholder={t("dataSources.phoneLocalPlaceholder")}
            aria-invalid={showError}
            aria-describedby={showError ? `${id}-error` : undefined}
            className="min-w-0 flex-1 bg-transparent pe-4 py-3.5 outline-none font-medium disabled:opacity-50"
            value={toSubscriberDigits(value)}
            onBlur={() => setWasLeft(true)}
            onChange={(e) => onChange(toInternationalMobile(e.target.value))}
          />
        </div>
        {showError && (
          <p id={`${id}-error`} className="mt-1.5 text-xs text-red-400">
            {t("dataSources.invalidIsraeliMobile")}
          </p>
        )}
      </div>
    );
  }

  const isSensitive =
    field.toLowerCase().includes("password") || field.toLowerCase().includes("secret");
  const isMasked = value === MASKED_VALUE;
  return (
    <div>
      {label}
      <div className="relative">
        <input
          id={id}
          type={isSensitive && (isMasked || !isShown) ? "password" : "text"}
          autoComplete={autoComplete}
          disabled={disabled}
          className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-50 pe-12"
          value={value}
          onFocus={(e) => {
            if (isSensitive && isMasked) e.target.select();
          }}
          onChange={(e) => onChange(e.target.value)}
        />
        {isSensitive && !isMasked && (
          <button
            type="button"
            onClick={() => setIsShown((shown) => !shown)}
            className="absolute end-4 top-1/2 -translate-y-1/2 p-2 text-[var(--text-muted)] hover:text-white transition-colors"
            title={isShown ? t("common.hide") : t("common.show")}
          >
            {isShown ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        )}
      </div>
    </div>
  );
}

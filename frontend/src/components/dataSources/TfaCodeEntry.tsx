import { useTranslation } from "react-i18next";
import { Smartphone } from "lucide-react";
import { PendingButton } from "../common/PendingButton";
import type { ResendError } from "../../hooks/useScraping";
import { humanizeProvider } from "../../utils/textFormatting";

interface TfaCodeEntryProps {
  provider: string;
  code: string;
  onCodeChange: (code: string) => void;
  onSubmit: (code: string) => void;
  onResend: () => void;
  isPending: boolean;
  /** Seconds until another code may be asked for; 0 when it may be now. */
  resendCooldown: number;
  resendErrorInfo: ResendError | undefined;
}

/** The one-time-code row of an account whose sync is waiting for its code. */
export function TfaCodeEntry({
  provider,
  code,
  onCodeChange,
  onSubmit,
  onResend,
  isPending,
  resendCooldown,
  resendErrorInfo,
}: TfaCodeEntryProps) {
  const { t } = useTranslation();

  const submitCode = () => {
    if (code) onSubmit(code);
  };

  // Rate-limit detail is the backend's own actionable wait-and-retry hint —
  // show it verbatim. Everything else gets a translated message (backend
  // strings are English-only and not meant for direct display).
  const resendError = resendErrorInfo
    ? resendErrorInfo.kind === "rate_limited" && resendErrorInfo.detail
      ? resendErrorInfo.detail
      : resendErrorInfo.kind === "expired"
        ? t("dataSources.resendProcessExpired")
        : t("dataSources.resendFailed")
    : undefined;

  return (
    <div className="mt-3 md:mt-4 pt-3 md:pt-4 border-t border-amber-500/20">
      <div className="flex flex-col md:flex-row items-start md:items-center gap-3">
        <Smartphone className="text-amber-400 shrink-0" size={18} />
        <span className="text-xs text-amber-300">
          {t("dataSources.enter2faCode")} <span className="text-white font-bold">{humanizeProvider(provider)}</span>
        </span>
        <div className="flex items-center gap-2 ms-auto">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={t("dataSources.enter2faCodePlaceholder")}
            maxLength={10}
            className="w-28 bg-black/40 border border-amber-500/30 rounded-lg px-3 py-1.5 text-sm font-mono text-center outline-none focus:border-amber-400 text-white"
            value={code}
            onChange={(e) => onCodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitCode();
            }}
          />
          <PendingButton
            pending={isPending}
            onClick={submitCode}
            disabled={!code}
            className="px-3 py-1.5 rounded-lg bg-amber-500 text-black text-xs font-bold hover:bg-amber-400 transition-all disabled:opacity-50"
          >
            {t("dataSources.verify")}
          </PendingButton>
          <button
            onClick={onResend}
            disabled={resendCooldown > 0}
            className="px-3 py-1.5 rounded-lg bg-white/10 text-white text-xs font-bold hover:bg-white/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {resendCooldown > 0
              ? t("dataSources.resendIn", { seconds: resendCooldown })
              : t("dataSources.resend")}
          </button>
        </div>
      </div>
      {!!resendError && (
        <p className="mt-2 text-xs text-red-400 font-medium" dir="auto">
          {resendError}
        </p>
      )}
    </div>
  );
}

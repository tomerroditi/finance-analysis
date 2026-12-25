import { useEffect, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Smartphone } from "lucide-react";
import { Modal } from "./common/Modal";
import { LoadingSpinner } from "./common/LoadingSpinner";
import { PendingButton } from "./common/PendingButton";
import { useScraping } from "../hooks/useScraping";
import type { Account } from "../hooks/useScraping";
import { hydrateActiveScrapes } from "../hooks/useScrapingPoller";
import { useScrapingStore } from "../stores/scrapingStore";
import { useNotify } from "../context/DialogContext";
import { consumeNavigationIntent } from "../utils/navigationIntents";
import { closeOtpNotifications } from "../services/pushNotifications";
import { humanizeProvider } from "../utils/textFormatting";

/**
 * The one-time-code prompt a push notification opens.
 *
 * An automatic sync parks on its provider's OTP prompt with nobody looking,
 * and the backend pushes a notification linking to
 * `/data-sources?otp=<process_id>`. That link opens this dialog straight
 * away — on top of the account list, on any device — so entering the code is
 * the whole visit. `?otp=` is an action, so it runs once per history entry
 * (`consumeNavigationIntent`); Back to the entry does not reopen it.
 *
 * Also relays the service worker's "open this URL" message: tapping a
 * notification while the app is already open moves the open app (keeping its
 * state) instead of loading a second copy.
 */
export function OtpPrompt() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const notify = useNotify();
  const [searchParams] = useSearchParams();
  const { key: entryKey } = useLocation();
  const requested = Number(searchParams.get("otp"));
  const [processId, setProcessId] = useState<number | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [looked, setLooked] = useState(false);
  const [code, setCode] = useState("");
  const runningScrapers = useScrapingStore((s) => s.runningScrapers);
  const {
    submitTfa,
    resendTfa,
    tfaIsPending,
    getScraperForAccount,
    resendCooldownRemaining,
  } = useScraping();

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | undefined;
      if (data?.type === "fad-open" && typeof data.url === "string" && data.url.startsWith("/")) {
        navigate(data.url);
      }
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, [navigate]);

  useEffect(() => {
    if (!Number.isInteger(requested) || requested <= 0) return;
    if (!consumeNavigationIntent(entryKey, "otp")) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setProcessId(requested);
    setAccount(null);
    setLooked(false);
    setCode("");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [entryKey, requested]);

  // Kept apart from the intent above: that one runs once per history entry,
  // so a StrictMode re-run (or any re-render) must not be what loads it.
  useEffect(() => {
    if (processId === null) return;
    let cancelled = false;
    void hydrateActiveScrapes(() => cancelled).then(() => {
      if (!cancelled) setLooked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [processId]);

  // Follow the account rather than the process: a resend on a browser
  // provider relaunches the scrape under a new process id.
  const byId = processId !== null ? runningScrapers[processId] : undefined;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (byId && !account) setAccount(byId.account);
  }, [byId, account]);
  const scraper = account ? getScraperForAccount(account) : byId;

  const isOpen = processId !== null;
  const close = () => {
    setProcessId(null);
    setAccount(null);
  };

  const submit = async () => {
    if (!scraper || !code.trim() || tfaIsPending) return;
    if (!(await submitTfa(scraper, code.trim()))) {
      notify.error(t("dataSources.tfaSubmitFailed"));
      return;
    }
    void closeOtpNotifications();
    notify.success(t("otpPrompt.sent", { account: scraper.account.account_name }));
    close();
  };

  const status = scraper?.status;
  const waiting = status === "waiting_for_2fa" || status === "in_progress";
  const cooldown = scraper ? resendCooldownRemaining(scraper.process_id) : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={t("otpPrompt.title")}
      titleIcon={<Smartphone size={18} className="text-amber-400" />}
      maxWidth="sm"
    >
      <div className="p-4 md:p-6 space-y-4" data-testid="otp-prompt">
        {!scraper && !looked ? (
          <LoadingSpinner size="inline" />
        ) : !scraper || !waiting ? (
          <p className="text-sm text-[var(--text-muted)]">
            {status === "success"
              ? t("otpPrompt.alreadySynced")
              : t("otpPrompt.expired")}
          </p>
        ) : (
          <>
            <p className="text-sm text-[var(--text-muted)]">
              {t("otpPrompt.body", {
                provider: humanizeProvider(scraper.account.provider),
              })}{" "}
              <span className="font-semibold text-[var(--text)]" dir="auto">
                {scraper.account.account_name}
              </span>
            </p>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label={t("otpPrompt.codeLabel")}
              placeholder={t("dataSources.enter2faCodePlaceholder")}
              maxLength={10}
              className="w-full bg-black/40 border border-amber-500/30 rounded-lg px-3 py-2.5 text-lg font-mono tracking-widest text-center outline-none focus:border-amber-400 text-white"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submit();
              }}
            />
            {status === "in_progress" && (
              <p className="text-xs text-[var(--text-muted)]">{t("otpPrompt.waitingForProvider")}</p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void resendTfa(scraper)}
                disabled={cooldown > 0 || status !== "waiting_for_2fa"}
                className="flex-1 px-3 py-2 rounded-lg bg-white/10 text-[var(--text)] text-sm font-semibold hover:bg-white/20 transition-colors disabled:opacity-50"
              >
                {cooldown > 0
                  ? t("dataSources.resendIn", { seconds: cooldown })
                  : t("dataSources.resend")}
              </button>
              <PendingButton
                pending={tfaIsPending}
                onClick={() => void submit()}
                disabled={!code.trim()}
                className="flex-1 px-3 py-2 rounded-lg bg-amber-500 text-black text-sm font-bold hover:bg-amber-400 transition-colors disabled:opacity-50"
              >
                {t("dataSources.verify")}
              </PendingButton>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

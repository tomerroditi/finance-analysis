import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Database, RefreshCw } from "lucide-react";
import { Modal } from "../common/Modal";
import { PendingButton } from "../common/PendingButton";
import { ProviderLogo } from "../common/ProviderLogo";
import { ScrapeErrorTooltip } from "../common/ScrapeErrorTooltip";
import { TfaCodeEntry } from "../dataSources/TfaCodeEntry";
import { useNotify } from "../../context/DialogContext";
import { useScraping } from "../../hooks/useScraping";
import { useStaleSources } from "../../hooks/useStaleSources";
import { overdueDetailKey } from "../../utils/lastScrapes";
import { formatRelativeDate } from "../../utils/dateFormatting";
import { humanizeProvider } from "../../utils/textFormatting";

/**
 * The accounts that stopped syncing, synced from where they were noticed.
 *
 * The list is the accounts that were waiting when the dialog opened: one that
 * syncs stays, marked as synced, rather than dropping out from under the
 * reader. A sync that needs a one-time code asks for it on the account's row.
 * Syncs belong to the app, not the dialog, so closing it stops none of them.
 */
export function StaleSourcesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const notify = useNotify();
  const { waiting, dismissAll } = useStaleSources();
  const [accounts] = useState(waiting);
  const [openedAt] = useState(() => Date.now());
  const [codes, setCodes] = useState<Record<number, string>>({});
  const {
    scrapeAll,
    submitTfa,
    resendTfa,
    getScraperForAccount,
    tfaIsPending,
    resendCooldownRemaining,
    resendErrors,
  } = useScraping();

  const rows = accounts.map((account) => {
    const scraper = getScraperForAccount(account);
    const stillWaiting = waiting.some(
      (s) =>
        s.service === account.service &&
        s.provider === account.provider &&
        s.account_name === account.account_name,
    );
    return {
      account,
      scraper,
      syncing: scraper?.status === "in_progress" || scraper?.status === "waiting_for_2fa",
      // A finished sync shows at once, ahead of the refetch that clears the
      // account's reminder; a success from before then is an earlier spell's.
      synced:
        !stillWaiting ||
        (scraper?.status === "success" && scraper.last_updated >= openedAt),
    };
  });
  const left = rows.filter((row) => !row.synced);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("dataSources.staleTitle")}
      titleIcon={<Database size={18} className="text-rose-400" />}
      maxWidth="xl"
    >
      <div data-testid="stale-sources-dialog" className="space-y-4 p-4 md:p-6">
        <p className="text-sm text-[var(--text-muted)]">{t(overdueDetailKey(accounts))}</p>

        <ul className="space-y-2">
          {rows.map(({ account, scraper, syncing, synced }) => (
            <li
              key={`${account.service}|${account.provider}|${account.account_name}`}
              data-testid="stale-source"
              className="rounded-xl border border-[var(--surface-light)] bg-[var(--background)]/40 p-3"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white p-1.5 text-gray-700">
                  <ProviderLogo
                    provider={account.provider}
                    service={account.service}
                    size={28}
                    alt={humanizeProvider(account.provider)}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="type-item-title truncate" dir="auto">{account.account_name}</p>
                  <p className="truncate text-xs text-[var(--text-muted)]">
                    {humanizeProvider(account.provider)}
                    {" · "}
                    {account.last_scrape_date
                      ? formatRelativeDate(account.last_scrape_date)
                      : t("dataSources.neverSynced")}
                  </p>
                </div>
                {scraper?.status === "failed" && (
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-red-400">
                    {t("dataSources.failed")}
                    {(!!scraper.error_message || !!scraper.error_type) && (
                      <ScrapeErrorTooltip
                        message={scraper.error_message}
                        errorType={scraper.error_type}
                      />
                    )}
                  </span>
                )}
                {synced ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-400">
                    <CheckCircle2 size={14} /> {t("dataSources.synced")}
                  </span>
                ) : (
                  <PendingButton
                    pending={syncing}
                    icon={<RefreshCw size={14} />}
                    spinnerSize={14}
                    onClick={() => scrapeAll([account])}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/40 px-3 py-2 text-xs font-semibold transition-colors hover:bg-[var(--surface-light)] disabled:opacity-60"
                  >
                    {syncing ? t("dataSources.scraping") : t("dataSources.syncStale")}
                  </PendingButton>
                )}
              </div>
              {scraper?.status === "waiting_for_2fa" && (
                <TfaCodeEntry
                  provider={account.provider}
                  code={codes[scraper.process_id] ?? ""}
                  onCodeChange={(code) =>
                    setCodes((prev) => ({ ...prev, [scraper.process_id]: code }))
                  }
                  onSubmit={(code) => {
                    void submitTfa(scraper, code).then((sent) => {
                      if (!sent) notify.error(t("dataSources.tfaSubmitFailed"));
                    });
                  }}
                  onResend={() => void resendTfa(scraper)}
                  isPending={tfaIsPending}
                  resendCooldown={resendCooldownRemaining(scraper.process_id)}
                  resendErrorInfo={resendErrors[scraper.process_id]}
                />
              )}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4 text-xs font-medium text-[var(--text-muted)]">
            {left.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  dismissAll();
                  onClose();
                }}
                className="py-2 transition-colors hover:text-[var(--text-default)]"
              >
                {t("dataSources.dismissStale")}
              </button>
            )}
            <Link to="/data-sources" className="py-2 transition-colors hover:text-[var(--text-default)]">
              {t("dataSources.manageAccounts")}
            </Link>
          </div>
          {left.length === 0 ? (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[var(--primary-solid)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--primary-solid-hover)]"
            >
              {t("common.done")}
            </button>
          ) : (
            left.length > 1 && (
              <PendingButton
                pending={left.every((row) => row.syncing)}
                icon={<RefreshCw size={16} />}
                spinnerSize={16}
                onClick={() => scrapeAll(left.map((row) => row.account))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary-solid)] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[var(--primary-solid-hover)] disabled:opacity-60"
              >
                {t("dataSources.scrapeAll")}
              </PendingButton>
            )
          )}
        </div>
      </div>
    </Modal>
  );
}

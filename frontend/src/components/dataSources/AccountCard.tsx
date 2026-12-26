import { useTranslation } from "react-i18next";
import {
  Ban,
  Trash2,
  Edit2,
  Eye,
  DollarSign,
  RefreshCw,
  Smartphone,
  XCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  KeyRound,
  AlertTriangle,
  CalendarClock,
  Landmark,
} from "lucide-react";
import type {
  BankBalance,
  CardBilling,
  CardBillingLogin,
  CredentialAccount,
  SyncSchedule,
} from "../../services/api";
import { AutoSyncChip } from "./AutoSyncSchedule";
import { TfaCodeEntry } from "./TfaCodeEntry";
import type { ResendError, ScraperState } from "../../hooks/useScraping";
import { ProviderLogo } from "../common/ProviderLogo";
import { ScrapeErrorTooltip } from "../common/ScrapeErrorTooltip";
import { humanizeProvider, isolateLtr } from "../../utils/textFormatting";
import { formatDate, formatMonthYear, formatRelativeDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { CARD_ACTION, RowActionsMenu, RowMenuItem } from "../transactions/RowActionsMenu";

interface AccountCardProps {
  acc: CredentialAccount;
  scraper: ScraperState | undefined;
  lastScrapeDate: string | null | undefined;
  balance: BankBalance | undefined;
  /** A card login's cards: when each bills and which bank account pays it. */
  cardBilling?: CardBillingLogin;
  onSetCardCanceled: (card: CardBilling, canceled: boolean) => void;
  /** Whether this account was scraped today (gates balance entry + badge). */
  scrapedToday: boolean;
  /** Whether this account has gone over a week without a successful sync. */
  needsSync: boolean;
  /** Whether this source is picked for the toolbar's multi-source scrape. */
  selected: boolean;
  onToggleSelected: (selected: boolean) => void;
  tfaIsPending: boolean;
  tfaCode: string;
  onTfaCodeChange: (code: string) => void;
  onSubmitTfa: (code: string) => void;
  onResendTfa: () => void;
  resendCooldownRemaining: number;
  resendErrorInfo: ResendError | undefined;
  onStartScrape: () => void;
  onAbortScrape: () => void;
  onOpenBalanceModal: () => void;
  /** Which of the details buttons is waiting for the account's details. */
  opening: "view" | "edit" | null;
  onView: () => void;
  onEdit: () => void;
  /** Requests disconnection — the page opens the keep-or-delete-data modal. */
  onDelete: () => void;
  /** The account's automatic-sync schedule, once loaded. */
  schedule?: SyncSchedule;
  onEditSchedule: () => void;
}

/** One connected-account row on the Data Sources page: provider identity,
 * bank balance chip, scraping status/actions, and the inline 2FA section. */
export function AccountCard({
  acc,
  scraper,
  lastScrapeDate,
  balance,
  cardBilling,
  onSetCardCanceled,
  scrapedToday,
  needsSync,
  selected,
  onToggleSelected,
  tfaIsPending,
  tfaCode,
  onTfaCodeChange,
  onSubmitTfa,
  onResendTfa,
  resendCooldownRemaining,
  resendErrorInfo,
  onStartScrape,
  onAbortScrape,
  onOpenBalanceModal,
  opening,
  onView,
  onEdit,
  onDelete,
  schedule,
  onEditSchedule,
}: AccountCardProps) {
  const { t } = useTranslation();
  const isActive =
    scraper && (scraper.status === "in_progress" || scraper.status === "waiting_for_2fa");

  const cards = acc.service === "credit_cards" ? (cardBilling?.cards ?? []) : [];
  // A canceled card leaves the list; only the menu still names it, to restore it.
  const cardsInUse = cards.filter((card) => !card.canceled);
  const canceledCards = cards.filter((card) => card.canceled);

  return (
    <div
      className={`group bg-[var(--surface)] rounded-2xl border p-3 md:p-5 hover:shadow-xl transition-all ${
        needsSync
          ? "border-amber-500/50"
          : "border-[var(--surface-light)] hover:border-[var(--primary)]/30"
      }`}
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-0">
      <div className="flex items-center gap-3 md:gap-5">
        <div className="w-14 h-14 shrink-0 rounded-2xl bg-white flex items-center justify-center p-2 text-gray-700">
          <ProviderLogo
            provider={acc.provider}
            service={acc.service}
            size={40}
            alt={humanizeProvider(acc.provider)}
          />
        </div>
        {/* Picks this source for the toolbar's scrape button. Selecting
            nothing keeps that button's "scrape everything" default, so the
            checkbox is purely additive — see DataSources's handleScrape. */}
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onToggleSelected(e.target.checked)}
          aria-label={t("dataSources.selectForScrape", { name: acc.account_name })}
          data-testid="select-source"
          className="w-4 h-4 shrink-0 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
        />
        <div>
          {/* Wraps rather than squeezes: on a narrow card the provider badge
              drops to its own line instead of breaking the account name in
              two. */}
          <div className="flex flex-wrap items-center gap-2 mb-0.5">
            <h3 className="type-card-title text-white capitalize">
              {acc.account_name}
            </h3>
            <span className="type-label whitespace-nowrap shrink-0 px-2 py-0.5 rounded bg-[var(--surface-light)] text-[var(--text-muted)]">
              {humanizeProvider(acc.provider)}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-1.5">
            <AutoSyncChip
              schedule={schedule}
              onEdit={onEditSchedule}
              asksAtSync={!!acc.ask_at_sync?.length}
            />
            {needsSync && (
              <span
                data-testid="needs-sync-badge"
                className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400"
              >
                <AlertTriangle size={12} />
                <span className="text-2xs font-semibold">{t("dataSources.needsSync")}</span>
              </span>
            )}
            {!!acc.needs_reentry && (
              <button
                onClick={onEdit}
                data-testid="needs-reentry-badge"
                className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 hover:bg-amber-500/25 transition-colors"
                title={t("dataSources.needsReentryHint")}
              >
                <KeyRound size={12} />
                <span className="text-2xs font-semibold">{t("dataSources.needsReentry")}</span>
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 md:gap-4">
        {/* Balance and scrape status share one line, which on mobile pushes
            the action buttons onto their own row. Bank cards always looked
            like this because the balance filled that line; without it a
            credit-card or insurance card let "Yesterday" ride along beside
            the buttons. The full-width line gives every service the same
            two-row shape. */}
        <div className="flex w-full md:w-auto items-center gap-3 md:gap-4">
        {acc.service === "banks" ? (
          <div className="md:w-[160px] flex items-center gap-2 md:justify-end">
            {balance ? (
              <span className="flex items-baseline gap-1.5">
                <span className="text-xs text-[var(--text-muted)]">
                  {t("dataSources.balanceLabel")}
                </span>
                <span
                  className="text-sm font-semibold text-amber-400"
                  data-testid="bank-balance"
                  title={
                    balance.balance_source === "scraped"
                      ? t("dataSources.balanceFromBank")
                      : balance.last_manual_update
                        ? t("dataSources.balanceEnteredManually", {
                            date: balance.last_manual_update,
                          })
                        : undefined
                  }
                >
                  {formatCurrency(balance.balance)}
                </span>
              </span>
            ) : (
              <span className="text-xs text-[var(--text-muted)] italic">
                {t("dataSources.noBalanceSet")}
              </span>
            )}
            <button
              onClick={onOpenBalanceModal}
              disabled={!scrapedToday}
              className={`p-1.5 rounded-lg transition-all ${
                scrapedToday
                  ? "bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                  : "bg-[var(--surface-light)] text-[var(--text-muted)] cursor-not-allowed opacity-50"
              }`}
              title={
                scrapedToday
                  ? t("dataSources.setBalance")
                  : t("dataSources.scrapeFirstToSetBalance")
              }
            >
              <DollarSign size={16} />
            </button>
          </div>
        ) : (
          // Desktop keeps the balance column reserved so every card's status
          // lines up down the page; on mobile an empty box would only add a
          // stray gap before the status.
          <div className="hidden md:block md:w-[160px]" />
        )}

        {/* Scraping Status */}
        <div className="flex items-center gap-2 md:min-w-[100px] ms-auto md:justify-end">
          {scraper?.status === "in_progress" && (
            <div className="flex items-center gap-1.5">
              <RefreshCw size={14} className="animate-spin text-blue-400 shrink-0" />
              <span className="text-xs font-semibold text-blue-400">
                {t("dataSources.scraping")}
              </span>
            </div>
          )}
          {scraper?.status === "waiting_for_2fa" && (
            <div className="flex items-center gap-1.5">
              <Smartphone size={14} className="text-amber-400 animate-pulse" />
              <span className="text-xs font-semibold text-amber-400">{t("dataSources.tfaRequired")}</span>
            </div>
          )}
          {scraper?.status === "success" && (
            <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30">
              <CheckCircle2 size={12} className="text-emerald-400" />
              <span className="text-2xs font-semibold text-emerald-400">{t("dataSources.synced")}</span>
            </div>
          )}
          {scraper?.status === "failed" && (
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-red-400">{t("dataSources.failed")}</span>
              {/* Rendered whenever either half is present: a category with no
                  detail still yields a useful explanation, and a legacy row with
                  only a message still shows that message. */}
              {(!!scraper.error_message || !!scraper.error_type) && (
                <ScrapeErrorTooltip
                  message={scraper.error_message}
                  errorType={scraper.error_type}
                />
              )}
            </div>
          )}
          {scraper?.status === "canceled" && (
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-500/15 border border-slate-500/30"
              title={t("dataSources.abortedHint")}
              data-testid="scrape-aborted-badge"
            >
              <Ban size={12} className="text-slate-300" />
              <span className="text-2xs font-semibold text-slate-300">{t("dataSources.aborted")}</span>
            </div>
          )}
          {(!scraper || !["in_progress", "waiting_for_2fa", "success", "failed", "canceled"].includes(scraper.status)) && (
            <>
              {!lastScrapeDate ? (
                <span className="text-2xs text-[var(--text-muted)] italic">{t("dataSources.neverSynced")}</span>
              ) : scrapedToday ? (
                <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30">
                  <CheckCircle2 size={12} className="text-emerald-400" />
                  <span className="text-2xs font-semibold text-emerald-400">{t("dataSources.synced")}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1 text-[var(--text-muted)]">
                  <Clock size={12} />
                  <span className="text-2xs">{formatRelativeDate(lastScrapeDate)}</span>
                </div>
              )}
            </>
          )}
        </div>
        </div>

        <div className="flex w-full md:w-auto items-center justify-between gap-2">
          {/* Scrape / Abort Button. Deliberately gated on THIS account only —
              scrapers run concurrently backend-side (single-flight is
              per-account, see ScrapingService.start_scraping_single), so one
              account mid-scrape must not disable every other card's button. */}
          {isActive ? (
            <button
              type="button"
              onClick={onAbortScrape}
              className={`${CARD_ACTION} text-red-400`}
              title={t("dataSources.abortScraping")}
            >
              <XCircle size={16} /> {t("dataSources.abortScraping")}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartScrape}
              className={CARD_ACTION}
              title={t("dataSources.scrapeThisSource")}
              aria-label={t("dataSources.scrapeThisSource")}
            >
              <RefreshCw size={16} /> {t("dataSources.syncAccount")}
            </button>
          )}
          <RowActionsMenu size="card" busy={opening !== null}>
            {(closeMenu) => (
              <>
                <RowMenuItem
                  icon={<Eye size={15} />}
                  label={t("dataSources.viewDetails")}
                  onClick={() => {
                    closeMenu();
                    onView();
                  }}
                />
                <RowMenuItem
                  icon={<Edit2 size={15} />}
                  label={t("dataSources.editAccount")}
                  onClick={() => {
                    closeMenu();
                    onEdit();
                  }}
                />
                {[...cardsInUse, ...canceledCards].map((card) => (
                  <RowMenuItem
                    key={card.account_number}
                    icon={card.canceled ? <CreditCard size={15} /> : <Ban size={15} />}
                    label={t(
                      card.canceled ? "dataSources.restoreCard" : "dataSources.markCardCanceled",
                      {
                        card: card.account_number
                          ? isolateLtr(`•••• ${card.account_number}`)
                          : t("dataSources.unnumberedCard"),
                      },
                    )}
                    onClick={() => {
                      closeMenu();
                      onSetCardCanceled(card, !card.canceled);
                    }}
                  />
                ))}
                <RowMenuItem
                  destructive
                  icon={<Trash2 size={15} />}
                  label={t("dataSources.disconnectAccount")}
                  // Confirmation lives in the page's DisconnectAccountModal:
                  // the user must pick keep-data vs delete-data there, which a
                  // boolean confirm() dialog can't express.
                  onClick={() => {
                    closeMenu();
                    onDelete();
                  }}
                />
              </>
            )}
          </RowActionsMenu>
        </div>
      </div>
      </div>

      {acc.service === "banks" &&
        balance?.balance_source === "scraped" &&
        Math.abs(balance.last_drift ?? 0) >= 1 && (
          <p
            className="mt-2 flex items-start gap-1.5 text-2xs text-amber-400"
            data-testid="balance-drift"
            title={t("dataSources.balanceDriftHint")}
          >
            <AlertTriangle size={12} className="shrink-0 mt-0.5" />
            <span>
              {t(
                (balance.last_drift ?? 0) > 0
                  ? "dataSources.balanceDriftMore"
                  : "dataSources.balanceDriftLess",
                { amount: formatCurrency(Math.abs(balance.last_drift ?? 0)) },
              )}
            </span>
          </p>
        )}

      {cardsInUse.length > 0 && (
        <ul className="mt-2 space-y-1" data-testid="card-billing">
          {cardsInUse.map((card) => (
            <CardBillingRow key={card.account_number} card={card} />
          ))}
        </ul>
      )}

      {scraper?.status === "waiting_for_2fa" && (
        <TfaCodeEntry
          provider={acc.provider}
          code={tfaCode}
          onCodeChange={onTfaCodeChange}
          onSubmit={onSubmitTfa}
          onResend={onResendTfa}
          isPending={tfaIsPending}
          resendCooldown={resendCooldownRemaining}
          resendErrorInfo={resendErrorInfo}
        />
      )}
    </div>
  );
}

/**
 * One card's billing line: its last digits, billing day (marked when only
 * estimated), next bill, and the bank account paying it. A card whose billing
 * day changed names the earlier days in the day's tooltip.
 */
function CardBillingRow({ card }: { card: CardBilling }) {
  const { t } = useTranslation();
  const estimated = card.billing_day_source !== "reported";
  const history =
    card.changes.length > 1
      ? card.changes
          .map((run) =>
            t("dataSources.billingDayRun", {
              day: run.day,
              from: formatMonthYear(`${run.from}-01`),
              to: formatMonthYear(`${run.to}-01`),
            }),
          )
          .join("\n")
      : undefined;
  return (
    <li
      data-testid="card-billing-row"
      className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-2xs text-[var(--text-muted)]"
    >
      {!!card.account_number && (
        <span className="font-semibold text-[var(--text-default)]" dir="ltr">
          •••• {card.account_number}
        </span>
      )}
      <span
        className="inline-flex items-center gap-1"
        data-testid="card-billing-day"
        title={
          estimated
            ? t(`dataSources.billingDayEstimated.${card.billing_day_source}`)
            : history
        }
      >
        <CalendarClock size={12} className="shrink-0" />
        {t(estimated ? "dataSources.billingDayAbout" : "dataSources.billingDay", {
          day: card.billing_day,
        })}
        {card.changes.length > 1 && (
          <span className="text-amber-400" data-testid="card-billing-changed">
            {t("dataSources.billingDayChanged")}
          </span>
        )}
      </span>
      <span>{t("dataSources.nextBill", { date: formatDate(card.next_billing_date) })}</span>
      <span
        className="inline-flex items-center gap-1"
        data-testid="card-paid-from"
        title={card.paid_from ? t("dataSources.paidFromHint") : undefined}
      >
        <Landmark size={12} className="shrink-0" />
        {card.paid_from
          ? t("dataSources.paidFrom", {
              account: `${humanizeProvider(card.paid_from.provider)} · ${card.paid_from.account_name}`,
            })
          : t("dataSources.paidFromUnknown")}
      </span>
    </li>
  );
}

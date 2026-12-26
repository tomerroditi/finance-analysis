import { Fragment, useState, useId, useRef } from "react";
import { isToday } from "date-fns/isToday";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useScrollLock } from "../hooks/useScrollLock";
import { useBackToClose } from "../hooks/useBackToClose";
import { useEscapeToClose } from "../hooks/useEscapeToClose";
import { useDialogFocus } from "../hooks/useDialogFocus";
import {
  Plus,
  Globe,
  Landmark,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  X,
  AlertCircle,
  RefreshCw,
  CalendarClock,
  Shield,
  FileSpreadsheet,
} from "lucide-react";
import {
  credentialsApi,
  bankBalancesApi,
  cardBillingApi,
  importedAccountsApi,
  scrapingApi,
  syncSchedulesApi,
} from "../services/api";
import type {
  BankBalance,
  CredentialAccount,
  CredentialStorageMode,
  SyncSchedule,
} from "../services/api";
import {
  DefaultScheduleModal,
  SyncScheduleModal,
} from "../components/dataSources/AutoSyncSchedule";
import { syncIntervalLabel } from "../components/dataSources/syncScheduleLabels";

import { useScraping } from "../hooks/useScraping";
import { useCardCanceled } from "../hooks/useCardCanceled";
import { useStaleSources } from "../hooks/useStaleSources";
import { ProviderLogo } from "../components/common/ProviderLogo";
import { Skeleton } from "../components/common/Skeleton";
import { LoadError } from "../components/common/LoadError";
import { LoadingSpinner } from "../components/common/LoadingSpinner";
import { UpdateBankBalanceModal } from "../components/modals/UpdateBankBalanceModal";
import { AccountCard } from "../components/dataSources/AccountCard";
import { ImportAccountWizard } from "../components/dataSources/ImportAccountWizard";
import { ImportedAccountCard } from "../components/dataSources/ImportedAccountCard";
import type { ImportService } from "../types/importedAccount";
import { CredentialField } from "../components/dataSources/CredentialField";
import { StorageModeChoice } from "../components/dataSources/StorageModeChoice";
import { DisconnectAccountModal } from "../components/dataSources/DisconnectAccountModal";
import { useNotify } from "../context/DialogContext";
import { humanizeProvider } from "../utils/textFormatting";
import { isScrapedToday, isStaleScrape, overdueDetailKey } from "../utils/lastScrapes";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { qkPrefix } from "../services/queryKeys";
import {
  INTERNATIONAL_PHONE_PROVIDERS,
  isValidIsraeliMobile,
  toInternationalMobile,
} from "../utils/phoneNumbers";
import { PendingButton } from "../components/common/PendingButton";

/**
 * Reads a disconnect that keeps the account's data cannot change: no
 * transaction, category, rule, holding, cash balance or goal moves.
 */
const KEEP_DATA_DISCONNECT_SKIP = [
  qkPrefix.transactions,
  qkPrefix.pendingRefunds,
  qkPrefix.categories,
  qkPrefix.categoryIcons,
  ["category-usage"],
  qkPrefix.taggingRules,
  qkPrefix.liabilities,
  qkPrefix.cashBalances,
  qkPrefix.savingsGoals,
  qkPrefix.backups,
  qkPrefix.providers,
  ["rates"],
  ["updateCheck"],
  ["versionInfo"],
];

export function DataSources() {
  const { t, i18n: i18nInstance } = useTranslation();
  const fieldId = useId();
  const isRtl = i18nInstance.language === "he";
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [selectedService, setSelectedService] = useState<
    "banks" | "credit_cards" | "insurances" | ""
  >("");
  const [selectedProvider, setSelectedProvider] = useState("");
  const [accountName, setAccountName] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formFields, setFormFields] = useState<string[]>([]);
  const [optionalFields, setOptionalFields] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<CredentialStorageMode>("all");
  const [editingAccount, setEditingAccount] = useState<CredentialAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CredentialAccount | null>(null);
  const [isViewOnly, setIsViewOnly] = useState(false);
  useScrollLock(isAddOpen);

  const {
    startScraper, scrapeAll, submitTfa, resendTfa, abortScraper,
    getScraperForAccount, isAnyScraping, tfaIsPending,
    resendCooldownRemaining, resendErrors,
  } = useScraping();

  const [tfaCodes, setTfaCodes] = useState<Record<string, string>>({});
  // Sources explicitly picked for the next scrape. Kept as keys rather than
  // account objects so a refetched accounts list (new object identities)
  // doesn't drop the selection, and so a disconnected account's stale key
  // simply stops matching instead of having to be swept.
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  const {
    data: accounts,
    isPending: accountsPending,
    isLoadingError: accountsFailed,
    refetch: refetchAccounts,
  } = useQuery({
    queryKey: qk.credentials.accounts(),
    queryFn: () => credentialsApi.getAccounts().then((res) => res.data),
  });

  // Accounts fed by files: no login, no sync, no schedule.
  const {
    data: importedAccounts = [],
    isPending: importedPending,
    isLoadingError: importedFailed,
    refetch: refetchImported,
  } = useQuery({
    queryKey: qk.importedAccounts.list(),
    queryFn: () => importedAccountsApi.getAll().then((res) => res.data),
  });

  // Only the add-account wizard lists providers.
  const {
    data: providers,
    isPending: providersPending,
    isLoadingError: providersFailed,
    refetch: refetchProviders,
  } = useQuery({
    queryKey: qk.credentials.providers(),
    queryFn: () => credentialsApi.getProviders().then((res) => res.data),
    enabled: isAddOpen,
  });

  // What fills the dialog arrives from the server, and only the latest thing
  // asked for may fill it: a slow answer must not land on another account's
  // form, or reopen a dialog the user has left.
  const beginDialogRequest = useLatestRequest();
  const [openingAccount, setOpeningAccount] = useState<{
    key: string;
    viewOnly: boolean;
  } | null>(null);
  const startDialogRequest = () => {
    setOpeningAccount(null);
    return beginDialogRequest();
  };

  // A provider's login fields — a read, so a cached query rather than a
  // mutation (which swept the whole app on step 2 of adding an account).
  // The "credentials" head keeps it out of the persisted cache.
  const selectProvider = (provider: string) => {
    if (provider !== selectedProvider) {
      setFields({});
    }
    setSelectedProvider(provider);
    const isLatest = startDialogRequest();
    queryClient
      .fetchQuery({
        queryKey: ["credentials-fields", provider],
        queryFn: () => credentialsApi.getFields(provider).then((res) => res.data),
      })
      .then(
        (meta) => {
          if (!isLatest()) return;
          setFormFields(meta.fields);
          setOptionalFields(meta.optional ?? []);
          setStep(3);
        },
        (err) => {
          if (!isLatest()) return;
          console.error("Failed to fetch provider fields", err);
          notify.error(t("dataSources.fieldsLoadFailed"));
        },
      );
  };

  const openWizard = () => {
    startDialogRequest();
    setIsAddOpen(true);
  };

  const resetForm = () => {
    startDialogRequest();
    setIsAddOpen(false);
    setStep(1);
    setSelectedService("");
    setSelectedProvider("");
    setAccountName("");
    setFields({});
    setFormFields([]);
    setEditingAccount(null);
    setIsViewOnly(false);
    setOptionalFields([]);
    setStorageMode("all");
  };
  useBackToClose(isAddOpen, resetForm);
  // Only while the wizard is the dialog on top: an Escape for the command
  // palette opened over it must not throw away the credentials typed so far.
  const wizardRef = useRef<HTMLDivElement>(null);
  useEscapeToClose(wizardRef, resetForm);
  useDialogFocus(wizardRef, isAddOpen);

  // The details the app will hold, and so the only ones the form asks for.
  const savedFields = formFields.filter(
    (f) => storageMode === "all" || (storageMode === "no_password" && f !== "password"),
  );
  const requiresIntlPhone =
    INTERNATIONAL_PHONE_PROVIDERS.has(selectedProvider) && formFields.includes("phoneNumber");
  // Legacy accounts may hold the local 05X form; normalize before judging it.
  const normalizedPhone = toInternationalMobile(fields.phoneNumber || "");
  const phoneIsValid =
    !savedFields.includes("phoneNumber") || !requiresIntlPhone || isValidIsraeliMobile(normalizedPhone);
  // An account that starts saving a detail it used to ask for has to give it.
  const lacksNewlySavedDetails =
    !!editingAccount &&
    storageMode !== (editingAccount.storage_mode ?? "all") &&
    savedFields.some((f) => !optionalFields.includes(f) && !fields[f]);

  const createMutation = useMutation({
    mutationFn: () => {
      const details = requiresIntlPhone ? { ...fields, phoneNumber: normalizedPhone } : fields;
      return credentialsApi.create({
        service: selectedService,
        provider: selectedProvider,
        account_name: accountName,
        credentials: Object.fromEntries(
          Object.entries(details).filter(([field]) => savedFields.includes(field)),
        ),
        storage_mode: storageMode,
      });
    },
    // A new account changes the account list, the onboarding check's
    // `has_credentials` and the scrape list (which lists every account, so
    // the budget's freshness badge sees a never-synced one); what it saves
    // decides whether it can sync by itself, so its schedule too — nothing else
    // until it is scraped.
    onMutate: () => ({
      refresh: {
        only: [
          qkPrefix.credentialsAccounts,
          ["onboardingStatus"],
          qkPrefix.lastScrapes,
          qkPrefix.syncSchedules,
        ],
      },
    }),
    onSuccess: () => resetForm(),
  });

  const deleteMutation = useMutation({
    mutationFn: ({
      acc,
      deleteData,
    }: {
      acc: CredentialAccount;
      deleteData: boolean;
    }) =>
      credentialsApi
        .delete(acc.service, acc.provider, acc.account_name, { deleteData })
        .then((res) => res.data),
    // Disconnecting while keeping the data leaves every transaction, balance
    // and goal as it was — but the account leaves the scrape list, and with
    // it the freshness each budget and forecast read judges the month by.
    // Wiping the data as well reaches nearly everything (its transactions
    // and all they feed, its balance, its scrape history), so it names no
    // limit and the mutation cache refreshes the whole app.
    onMutate: ({ deleteData }) =>
      deleteData ? undefined : { refresh: { skip: KEEP_DATA_DISCONNECT_SKIP } },
    onSuccess: (result) => {
      setDeleteTarget(null);
      const deleted = result?.transactions_deleted ?? 0;
      if (deleted > 0) {
        notify.success(
          t("dataSources.transactionsDeleted", { count: deleted }),
        );
      }
    },
    onError: () => {
      setDeleteTarget(null);
      notify.error(t("dataSources.disconnectFailed"));
    },
  });

  // Bank Balances
  const { data: bankBalances } = useQuery({
    queryKey: qk.balances.bank(),
    queryFn: () => bankBalancesApi.getAll().then((res) => res.data),
  });

  // When each card bills and which bank account pays it.
  const { data: cardBilling } = useQuery({
    queryKey: qk.balances.cardBilling(),
    queryFn: () => cardBillingApi.getAll().then((res) => res.data),
  });
  const setCardCanceled = useCardCanceled();

  const { data: lastScrapes } = useQuery({
    queryKey: qk.scraping.lastScrapes(),
    queryFn: () => scrapingApi.getLastScrapes().then((res) => res.data),
  });

  // Each account's automatic sync. Refreshed whenever a scrape finishes
  // (SCRAPE_COMPLETION_PREFIXES), since the next run counts from the last
  // successful sync.
  const { data: syncSchedules } = useQuery({
    queryKey: qk.scraping.syncSchedules(),
    queryFn: () => syncSchedulesApi.list().then((res) => res.data),
  });
  // What every account without a schedule of its own follows.
  const { data: defaultSchedule } = useQuery({
    queryKey: qk.scraping.syncScheduleDefault(),
    queryFn: () => syncSchedulesApi.getDefault().then((res) => res.data),
  });
  const [isDefaultScheduleOpen, setIsDefaultScheduleOpen] = useState(false);
  const { waiting: waitingScrapes, dismissAll: dismissStaleNotice } = useStaleSources();
  const [scheduleTarget, setScheduleTarget] = useState<SyncSchedule | null>(null);

  const [balanceModalAccount, setBalanceModalAccount] = useState<
    | { provider: string; account_name: string; balance: number | null; imported?: boolean }
    | null
  >(null);

  const getAccountBalance = (
    provider: string,
    accountName: string,
  ): BankBalance | undefined => {
    return bankBalances?.find(
      (b) => b.provider === provider && b.account_name === accountName,
    );
  };

  const accountKey = (acc: CredentialAccount) =>
    `${acc.service}|${acc.provider}|${acc.account_name}`;

  const toggleSelected = (acc: CredentialAccount, selected: boolean) => {
    const key = accountKey(acc);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (selected) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  // Finished scrapes stay in the store for as long as the app is open. One
  // that succeeded on an earlier day says nothing about today's sync.
  const currentScraper = (acc: CredentialAccount) => {
    const scraper = getScraperForAccount(acc);
    return scraper?.status === "success" && !isToday(scraper.last_updated)
      ? undefined
      : scraper;
  };

  /** Open an account's details once they have all arrived. */
  const openAccount = async (acc: CredentialAccount, viewOnly: boolean) => {
    const isLatest = startDialogRequest();
    setOpeningAccount({ key: accountKey(acc), viewOnly });
    try {
      const [details, fieldsMeta] = await Promise.all([
        credentialsApi.getAccountDetails(acc.service, acc.provider, acc.account_name),
        viewOnly ? null : credentialsApi.getFields(acc.provider),
      ]);
      if (!isLatest()) return;
      setIsViewOnly(viewOnly);
      setEditingAccount(acc);
      setSelectedService(acc.service as "banks" | "credit_cards" | "insurances");
      setSelectedProvider(acc.provider);
      setAccountName(acc.account_name);
      setFields(details.data);
      setFormFields(fieldsMeta ? fieldsMeta.data.fields : Object.keys(details.data));
      setOptionalFields(fieldsMeta?.data.optional ?? []);
      setStorageMode(acc.storage_mode ?? "all");
      setStep(3);
      setOpeningAccount(null);
      setIsAddOpen(true);
    } catch (err) {
      if (!isLatest()) return;
      console.error("Failed to fetch details", err);
      setOpeningAccount(null);
      notify.error(t("dataSources.openAccountFailed"));
    }
  };

  // Derived from the live accounts list, so a key left behind by a
  // disconnected account simply matches nothing.
  const selectedAccounts = (accounts ?? []).filter((acc) =>
    selectedKeys.has(accountKey(acc)),
  );

  const lastScrapeOf = (acc: CredentialAccount) =>
    lastScrapes?.find(
      (s) =>
        s.service === acc.service &&
        s.provider === acc.provider &&
        s.account_name === acc.account_name,
    );

  // Marks the account's card, whether or not its reminder was dismissed.
  const needsSync = (acc: CredentialAccount) => {
    const last = lastScrapeOf(acc);
    return !!last && isStaleScrape(last);
  };
  // The accounts behind the count on the navigation's Data Sources entry.
  const staleAccounts = (accounts ?? []).filter((acc) =>
    waitingScrapes.some(
      (s) =>
        s.service === acc.service &&
        s.provider === acc.provider &&
        s.account_name === acc.account_name,
    ),
  );
  const isSyncing = (acc: CredentialAccount) => {
    const status = currentScraper(acc)?.status;
    return status === "in_progress" || status === "waiting_for_2fa";
  };

  const handleScrape = () => {
    if (!accounts?.length) return;
    if (selectedAccounts.length > 0) {
      // An explicit pick overrides the synced-today skip below: the user
      // named these sources, so re-fetching one is what they asked for.
      // scrapeAll() still refuses to relaunch an account already running.
      scrapeAll(selectedAccounts);
      return;
    }
    scrapeAll(
      // Already fetched successfully today — another run would only
      // re-download the same data (and re-send an SMS for 2FA banks).
      accounts.filter(
        (acc) =>
          !isScrapedToday(lastScrapes, acc.provider, acc.account_name) &&
          currentScraper(acc)?.status !== "success",
      ),
    );
  };

  if (accountsPending || importedPending)
    return (
      <div className="space-y-1.5">
        <Skeleton variant="text" lines={2} className="w-64" />
        <div className="grid grid-cols-1 gap-1.5">
          <Skeleton variant="card" className="h-28" />
          <Skeleton variant="card" className="h-28" />
        </div>
      </div>
    );

  return (
    <div className="space-y-1.5">
      {/* One row at every width: the controls shrink instead of wrapping, so
          the default schedule, the scrape trigger and Connect Account stay side by side
          on a phone. */}
      <div className="flex items-center justify-end gap-1.5 md:gap-3">
          {defaultSchedule && (
            <button
              type="button"
              onClick={() => setIsDefaultScheduleOpen(true)}
              data-testid="default-schedule"
              aria-label={t("dataSources.autoSync.defaultButton", {
                interval: syncIntervalLabel(t, defaultSchedule.interval_days),
              })}
              title={t("dataSources.autoSync.defaultHint")}
              className="flex items-center gap-2 min-w-0 px-3 md:px-5 py-2.5 bg-[var(--surface)] border border-[var(--surface-light)] text-[var(--text)] rounded-xl text-xs md:text-sm font-bold hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all whitespace-nowrap"
            >
              <CalendarClock size={16} className="shrink-0" />
              <span className="truncate sm:hidden">
                {defaultSchedule.interval_days === 0
                  ? t("dataSources.autoSync.offLong")
                  : syncIntervalLabel(t, defaultSchedule.interval_days)}
              </span>
              <span className="hidden sm:inline">
                {t("dataSources.autoSync.defaultButton", {
                  interval: syncIntervalLabel(t, defaultSchedule.interval_days),
                })}
              </span>
            </button>
          )}
          <button
            onClick={handleScrape}
            title={
              selectedAccounts.length > 0
                ? t("dataSources.scrapeSelectedHint")
                : t("dataSources.scrapeAllHint")
            }
            disabled={!accounts?.length}
            data-testid="scrape-launch"
            className="flex items-center gap-2 shrink-0 px-3 md:px-5 py-2.5 bg-[var(--surface)] border border-[var(--surface-light)] text-white rounded-xl text-xs md:text-sm font-bold hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {/* Stays clickable while scrapes are in flight so the remaining
                idle accounts can still be launched; scrapeAll() skips the
                ones already running. The spinner is the only in-progress
                signal — the label must NOT swap mid-run, so it tracks the
                selection (a user action) and nothing else. */}
            <RefreshCw size={16} className={isAnyScraping ? "animate-spin" : ""} />
            {selectedAccounts.length > 0
              ? t("dataSources.scrapeSelected", { count: selectedAccounts.length })
              : t("dataSources.scrapeAll")}
          </button>
          <button
            onClick={openWizard}
            // The short label keeps the row intact on a phone; the aria-label
            // holds the full name, which every locator and screen reader uses.
            aria-label={t("dataSources.connectAccount")}
            className="flex items-center gap-2 shrink-0 px-3 md:px-6 py-2.5 bg-[var(--primary-solid)] text-white rounded-xl text-xs md:text-sm font-bold hover:bg-[var(--primary-solid-hover)] transition-all shadow-lg shadow-[var(--primary)]/20 whitespace-nowrap"
          >
            <Plus size={18} />
            <span className="sm:hidden">{t("dataSources.connectAccountShort")}</span>
            <span className="hidden sm:inline">{t("dataSources.connectAccount")}</span>
          </button>
      </div>

      {staleAccounts.length > 0 && (
        <div
          data-testid="stale-sources-notice"
          className="flex w-full items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5"
        >
          <AlertCircle size={18} className="shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">
              {t("dataSources.staleNotice", { count: staleAccounts.length })}
            </p>
            <p className="text-xs font-semibold">
              {staleAccounts.map((acc, i) => (
                <Fragment key={accountKey(acc)}>
                  {i > 0 && ", "}
                  <bdi>{`${acc.account_name} (${humanizeProvider(acc.provider)})`}</bdi>
                </Fragment>
              ))}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {t(overdueDetailKey(staleAccounts))}
            </p>
          </div>
          <PendingButton
            pending={staleAccounts.every(isSyncing)}
            icon={<RefreshCw size={14} />}
            spinnerSize={14}
            onClick={() => scrapeAll(staleAccounts)}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-black transition-colors hover:bg-amber-400 disabled:opacity-50"
          >
            {t("dataSources.syncStale")}
          </PendingButton>
          <button
            type="button"
            onClick={dismissStaleNotice}
            aria-label={t("dataSources.dismissStale")}
            title={t("dataSources.dismissStale")}
            className="-ms-1 shrink-0 rounded-lg p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {selectedAccounts.length > 0 && (
        <div
          data-testid="selection-bar"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/5 px-3 py-2"
        >
          <span className="text-xs font-bold text-white">
            {t("dataSources.sourcesSelected", { count: selectedAccounts.length })}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setSelectedKeys(new Set((accounts ?? []).map(accountKey)))}
              className="px-2.5 py-1 rounded-lg text-xs font-bold text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)] transition-colors"
            >
              {t("dataSources.selectAllSources")}
            </button>
            <button
              onClick={() => setSelectedKeys(new Set())}
              className="px-2.5 py-1 rounded-lg text-xs font-bold text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)] transition-colors"
            >
              {t("dataSources.clearSelection")}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-1.5">
        {accountsFailed ? (
          <div className="rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)]">
            <LoadError onRetry={refetchAccounts} />
          </div>
        ) : accounts?.length === 0 && importedAccounts.length === 0 && !importedFailed ? (
          <div className="bg-[var(--surface)] rounded-2xl border border-dashed border-[var(--surface-light)] p-6 md:p-12 text-center">
            <div className="mx-auto w-16 h-16 bg-[var(--surface-light)] rounded-2xl flex items-center justify-center text-[var(--text-muted)] mb-4">
              <Globe size={32} />
            </div>
            <h3 className="type-section-title mb-2">{t("dataSources.noAccountsConnected")}</h3>
            <p className="text-[var(--text-muted)] mb-8 max-w-sm mx-auto">
              {t("dataSources.noAccountsDesc")}
            </p>
            <button
              onClick={openWizard}
              className="inline-flex items-center gap-2 px-6 py-3 bg-[var(--primary-solid)] text-white rounded-xl font-bold hover:bg-[var(--primary-solid-hover)] transition-colors"
            >
              <Plus size={18} /> {t("dataSources.connectFirstAccount")}
            </button>
            <button
              type="button"
              onClick={() => setIsImportOpen(true)}
              className="mx-auto mt-3 flex items-center gap-2 px-4 py-2 text-sm font-bold text-[var(--primary-text)] hover:text-[var(--primary-text-hover)] transition-colors"
            >
              <FileSpreadsheet size={16} /> {t("dataSources.import.option")}
            </button>
          </div>
        ) : (
          (() => {
            const bankAccounts = accounts?.filter((a: CredentialAccount) => a.service === "banks") ?? [];
            const creditCardAccounts = accounts?.filter((a: CredentialAccount) => a.service === "credit_cards") ?? [];
            const insuranceAccounts = accounts?.filter((a: CredentialAccount) => a.service === "insurances") ?? [];

            const renderAccountCard = (acc: CredentialAccount) => {
              const scraper = currentScraper(acc);
              const tfaKey = `${acc.service}_${acc.provider}_${acc.account_name}`;
              const bal = getAccountBalance(acc.provider, acc.account_name);

              return (
                <AccountCard
                  // No list position in it: disconnecting an account would then
                  // remount every card below, closing a menu open on one.
                  key={`${acc.service}-${acc.provider}-${acc.account_name}`}
                  acc={acc}
                  scraper={scraper}
                  lastScrapeDate={lastScrapeOf(acc)?.last_scrape_date}
                  balance={bal}
                  cardBilling={
                    acc.service === "credit_cards"
                      ? cardBilling?.find(
                          (c) => c.provider === acc.provider && c.account_name === acc.account_name,
                        )
                      : undefined
                  }
                  onSetCardCanceled={(card, canceled) =>
                    setCardCanceled.mutate({
                      provider: acc.provider,
                      account_name: acc.account_name,
                      account_number: card.account_number,
                      canceled,
                    })
                  }
                  scrapedToday={isScrapedToday(lastScrapes, acc.provider, acc.account_name)}
                  needsSync={needsSync(acc)}
                  selected={selectedKeys.has(accountKey(acc))}
                  onToggleSelected={(isSelected) => toggleSelected(acc, isSelected)}
                  tfaIsPending={tfaIsPending}
                  tfaCode={tfaCodes[tfaKey] || ""}
                  onTfaCodeChange={(code) =>
                    setTfaCodes((prev) => ({ ...prev, [tfaKey]: code }))
                  }
                  onSubmitTfa={(code) => {
                    void submitTfa(scraper!, code).then((sent) => {
                      if (sent) setTfaCodes((prev) => ({ ...prev, [tfaKey]: "" }));
                      else notify.error(t("dataSources.tfaSubmitFailed"));
                    });
                  }}
                  onResendTfa={() => resendTfa(scraper!)}
                  resendCooldownRemaining={
                    scraper ? resendCooldownRemaining(scraper.process_id) : 0
                  }
                  resendErrorInfo={
                    scraper ? resendErrors[scraper.process_id] : undefined
                  }
                  onStartScrape={() => startScraper(acc)}
                  onAbortScrape={() => abortScraper(scraper!)}
                  onOpenBalanceModal={() =>
                    setBalanceModalAccount({
                      provider: acc.provider,
                      account_name: acc.account_name,
                      balance: bal ? bal.balance : null,
                    })
                  }
                  opening={
                    openingAccount?.key === accountKey(acc)
                      ? openingAccount.viewOnly
                        ? "view"
                        : "edit"
                      : null
                  }
                  onView={() => void openAccount(acc, true)}
                  onEdit={() => void openAccount(acc, false)}
                  onDelete={() => setDeleteTarget(acc)}
                  schedule={syncSchedules?.find(
                    (sch) =>
                      sch.service === acc.service &&
                      sch.provider === acc.provider &&
                      sch.account_name === acc.account_name,
                  )}
                  onEditSchedule={() => {
                    const sch = syncSchedules?.find(
                      (x) =>
                        x.service === acc.service &&
                        x.provider === acc.provider &&
                        x.account_name === acc.account_name,
                    );
                    if (sch) setScheduleTarget(sch);
                  }}
                />
              );
            };

            const importedInto = (service: ImportService) =>
              importedAccounts.filter((account) => account.service === service);
            const renderImported = (service: ImportService) =>
              importedInto(service).map((account) => {
                const balance =
                  service === "banks"
                    ? getAccountBalance(account.provider, account.account_name)
                    : undefined;
                return (
                  <ImportedAccountCard
                    key={account.id}
                    account={account}
                    balance={balance}
                    onOpenBalanceModal={() =>
                      setBalanceModalAccount({
                        provider: account.provider,
                        account_name: account.account_name,
                        balance: balance?.balance ?? null,
                        imported: true,
                      })
                    }
                  />
                );
              });

            return (
              <div className="space-y-1.5">
                {importedFailed && <LoadError size="inline" onRetry={refetchImported} />}
                {bankAccounts.length + importedInto("banks").length > 0 && (
                  <>
                    <h3 className="type-label text-[var(--text-muted)] px-2 pt-3 mb-2">
                      {t("dataSources.bankAccounts")}
                    </h3>
                    {bankAccounts.map((acc: CredentialAccount) => renderAccountCard(acc))}
                    {renderImported("banks")}
                  </>
                )}
                {creditCardAccounts.length + importedInto("credit_cards").length > 0 && (
                  <>
                    <h3 className="type-label text-[var(--text-muted)] px-2 mt-6 mb-2">
                      {t("dataSources.creditCards")}
                    </h3>
                    {creditCardAccounts.map((acc: CredentialAccount) => renderAccountCard(acc))}
                    {renderImported("credit_cards")}
                  </>
                )}
                {importedInto("cash").length > 0 && (
                  <>
                    <h3 className="type-label text-[var(--text-muted)] px-2 mt-6 mb-2">
                      {t("dataSources.cash")}
                    </h3>
                    {renderImported("cash")}
                  </>
                )}
                {insuranceAccounts.length > 0 && (
                  <>
                    <h3 className="type-label text-[var(--text-muted)] px-2 mt-6 mb-2">
                      {t("dataSources.insurance")}
                    </h3>
                    {insuranceAccounts.map((acc: CredentialAccount) => renderAccountCard(acc))}
                  </>
                )}
              </div>
            );
          })()
        )}
      </div>

      {/* Connection Modal */}
      {isAddOpen && (
        <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-300">
          <div
            ref={wizardRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${fieldId}-wizard-title`}
            tabIndex={-1}
            className="outline-none bg-[var(--surface)] border border-[var(--surface-light)] rounded-3xl shadow-2xl w-full max-w-xl max-h-[calc(100dvh-2rem)] animate-in zoom-in-95 duration-200 flex flex-col overflow-hidden"
          >
          {/* The panel clips; the body scrolls. A scroll container paints
              its scrollbar over its own rounded border. */}
          <div className="relative flex-1 min-h-0 p-4 md:p-8 overflow-x-hidden overflow-y-auto overscroll-contain">
            <button
              onClick={resetForm}
              className="absolute top-6 end-6 p-2 rounded-xl hover:bg-[var(--surface-light)] text-[var(--text-muted)] transition-colors"
            >
              <X size={20} />
            </button>

            <div className="mb-4 md:mb-8">
              <h2 id={`${fieldId}-wizard-title`} className="type-section-title mb-2">
                {isViewOnly
                  ? t("dataSources.accountDetails")
                  : editingAccount
                    ? t("dataSources.editConnection")
                    : t("dataSources.connectNewAccount")}
              </h2>
              <div className="flex gap-2">
                <div
                  className={`h-1.5 flex-1 rounded-full transition-all ${step >= 1 ? "bg-[var(--primary)]" : "bg-[var(--surface-light)]"}`}
                />
                <div
                  className={`h-1.5 flex-1 rounded-full transition-all ${step >= 2 ? "bg-[var(--primary)]" : "bg-[var(--surface-light)]"}`}
                />
                <div
                  className={`h-1.5 flex-1 rounded-full transition-all ${step >= 3 ? "bg-[var(--primary)]" : "bg-[var(--surface-light)]"}`}
                />
              </div>
            </div>

            {step === 1 && (
              <div className={`space-y-4 animate-in duration-300 ${isRtl ? "slide-in-from-left-4" : "slide-in-from-right-4"}`}>
                <p className="text-[var(--text-muted)] font-medium mb-6">
                  {t("dataSources.chooseServiceType")}
                </p>
                <button
                  onClick={() => {
                    setSelectedService("banks");
                    setStep(2);
                  }}
                  className="w-full flex items-center justify-between p-4 md:p-6 rounded-2xl bg-[var(--surface-base)] border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all group"
                >
                  <div className="flex items-center gap-4">
                    <div className="p-3 rounded-xl bg-blue-500/10 text-blue-400 group-hover:scale-110 transition-transform">
                      <Landmark size={24} />
                    </div>
                    <div className="text-start">
                      <p className="type-card-title text-white">
                        {t("dataSources.bankAccount")}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {t("dataSources.bankAccountDesc")}
                      </p>
                    </div>
                  </div>
                  {isRtl ? <ChevronLeft className="text-[var(--text-muted)]" /> : <ChevronRight className="text-[var(--text-muted)]" />}
                </button>
                <button
                  onClick={() => {
                    setSelectedService("credit_cards");
                    setStep(2);
                  }}
                  className="w-full flex items-center justify-between p-4 md:p-6 rounded-2xl bg-[var(--surface-base)] border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all group"
                >
                  <div className="flex items-center gap-4">
                    <div className="p-3 rounded-xl bg-purple-500/10 text-purple-400 group-hover:scale-110 transition-transform">
                      <CreditCard size={24} />
                    </div>
                    <div className="text-start">
                      <p className="type-card-title text-white">
                        {t("dataSources.creditCard")}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {t("dataSources.creditCardDesc")}
                      </p>
                    </div>
                  </div>
                  {isRtl ? <ChevronLeft className="text-[var(--text-muted)]" /> : <ChevronRight className="text-[var(--text-muted)]" />}
                </button>
                <button
                  onClick={() => {
                    setSelectedService("insurances");
                    setStep(2);
                  }}
                  className="w-full flex items-center justify-between p-4 md:p-6 rounded-2xl bg-[var(--surface-base)] border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all group"
                >
                  <div className="flex items-center gap-4">
                    <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-400 group-hover:scale-110 transition-transform">
                      <Shield size={24} />
                    </div>
                    <div className="text-start">
                      <p className="type-card-title text-white">
                        {t("dataSources.insurance")}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {t("dataSources.insuranceDesc")}
                      </p>
                    </div>
                  </div>
                  {isRtl ? <ChevronLeft className="text-[var(--text-muted)]" /> : <ChevronRight className="text-[var(--text-muted)]" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetForm();
                    setIsImportOpen(true);
                  }}
                  className="w-full flex items-center justify-between p-4 md:p-6 rounded-2xl bg-[var(--surface-base)] border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all group"
                >
                  <div className="flex items-center gap-4">
                    <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400 group-hover:scale-110 transition-transform">
                      <FileSpreadsheet size={24} />
                    </div>
                    <div className="text-start">
                      <p className="type-card-title text-white">
                        {t("dataSources.import.option")}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {t("dataSources.import.optionDesc")}
                      </p>
                    </div>
                  </div>
                  {isRtl ? <ChevronLeft className="text-[var(--text-muted)]" /> : <ChevronRight className="text-[var(--text-muted)]" />}
                </button>
              </div>
            )}

            {step === 2 && (
              <div className={`space-y-4 animate-in duration-300 ${isRtl ? "slide-in-from-left-4" : "slide-in-from-right-4"}`}>
                <p className="text-[var(--text-muted)] font-medium mb-6">
                  {t("dataSources.selectProvider")}
                </p>
                {providersPending && <LoadingSpinner />}
                {providersFailed && <LoadError onRetry={refetchProviders} />}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[340px] overflow-y-auto pe-2">
                  {providers &&
                    providers[selectedService]?.map((p: string) => (
                      <button
                        key={p}
                        onClick={() => selectProvider(p)}
                        className="p-3 rounded-xl bg-[var(--surface-base)] border border-[var(--surface-light)] hover:border-[var(--primary)]/50 hover:bg-[var(--primary)]/5 transition-all flex flex-col items-center gap-2"
                      >
                        <div className="w-12 h-12 rounded-xl bg-white flex items-center justify-center p-1.5 text-gray-700">
                          <ProviderLogo
                            provider={p}
                            service={selectedService}
                            size={36}
                            alt={humanizeProvider(p)}
                          />
                        </div>
                        <span className="font-bold text-xs text-center">
                          {humanizeProvider(p)}
                        </span>
                      </button>
                    ))}
                </div>
                <button
                  onClick={() => {
                    startDialogRequest();
                    setStep(1);
                  }}
                  className="w-full py-4 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
                >
                  {t("common.back")}
                </button>
              </div>
            )}

            {step === 3 && (
              <div className={`space-y-4 md:space-y-6 animate-in duration-300 ${isRtl ? "slide-in-from-left-4" : "slide-in-from-right-4"}`}>
                <p className="text-[var(--text-muted)] font-medium">
                  {isViewOnly ? t("dataSources.currentDetailsFor") : t("dataSources.enterDetailsFor")}{" "}
                  <span className="text-white font-bold">
                    {humanizeProvider(selectedProvider)}
                  </span>
                  :
                </p>

                {!isViewOnly && !!editingAccount?.needs_reentry && (
                  <div
                    role="status"
                    className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300"
                  >
                    {t("dataSources.needsReentryNotice")}
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label htmlFor={`${fieldId}-display-name`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("dataSources.displayName")}
                    </label>
                    <input
                      id={`${fieldId}-display-name`}
                      type="text"
                      disabled={isViewOnly || !!editingAccount}
                      placeholder={t("dataSources.displayNamePlaceholder")}
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-50"
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                    />
                  </div>

                  {!isViewOnly && (
                    <StorageModeChoice
                      value={storageMode}
                      onChange={setStorageMode}
                      hasPassword={formFields.includes("password")}
                    />
                  )}

                  {savedFields.map((field) => (
                    <CredentialField
                      key={`${selectedProvider}-${field}`}
                      id={
                        field === "phoneNumber" && requiresIntlPhone
                          ? "credential-phone"
                          : `${fieldId}-credential-${field}`
                      }
                      provider={selectedProvider}
                      field={field}
                      value={fields[field] || ""}
                      onChange={(value) => setFields({ ...fields, [field]: value })}
                      disabled={isViewOnly}
                    />
                  ))}

                  {isViewOnly && storageMode !== "all" && (
                    <p className="text-sm text-[var(--text-muted)]">
                      {t(`dataSources.storage.${storageMode}.desc`)}
                    </p>
                  )}
                </div>

                {!isViewOnly && (
                  <div className="p-4 rounded-2xl bg-blue-500/5 border border-blue-500/10 flex gap-3">
                    <AlertCircle className="text-blue-400 shrink-0" size={20} />
                    <p className="text-xs text-blue-400/80 leading-relaxed font-medium">
                      {storageMode === "all"
                        ? t("dataSources.credentialsSecurityNote")
                        : t("dataSources.storage.manualHint")}
                    </p>
                  </div>
                )}

                <div className="flex gap-3">
                  {!isViewOnly && !editingAccount && (
                    <button
                      onClick={() => setStep(2)}
                      className="flex-1 py-4 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
                    >
                      {t("common.back")}
                    </button>
                  )}
                  <PendingButton
                    pending={createMutation.isPending}
                    onClick={
                      isViewOnly ? resetForm : () => createMutation.mutate()
                    }
                    disabled={
                      !isViewOnly && (!accountName || !phoneIsValid || lacksNewlySavedDetails)
                    }
                    className="flex-[2] py-4 bg-[var(--primary-solid)] rounded-2xl text-white font-bold hover:bg-[var(--primary-solid-hover)] transition-all shadow-xl shadow-[var(--primary)]/20 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isViewOnly
                      ? t("common.close")
                      : createMutation.isPending
                        ? t("dataSources.saving")
                        : editingAccount
                          ? t("dataSources.saveChanges")
                          : t("dataSources.finishSetup")}
                  </PendingButton>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {isImportOpen && <ImportAccountWizard onClose={() => setIsImportOpen(false)} />}

      {/* Keyed by target so the keep-vs-delete choice resets to the safe
          default every time the modal opens for a different account. */}
      <DisconnectAccountModal
        key={
          deleteTarget
            ? `${deleteTarget.service}-${deleteTarget.provider}-${deleteTarget.account_name}`
            : "no-disconnect-target"
        }
        isOpen={deleteTarget !== null}
        accountName={deleteTarget?.account_name ?? ""}
        isPending={deleteMutation.isPending}
        onClose={() => setDeleteTarget(null)}
        onConfirm={(deleteData) => {
          if (deleteTarget) deleteMutation.mutate({ acc: deleteTarget, deleteData });
        }}
      />

      <SyncScheduleModal
        key={
          scheduleTarget
            ? `${scheduleTarget.service}-${scheduleTarget.provider}-${scheduleTarget.account_name}`
            : "no-schedule-target"
        }
        schedule={scheduleTarget}
        defaultSchedule={defaultSchedule}
        onClose={() => setScheduleTarget(null)}
      />
      {isDefaultScheduleOpen && defaultSchedule && (
        <DefaultScheduleModal
          defaultSchedule={defaultSchedule}
          overrides={(syncSchedules ?? []).filter((s) => !s.is_default)}
          onClose={() => setIsDefaultScheduleOpen(false)}
        />
      )}

      <UpdateBankBalanceModal
        isOpen={balanceModalAccount !== null}
        onClose={() => setBalanceModalAccount(null)}
        provider={balanceModalAccount?.provider ?? ""}
        accountName={balanceModalAccount?.account_name ?? ""}
        currentBalance={balanceModalAccount?.balance ?? null}
        isScrapedToday={
          !!balanceModalAccount &&
          // An imported account has no sync to wait for.
          (!!balanceModalAccount.imported ||
            isScrapedToday(
              lastScrapes,
              balanceModalAccount.provider,
              balanceModalAccount.account_name,
            ))
        }
      />
    </div>
  );
}

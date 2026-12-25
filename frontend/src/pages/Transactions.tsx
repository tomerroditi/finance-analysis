import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useCallback, useId } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { consumeNavigationIntent } from "../utils/navigationIntents";
import { useEntryState } from "../hooks/useEntryState";
import { useTransactionsService } from "../hooks/useTransactionsService";
import { useTranslation } from "react-i18next";
import { transactionsApi, cashBalancesApi, taggingApi } from "../services/api";
import { TagReviewQueue } from "../components/transactions/TagReviewQueue";
import { useCashBalances } from "../hooks/useCashBalances";
import { TransactionsTable } from "../components/TransactionsTable";
import RefundsView from "../components/transactions/RefundsView";
import { Plus, Trash2, DollarSign, X, ListChecks, Search, SlidersHorizontal } from "lucide-react";
import { FilterPanel } from "../components/transactions/FilterPanel";
import { DEFAULT_FILTERS, useTransactionFilters } from "../hooks/useTransactionFilters";
import { ScrollToTopButton } from "../components/common/ScrollToTopButton";
import { RecentTransactionsFeed } from "../components/dashboard/RecentTransactionsSection";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Skeleton } from "../components/common/Skeleton";
import { LoadError } from "../components/common/LoadError";
import { EmptyState } from "../components/common/EmptyState";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";

import { TransactionFormModal } from "../components/modals/TransactionFormModal";
import { formatCurrency } from "../utils/numberFormatting";
import { useConfirm } from "../context/DialogContext";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { qkPrefix } from "../services/queryKeys";
import { useDemoMode } from "../context/DemoModeContext";
import { prefetchRoute } from "../services/routePrefetch";
import { rowsOfService } from "../writePlans";
import type { Transaction } from "../types/transaction";
import { isUncategorized } from "../utils/uncategorized";
import { PendingButton } from "../components/common/PendingButton";
import { ActionDivider } from "../components/common/ActionDivider";

/**
 * The databases (real, demo) whose cash history was already seeded into cash
 * balances this session. The migration is idempotent — it skips every account
 * that already has a balance — so once per session per database is enough,
 * and it stays out of the mutation cache: as a mutation it cancelled every
 * read in flight and refreshed the whole app each time "Cash" was selected.
 */
const cashMigrated = new Set<boolean>();

function CashBalancesCard({ queryClient }: { queryClient: ReturnType<typeof useQueryClient> }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const confirm = useConfirm();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAccountName, setNewAccountName] = useState("");
  const [newBalance, setNewBalance] = useState("");

  const { data: balances = [], isPending, isLoadingError, refetch } = useCashBalances();
  const { isDemoMode } = useDemoMode();

  useEffect(() => {
    if (cashMigrated.has(isDemoMode)) return;
    cashMigrated.add(isDemoMode);
    cashBalancesApi
      .migrate()
      .then((res) => {
        // Seeding an account also drops its old "Prior Wealth" row.
        if (res.data.length === 0) return;
        void queryClient.invalidateQueries({ queryKey: qkPrefix.cashBalances });
        void queryClient.invalidateQueries({ queryKey: qkPrefix.transactionsList });
      })
      .catch(() => cashMigrated.delete(isDemoMode));
  }, [isDemoMode, queryClient]);

  // Set balance mutation
  const setBalanceMutation = useMutation({
    mutationFn: (data: { account_name: string; balance: number }) =>
      cashBalancesApi.setBalance(data).then((res) => res.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: qkPrefix.cashBalances });
      setEditingId(null);
    },
  });

  // Delete balance mutation
  const deleteMutation = useMutation({
    mutationFn: (accountName: string) =>
      cashBalancesApi.delete(accountName),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: qkPrefix.cashBalances });
    },
  });

  const handleEdit = (accountName: string, currentBalance: number) => {
    setEditingId(accountName);
    setEditValue(currentBalance.toString());
  };

  const handleSaveBalance = (accountName: string) => {
    const balanceNum = parseFloat(editValue);
    if (!isNaN(balanceNum) && balanceNum >= 0) {
      setBalanceMutation.mutate({
        account_name: accountName,
        balance: balanceNum,
      });
    }
  };

  const handleAddAccount = () => {
    if (setBalanceMutation.isPending) return;
    const balanceNum = parseFloat(newBalance);
    if (newAccountName.trim() && !isNaN(balanceNum) && balanceNum >= 0) {
      // The form stays up, its button busy, until the envelope exists.
      setBalanceMutation.mutate(
        { account_name: newAccountName.trim(), balance: balanceNum },
        {
          onSuccess: () => {
            setNewAccountName("");
            setNewBalance("");
            setShowAddForm(false);
          },
        },
      );
    }
  };


  return (
    <div className="bg-[var(--surface)] rounded-xl p-4 md:p-6 border border-[var(--surface-light)] mb-4 md:mb-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="type-card-title text-[var(--text)] flex items-center gap-2">
          <span className="text-xl">💵</span> {t("dashboard.cashBalances")}
        </h3>
        <button
          onClick={() => setShowAddForm(!showAddForm)}
          className="p-2 hover:bg-[var(--surface-light)] rounded-lg transition-colors"
          title={t("tooltips.addCashEnvelope")}
        >
          <Plus size={20} />
        </button>
      </div>

      {isPending ? (
        <Skeleton variant="text" lines={3} className="py-2" />
      ) : isLoadingError ? (
        <LoadError size="inline" onRetry={refetch} />
      ) : balances.length === 0 ? (
        <div className="text-center py-8">
          <p className="text-[var(--text-muted)] text-sm">
            {t("transactions.noCashAccounts")}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {balances.map((balance) => (
            <div
              key={balance.id}
              className="flex items-center justify-between bg-[var(--surface-light)] rounded-lg p-3 hover:bg-opacity-80 transition-colors"
            >
              <span className="text-[var(--text)] font-medium">
                {balance.account_name}
              </span>
              <div className="flex items-center gap-3">
                {editingId === balance.account_name ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      className="w-32 px-2 py-1 bg-[var(--surface-base)] border border-[var(--surface-light)] rounded text-[var(--text)] text-end"
                      placeholder="0"
                      min="0"
                      autoFocus
                    />
                    <PendingButton
                      pending={
                        setBalanceMutation.isPending &&
                        setBalanceMutation.variables?.account_name === balance.account_name
                      }
                      onClick={() => handleSaveBalance(balance.account_name)}
                      className="px-2 py-1 bg-green-600 hover:bg-green-700 text-white rounded text-sm transition-colors disabled:opacity-60"
                    >
                      {t("common.save")}
                    </PendingButton>
                    <button
                      onClick={() => setEditingId(null)}
                      className="px-2 py-1 bg-[var(--surface)] hover:bg-[var(--surface-light)] text-[var(--text)] rounded text-sm transition-colors"
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-[var(--text-muted)] text-sm min-w-24 text-end">
                      {formatCurrency(balance.balance)}
                    </span>
                    <button
                      onClick={() =>
                        handleEdit(balance.account_name, balance.balance)
                      }
                      className="p-1.5 hover:bg-[var(--surface)] rounded transition-colors"
                      title={t("tooltips.editBalance")}
                    >
                      <DollarSign size={16} className="text-amber-400" />
                    </button>
                    <ActionDivider />
                    <PendingButton
                      pending={deleteMutation.isPending && deleteMutation.variables === balance.account_name}
                      onClick={async () => {
                        const ok = await confirm({
                          title: t("tooltips.deleteEnvelope"),
                          message: t("transactions.confirmDeleteEnvelope", { name: balance.account_name }),
                          confirmLabel: t("common.delete"),
                          isDestructive: true,
                        });
                        if (ok) deleteMutation.mutate(balance.account_name);
                      }}
                      className="p-1.5 hover:bg-[var(--surface)] rounded transition-colors text-red-400"
                      title={t("tooltips.deleteEnvelope")}
                      icon={<Trash2 size={16} className="text-red-400" />}
                      spinnerSize={16}
                    />
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showAddForm && (
        <div className="mt-4 bg-[var(--surface-light)] rounded-lg p-4 space-y-3">
          <div>
            <label htmlFor={`${fieldId}-envelope-name`} className="type-label block text-[var(--text-muted)] mb-1">
              {t("transactions.envelopeName")}
            </label>
            <input
              id={`${fieldId}-envelope-name`}
              type="text"
              value={newAccountName}
              onChange={(e) => setNewAccountName(e.target.value)}
              placeholder={t("transactions.envelopeNamePlaceholder")}
              className="w-full px-3 py-2 bg-[var(--surface-base)] border border-[var(--surface-light)] rounded text-[var(--text)]"
              onKeyPress={(e) => {
                if (e.key === "Enter") handleAddAccount();
              }}
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-current-balance`} className="type-label block text-[var(--text-muted)] mb-1">
              {t("transactions.currentBalance")}
            </label>
            <input
              id={`${fieldId}-current-balance`}
              type="number"
              value={newBalance}
              onChange={(e) => setNewBalance(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 bg-[var(--surface-base)] border border-[var(--surface-light)] rounded text-[var(--text)]"
              min="0"
              onKeyPress={(e) => {
                if (e.key === "Enter") handleAddAccount();
              }}
            />
          </div>
          <div className="flex gap-2">
            <PendingButton
              pending={setBalanceMutation.isPending}
              onClick={handleAddAccount}
              className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded font-medium transition-colors disabled:opacity-60"
            >
              {t("transactions.addEnvelope")}
            </PendingButton>
            <button
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 bg-[var(--surface)] hover:bg-[var(--surface-light)] text-[var(--text)] rounded transition-colors"
            >
              <X size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const EMPTY_ROWS: Transaction[] = [];

export function Transactions() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [selectedService, setSelectedService] = useTransactionsService();
  const [includeSplitParents, setIncludeSplitParents] = useEntryState(
    "transactions.splitParents",
    false,
  );
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  // `?untagged=1` narrows the page — the budget Overview's "uncategorized"
  // row lands here — and `?review=1` opens the one-at-a-time tagging queue
  // (the dashboard's "to categorize" row, the command palette). Both are read
  // whenever the entry changes, not only at mount: the palette links here
  // while the page may already be open, and nothing remounts it then. The
  // filter is state and is re-applied on every visit to its entry; the queue
  // is an action and opens once per entry, so coming Back to this entry from
  // another page does not reopen a queue the user already closed.
  const [searchParams] = useSearchParams();
  const { key: entryKey } = useLocation();
  const wantsUntagged = searchParams.get("untagged") === "1";
  const wantsReview = searchParams.get("review") === "1";
  const [filterOnlyUntagged, setFilterOnlyUntagged] = useEntryState(
    "transactions.onlyUntagged",
    wantsUntagged,
  );
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  useEffect(() => {
    if (wantsUntagged) setFilterOnlyUntagged(true);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wantsReview && consumeNavigationIntent(entryKey, "review")) setReviewOpen(true);
  }, [entryKey, wantsUntagged, wantsReview, setFilterOnlyUntagged]);
  const isPhone = useMediaQuery("(max-width: 767px)");
  const qk = useQueryKeys();
  const { isDemoMode } = useDemoMode();

  // What the table and its row actions read (categories, rules, icons, goals,
  // cash envelopes) starts with the list instead of after it: the table only
  // mounts once the list is in, so its own queries used to wait for it.
  useEffect(() => {
    prefetchRoute(queryClient, "/transactions", { isDemoMode });
  }, [queryClient, isDemoMode]);

  // Every service filter reads the one merged list — it holds every service
  // the filters offer — and narrows it here, so switching filters never
  // downloads the history again and a write's patch reaches every filter.
  const selectService = useCallback(
    (rows: Transaction[]) => rowsOfService(rows, selectedService),
    [selectedService],
  );
  const {
    data: transactions,
    isPending,
    isLoadingError,
    refetch,
  } = useQuery({
    queryKey: qk.transactions.list(undefined, includeSplitParents),
    queryFn: () =>
      transactionsApi.getAll(undefined, includeSplitParents).then((res) => res.data as Transaction[]),
    enabled: selectedService !== "refunds",
    select: selectService,
  });

  const uncategorizedCount = transactions?.filter(isUncategorized).length ?? 0;

  const { data: categoryIcons } = useQuery({
    queryKey: qk.tagging.icons(),
    queryFn: () => taggingApi.getIcons().then((res) => res.data),
    enabled: reviewOpen || isPhone,
  });

  // A phone gets the dashboard's feed instead of the table: a row there is
  // two lines with its actions under a tap, where the table's seven columns
  // need sideways scrolling to reach the amount.
  // `?q=` opens the page already searched — the command palette's merchant
  // results land here.
  const urlSearch = searchParams.get("q") ?? "";
  // The phone list filters through the same hook as the table, so a filter
  // means the same thing on both: text over description, category, tag and
  // account, plus the amount, date, account, category and tag filters.
  const {
    filters: phoneFilters,
    filteredTransactions: phoneRows,
    options: phoneFilterOptions,
    activeFilterCount: phoneFilterCount,
    updateFilters: updatePhoneFilters,
    resetFilters: resetPhoneFilters,
  } = useTransactionFilters(
    transactions ?? EMPTY_ROWS,
    undefined,
    useEntryState("phone.filters", DEFAULT_FILTERS),
  );
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useEntryState("phone.filtersOpen", false);
  const [seenUrlSearch, setSeenUrlSearch] = useEntryState<string | null>("phone.urlSearch", null);
  if (seenUrlSearch !== urlSearch) {
    setSeenUrlSearch(urlSearch);
    if (urlSearch || seenUrlSearch !== null) updatePhoneFilters({ filterText: urlSearch });
  }

  const services = [
    { value: "all", label: t("common.all") },
    { value: "credit_cards", label: t("services.creditCard") },
    { value: "banks", label: t("services.bank") },
    { value: "cash", label: t("services.cash") },
    { value: "manual_investments", label: t("services.investment") },
    { value: "refunds", label: t("dashboard.refunds") },
  ] as const;

  return (
    <div className="group/page relative">
      <div className="space-y-1.5 min-w-0">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 md:gap-4 overflow-x-auto scrollbar-auto-hide pb-1">
            <div className="flex gap-1.5 md:gap-2 items-center">
              {services.map(({ value, label }) => (
                <div key={value} className="flex items-center gap-1 md:gap-2">
                  {value === "refunds" && (
                    <div className="w-px h-6 bg-[var(--surface-light)] mx-0.5 md:mx-1" />
                  )}
                  <button
                    onClick={() => setSelectedService(value as "all" | "credit_cards" | "banks" | "cash" | "manual_investments" | "refunds")}
                    className={`px-2.5 md:px-4 py-1.5 md:py-2 rounded-lg transition-colors text-sm whitespace-nowrap ${selectedService === value
                      ? "bg-[var(--primary-solid)] text-white"
                      : "bg-[var(--surface)] text-[var(--text-muted)] hover:bg-[var(--surface-light)]"
                      }`}
                  >
                    {label}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div
          className={
            selectedService === "refunds"
              ? "pt-1.5"
              : "bg-[var(--surface)] rounded-xl border border-[var(--surface-light)] overflow-hidden p-2 md:p-4"
          }
        >
          {selectedService === "refunds" ? (
            <RefundsView />
          ) : isPending ? (
            <div className="p-8 space-y-4">
              <Skeleton variant="text" lines={1} className="w-48" />
              <Skeleton variant="card" className="h-64" />
            </div>
          ) : isLoadingError ? (
            <>
              {selectedService === "cash" && <CashBalancesCard queryClient={queryClient} />}
              <LoadError onRetry={refetch} />
            </>
          ) : selectedService === "all" && (transactions?.length ?? 0) === 0 ? (
            <EmptyState
              title={t("emptyStates.transactions.title")}
              description={t("emptyStates.transactions.description")}
              steps={[
                {
                  title: t("emptyStates.connectStep.title"),
                  description: t("emptyStates.connectStep.description"),
                },
                {
                  title: t("emptyStates.scrapeStep.title"),
                  description: t("emptyStates.scrapeStep.description"),
                },
                {
                  title: t("emptyStates.analyseStep.title"),
                  description: t("emptyStates.analyseStep.description"),
                },
              ]}
              cta={{
                label: t("emptyStates.connectAccounts"),
                onClick: () => navigate("/data-sources"),
              }}
              demoOffer={() => setShowDemoConfirm(true)}
              footer={
                showDemoConfirm ? (
                  <DemoModeConfirmPopover onClose={() => setShowDemoConfirm(false)} />
                ) : undefined
              }
            />
          ) : (
            <>
              {selectedService === "cash" && <CashBalancesCard queryClient={queryClient} />}
              {uncategorizedCount > 0 && (
                <div
                  data-testid="uncategorized-banner"
                  className="mb-4 flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-400"
                >
                  <strong>{t("transactions.uncategorizedCount", { count: uncategorizedCount })}</strong>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setFilterOnlyUntagged(true)}
                      className="rounded-lg px-3 py-1.5 font-medium transition-colors hover:bg-amber-500/20"
                    >
                      {t("transactions.review.showOnly")}
                    </button>
                    <button
                      onClick={() => setReviewOpen(true)}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 font-semibold transition-colors hover:bg-amber-500/30"
                    >
                      <ListChecks size={16} /> {t("transactions.review.start")}
                    </button>
                  </div>
                </div>
              )}
              {isPhone ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <label className="relative block min-w-0 flex-1">
                      <Search
                        size={14}
                        className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                      />
                      <input
                        type="text"
                        inputMode="search"
                        enterKeyHint="search"
                        autoComplete="off"
                        value={phoneFilters.filterText}
                        onChange={(e) => updatePhoneFilters({ filterText: e.target.value })}
                        placeholder={t("transactions.filters.search")}
                        aria-label={t("transactions.filters.search")}
                        className="w-full rounded-lg border border-[var(--surface-light)] bg-[var(--background)] py-1.5 pe-3 ps-8 text-sm outline-none focus:border-[var(--primary)]"
                      />
                    </label>
                    <button
                      type="button"
                      data-testid="phone-filters-toggle"
                      aria-expanded={phoneFiltersOpen}
                      onClick={() => setPhoneFiltersOpen((open) => !open)}
                      className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        phoneFiltersOpen || phoneFilterCount > 0
                          ? "border-[var(--primary)]/50 bg-[var(--primary)]/10 text-[var(--primary-text)]"
                          : "border-[var(--surface-light)] text-[var(--text-muted)]"
                      }`}
                    >
                      <SlidersHorizontal size={14} />
                      {t("transactions.filters.title")}
                      {phoneFilterCount > 0 && (
                        <span dir="ltr" className="rounded-full bg-[var(--primary-solid)] px-1.5 text-2xs font-bold text-white">
                          {phoneFilterCount}
                        </span>
                      )}
                    </button>
                  </div>
                  {phoneFiltersOpen && (
                    <FilterPanel
                      compact
                      filters={phoneFilters}
                      options={phoneFilterOptions}
                      onFilterChange={updatePhoneFilters}
                      onReset={resetPhoneFilters}
                      activeFilterCount={phoneFilterCount}
                    />
                  )}
                  {(phoneFilters.filterText || phoneFilterCount > 0) && (
                    <p data-testid="phone-filter-count" className="px-1 text-xs text-[var(--text-muted)]">
                      {t("transactions.filters.showingCount", {
                        shown: phoneRows.length,
                        total: transactions?.length ?? 0,
                      })}
                    </p>
                  )}
                {/* The open filter panel has its own clear button once a filter is on. */}
                {phoneRows.length === 0 &&
                  (phoneFilterCount > 0 ? !phoneFiltersOpen : !!phoneFilters.filterText) && (
                  <button
                    type="button"
                    onClick={resetPhoneFilters}
                    className="w-full rounded-lg border border-[var(--primary)]/30 py-2 text-sm font-medium text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/10"
                  >
                    {t("transactions.filters.clearAll")}
                  </button>
                )}
                <RecentTransactionsFeed
                  embedded
                  fullPage
                  transactions={phoneRows}
                  categoryIcons={categoryIcons}
                  isLoading={false}
                  initialOnlyUntagged={filterOnlyUntagged}
                  onOnlyUntaggedChange={setFilterOnlyUntagged}
                  filterExtras={
                    <>
                      {(selectedService === "cash" || selectedService === "manual_investments") && (
                        <button
                          type="button"
                          onClick={() => setIsCreateModalOpen(true)}
                          className="flex items-center gap-1 rounded-lg bg-[var(--primary-solid)] px-2.5 py-1.5 text-xs font-semibold text-white"
                        >
                          <Plus size={14} /> {t("common.add")}
                        </button>
                      )}
                    </>
                  }
                />
                </div>
              ) : (
                <TransactionsTable
                  transactions={transactions || []}
                  showSelection
                  showBulkActions
                  showActions
                  showDelete
                  showFilter
                  showSplitParentsFilter
                  showWithoutRuleFilter
                  includeSplitParents={includeSplitParents}
                  onIncludeSplitParentsChange={setIncludeSplitParents}
                  rowsPerPage={100}
                  rowsPerPageOptions={[10, 50, 100, 500, 1000]}
                  onlyUntagged={filterOnlyUntagged}
                  onOnlyUntaggedChange={setFilterOnlyUntagged}
                  searchText={urlSearch}
                  listKey={selectedService}
                  onAddTransaction={
                    (selectedService === "cash" || selectedService === "manual_investments")
                      ? () => setIsCreateModalOpen(true)
                      : undefined
                  }
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Above the phone's tab bar; out of the way of the bulk actions bar,
          which takes the same spot while rows are selected. */}
      <ScrollToTopButton className="bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 group-has-[[data-testid=bulk-actions-bar]]/page:hidden" />

      <TagReviewQueue
        isOpen={reviewOpen && !!transactions}
        onClose={() => setReviewOpen(false)}
        transactions={transactions ?? []}
        categoryIcons={categoryIcons}
      />

      <TransactionFormModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        service={
          (selectedService === "cash" || selectedService === "manual_investments")
            ? (selectedService as "cash" | "manual_investments")
            : undefined
        }
      />
    </div>
  );
}

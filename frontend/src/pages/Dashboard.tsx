import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useScrollToDashboardCard } from "../hooks/useScrollToDashboardCard";
import { useQuery } from "@tanstack/react-query";
import { DollarSign } from "lucide-react";
import {
  analyticsApi,
  cashBalancesApi,
  bankBalancesApi,
  investmentsApi,
  transactionsApi,
  taggingApi,
  scrapingApi,
  type BankBalance,
} from "../services/api";
import { UpdateBankBalanceModal } from "../components/modals/UpdateBankBalanceModal";
import { BudgetSection } from "../components/dashboard/BudgetSection";
import { RecentTransactionsFeed } from "../components/dashboard/RecentTransactionsSection";
import { CashFlowForecastSection } from "../components/dashboard/CashFlowForecastCard";
import { NeedsYouSection } from "../components/dashboard/NeedsYouSection";
import { InsightsStrip } from "../components/dashboard/InsightsStrip";
import { RecurringSection } from "../components/dashboard/RecurringSection";
import { GoalsSection } from "../components/dashboard/GoalsSection";
import { SpendingHeatmap } from "../components/dashboard/SpendingHeatmap";
import { IncomeExpensesCard } from "../components/dashboard/IncomeExpensesCard";
import { NetWorthCard } from "../components/dashboard/NetWorthCard";
import { RefundsCard } from "../components/dashboard/RefundsCard";
import { EarlyRetirementCard } from "../components/dashboard/EarlyRetirementCard";
import { LoadError } from "../components/common/LoadError";
import { Skeleton } from "../components/common/Skeleton";
import { DeferUntilVisible } from "../components/common/DeferUntilVisible";
import { EmptyState } from "../components/common/EmptyState";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";
import { useTranslation } from "react-i18next";
import { formatCurrency, formatChange, formatPercentChange } from "../utils/numberFormatting";
import { formatMonthCompact } from "../utils/dateFormatting";
import { isScrapedToday } from "../utils/lastScrapes";
import {
  useDashboardLayout,
  cardSize,
  needsTransactionList,
  type DashboardCardId,
} from "../hooks/useDashboardLayout";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { useOnboardingStatus } from "../hooks/useOnboardingStatus";
import { useFirstLoadSettled } from "../hooks/useFirstLoadSettled";


/* How many leading cards render eagerly on first paint. The rest defer until
 * scrolled near the viewport. Four covers the two half-card rows that sit above
 * the fold in the default layout, so the visible dashboard is never gated on a
 * skeleton while the heavier chart cards below load lazily. */
const EAGER_CARD_COUNT = 4;

/* ------------------------------------------------------------------ */
/*  Helper sub-components (extracted to avoid creating during render)  */
/* ------------------------------------------------------------------ */

function MomBadge({ mom }: { mom: { delta: number; percent: number | null } | null }) {
  if (!mom) return null;
  const { delta, percent } = mom;
  const color = delta >= 0 ? "text-emerald-400" : "text-rose-400";
  return (
    <span dir="ltr" className={`shrink-0 whitespace-nowrap text-2xs font-semibold ${color}`}>
      {formatChange(delta)} {percent !== null && `(${formatPercentChange(percent)})`}
    </span>
  );
}

/* Label + value + MoM badge for a health-header KPI card. On mobile the card
 * owns a full row, so the three parts sit on one line (label start, money end);
 * from `sm:` up the card is one of four columns and they stack as before.
 * Every text node truncates inside a `min-w-0` flex item, so a long label or an
 * oversized balance clips instead of widening the row. */
function KpiHeader({
  label,
  value,
  mom,
}: {
  label: string;
  value: string;
  mom: { delta: number; percent: number | null } | null;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2 sm:block">
      <p className="min-w-0 truncate text-xs text-[var(--text-muted)]">{label}</p>
      <div className="flex min-w-0 items-baseline gap-1.5 sm:block">
        <p dir="ltr" className="type-stat min-w-0 truncate sm:mt-0.5">
          {value}
        </p>
        <MomBadge mom={mom} />
      </div>
    </div>
  );
}

function BreakdownList({ items }: { items: { name: string; amount: number }[] }) {
  return (
    <div className="mt-2 pt-2 border-t border-[var(--surface-light)] space-y-1">
      {items.map((item) => (
        <div key={item.name} className="flex justify-between text-xs">
          <span className="text-[var(--text-muted)] truncate me-2" dir="auto">{item.name}</span>
          <span className="tabular-nums font-medium shrink-0" dir="ltr">{formatCurrency(item.amount)}</span>
        </div>
      ))}
    </div>
  );
}

function MonthlyChangeList({
  items,
}: {
  items: { month: string; label: string; change: number; percent: number | null }[];
}) {
  return (
    <div className="mt-2 pt-2 border-t border-[var(--surface-light)] space-y-1">
      {items.map((item) => (
        <div key={item.month} className="flex justify-between text-xs">
          <span className="text-[var(--text-muted)] truncate me-2" dir="auto">{item.label}</span>
          <span
            dir="ltr"
            className={`tabular-nums font-medium shrink-0 ${item.change >= 0 ? "text-emerald-400" : "text-rose-400"}`}
          >
            {formatChange(item.change)}
            {item.percent !== null && ` (${formatPercentChange(item.percent)})`}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Section 1 — Financial Health Header (pinned, not customizable)    */
/* ------------------------------------------------------------------ */

function FinancialHealthHeader({
  netWorthData,
  cashBalances,
  isLoading,
}: {
  netWorthData:
    | { month: string; bank_balance: number; investment_value: number; cash: number; net_worth: number }[]
    | undefined;
  cashBalances: { account_name: string; balance: number }[] | undefined;
  isLoading: boolean;
}) {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const [expanded, setExpanded] = useState(false);

  // The per-account breakdowns only show once the header is expanded, so
  // their reads wait for it rather than joining every dashboard load.
  const { data: bankBalances } = useQuery<BankBalance[]>({
    queryKey: qk.balances.bank(),
    queryFn: () => bankBalancesApi.getAll().then((res) => res.data),
    enabled: expanded,
  });

  const { data: lastScrapes } = useQuery<
    { service: string; provider: string; account_name: string; last_scrape_date: string | null }[]
  >({
    queryKey: qk.scraping.lastScrapes(),
    queryFn: () => scrapingApi.getLastScrapes().then((res) => res.data),
    enabled: expanded,
  });

  const { data: portfolioData } = useQuery<{ allocation?: { name: string; balance: number }[] }>({
    queryKey: qk.investments.portfolio(),
    queryFn: () => investmentsApi.getPortfolioAnalysis().then((res) => res.data),
    enabled: expanded,
  });
  const portfolioAllocation = portfolioData?.allocation;
  const [balanceModalAccount, setBalanceModalAccount] = useState<
    { provider: string; account_name: string; balance: number } | null
  >(null);

  const latestNetWorth = netWorthData?.length ? netWorthData[netWorthData.length - 1] : null;
  const previousNetWorth =
    netWorthData && netWorthData.length >= 2 ? netWorthData[netWorthData.length - 2] : null;

  const calcMom = (current: number | undefined, previous: number | undefined) => {
    if (current == null || previous == null) return null;
    const delta = current - previous;
    const percent = previous !== 0 ? (delta / Math.abs(previous)) * 100 : null;
    return { delta, percent };
  };

  const netWorthMom = calcMom(latestNetWorth?.net_worth, previousNetWorth?.net_worth);
  const bankMom = calcMom(latestNetWorth?.bank_balance, previousNetWorth?.bank_balance);
  const investmentMom = calcMom(latestNetWorth?.investment_value, previousNetWorth?.investment_value);
  const cashMom = calcMom(latestNetWorth?.cash, previousNetWorth?.cash);

  // Net worth change per month for the last 3 months (most recent first).
  // Each change is the month-over-month delta of net_worth, with its percent
  // relative to the prior month; the series already carries every month, so no
  // extra API call is needed.
  const netWorthMonthlyChanges =
    netWorthData && netWorthData.length >= 2
      ? netWorthData
          .slice(1)
          .map((entry, i) => {
            const prev = netWorthData[i].net_worth;
            const change = entry.net_worth - prev;
            return {
              month: entry.month,
              label: formatMonthCompact(entry.month),
              change,
              percent: prev !== 0 ? (change / Math.abs(prev)) * 100 : null,
            };
          })
          .slice(-3)
          .reverse()
      : [];

  const totalCash = cashBalances?.reduce((sum, c) => sum + c.balance, 0);
  const openInvestments = portfolioAllocation?.filter((i) => i.balance > 0);

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-1.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} variant="card" className="h-11 sm:h-16" />
        ))}
      </div>
    );
  }

  return (
    <>
    <div
      data-testid="health-kpis"
      className="grid grid-cols-1 sm:grid-cols-4 gap-1.5 cursor-pointer"
      onClick={() => setExpanded((v) => !v)}
    >
      {/* Net Worth */}
      <div data-testid="kpi-card" className="bg-[var(--surface)] rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 border border-[var(--surface-light)] overflow-hidden">
        <KpiHeader
          label={t("dashboard.netWorth")}
          value={latestNetWorth ? formatCurrency(latestNetWorth.net_worth) : "--"}
          mom={netWorthMom}
        />
        {expanded && netWorthMonthlyChanges.length > 0 && (
          <MonthlyChangeList items={netWorthMonthlyChanges} />
        )}
      </div>

      {/* Bank Balance */}
      <div data-testid="kpi-card" className="bg-[var(--surface)] rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 border border-[var(--surface-light)] overflow-hidden">
        <KpiHeader
          label={t("dashboard.bankBalance")}
          value={latestNetWorth ? formatCurrency(latestNetWorth.bank_balance) : "--"}
          mom={bankMom}
        />
        {expanded && bankBalances && bankBalances.length > 0 && (
          <div className="mt-2 pt-2 border-t border-[var(--surface-light)] space-y-1">
            {bankBalances.map((b) => {
              const canUpdate = isScrapedToday(lastScrapes, b.provider, b.account_name);
              return (
                <div
                  key={`${b.provider}|${b.account_name}`}
                  className="flex items-center justify-between text-xs gap-2"
                >
                  <span className="text-[var(--text-muted)] truncate me-1" dir="auto">
                    {b.account_name}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="tabular-nums font-medium">{formatCurrency(b.balance)}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canUpdate) {
                          setBalanceModalAccount({
                            provider: b.provider,
                            account_name: b.account_name,
                            balance: b.balance,
                          });
                        }
                      }}
                      disabled={!canUpdate}
                      aria-label={
                        canUpdate
                          ? t("dataSources.setBalance")
                          : t("dataSources.scrapeFirstToSetBalance")
                      }
                      title={
                        canUpdate
                          ? t("dataSources.setBalance")
                          : t("dataSources.scrapeFirstToSetBalance")
                      }
                      className={`p-1 rounded-md transition-all ${
                        canUpdate
                          ? "bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                          : "bg-[var(--surface-light)] text-[var(--text-muted)] cursor-not-allowed opacity-50"
                      }`}
                    >
                      <DollarSign size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Investments */}
      <div data-testid="kpi-card" className="bg-[var(--surface)] rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 border border-[var(--surface-light)] overflow-hidden">
        <KpiHeader
          label={t("dashboard.investmentValue")}
          value={latestNetWorth ? formatCurrency(latestNetWorth.investment_value) : "--"}
          mom={investmentMom}
        />
        {expanded && openInvestments && openInvestments.length > 0 && (
          <BreakdownList
            items={openInvestments.map((i) => ({ name: i.name, amount: i.balance }))}
          />
        )}
      </div>

      {/* Cash */}
      <div data-testid="kpi-card" className="bg-[var(--surface)] rounded-xl px-3 sm:px-4 py-2.5 sm:py-3 border border-[var(--surface-light)] overflow-hidden">
        <KpiHeader
          label={t("dashboard.cashBalance")}
          value={totalCash === undefined ? "--" : formatCurrency(totalCash)}
          mom={totalCash === undefined ? null : cashMom}
        />
        {expanded && cashBalances && cashBalances.length > 0 && (
          <BreakdownList
            items={cashBalances.map((c) => ({ name: c.account_name, amount: c.balance }))}
          />
        )}
      </div>

    </div>
    <UpdateBankBalanceModal
      isOpen={balanceModalAccount !== null}
      onClose={() => setBalanceModalAccount(null)}
      provider={balanceModalAccount?.provider ?? ""}
      accountName={balanceModalAccount?.account_name ?? ""}
      currentBalance={balanceModalAccount?.balance ?? null}
      isScrapedToday={
        balanceModalAccount
          ? isScrapedToday(
              lastScrapes,
              balanceModalAccount.provider,
              balanceModalAccount.account_name,
            )
          : false
      }
    />
    </>
  );
}

/* ================================================================== */
/*  Main Dashboard Component                                          */
/* ================================================================== */

export function Dashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const { layout } = useDashboardLayout();
  // A `?card=` link shows its card first for this visit — see the hook.
  const focusedCard = useScrollToDashboardCard();
  const cardOrder = focusedCard
    ? [focusedCard, ...layout.order.filter((id) => id !== focusedCard)]
    : layout.order;
  const qk = useQueryKeys();

  // ---- Queries used by the page shell + the customizable cards ----

  const { data: cashBalances } = useQuery({
    queryKey: qk.balances.cash(),
    queryFn: () => cashBalancesApi.getAll().then((res) => res.data),
  });

  const { data: netWorthData, isLoading: netWorthLoading } = useQuery({
    queryKey: qk.analytics.netWorthOverTime(),
    queryFn: async () => {
      const res = await analyticsApi.getNetWorthOverTime();
      return res.data;
    },
  });

  // The whole history, for the two cards that read it — downloaded only when
  // one of them is on the dashboard.
  const {
    data: allTransactions,
    isLoading: transactionsLoading,
    isLoadingError: transactionsFailed,
    refetch: refetchTransactions,
  } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: async () => {
      const res = await transactionsApi.getAll(undefined, false);
      return res.data;
    },
    enabled: needsTransactionList(layout),
  });

  const { data: onboardingStatus } = useOnboardingStatus();
  const firstLoadSettled = useFirstLoadSettled();

  const { data: categoryIcons } = useQuery({
    queryKey: qk.tagging.icons(),
    queryFn: async () => {
      const res = await taggingApi.getIcons();
      return res.data;
    },
  });

  // ---- Render ----

  const isDbEmpty = onboardingStatus?.has_transactions === false;

  if (isDbEmpty) {
    return (
      <EmptyState
        title={t("emptyStates.dashboard.title")}
        description={t("emptyStates.dashboard.description")}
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
    );
  }

  // Stands in for the two cards drawn from the transaction list when it did
  // not load.
  const transactionsError = (title: string) => (
    <div className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] p-4 md:p-6">
      <p className="type-card-title">{title}</p>
      <LoadError onRetry={refetchTransactions} />
    </div>
  );

  // Each customizable card maps its id to a renderer. The page renders only the
  // cards in `layout.order` (hidden ones are excluded), in stored order.
  const cardRenderers: Record<DashboardCardId, () => ReactNode> = {
    forecast: () => <CashFlowForecastSection />,
    insights: () => <InsightsStrip />,
    budget: () => <BudgetSection categoryIcons={categoryIcons} />,
    recent: () =>
      transactionsFailed ? (
        transactionsError(t("dashboard.recentTransactions"))
      ) : (
        <RecentTransactionsFeed
          transactions={allTransactions}
          categoryIcons={categoryIcons}
          isLoading={transactionsLoading}
        />
      ),
    recurring: () => <RecurringSection />,
    goals: () => <GoalsSection />,
    heatmap: () =>
      transactionsFailed ? (
        transactionsError(t("dashboard.heatmap.title"))
      ) : (
        <SpendingHeatmap transactions={allTransactions} size={cardSize("heatmap")} />
      ),
    income_expenses: () => <IncomeExpensesCard />,
    net_worth: () => <NetWorthCard />,
    refunds: () => <RefundsCard />,
    retirement: () => <EarlyRetirementCard />,
  };

  return (
    <div className="space-y-1.5">
      {/* Pinned: Financial Health Header (KPI cards) */}
      <FinancialHealthHeader
        netWorthData={netWorthData}
        cashBalances={cashBalances}
        isLoading={netWorthLoading}
      />

      {/* Pinned: everything waiting on a decision */}
      <NeedsYouSection />

      {/* Customizable region: 2-column grid on wide screens (>=lg). Full-size
          cards span both columns; half-size cards take one. Native
          grid-auto-flow: row (no `dense`) fills top->bottom, start->end and
          honors document.dir for RTL automatically — a half card with no half
          neighbour before a full card leaves an empty gap, and the stored order
          is preserved exactly.

          Rows size to their content on >=lg (`grid-auto-rows: auto`), so a card
          alone on a row is exactly as tall as it needs to be — no empty gap
          below short cards. The card height is capped at `--dash-card-h`
          (`lg:[&>*]:max-h-[var(--dash-card-h)]`): content taller than the cap
          scrolls inside the card (`[&>*]:overflow-y-auto`) instead of growing
          the row. When two half cards share a row, the default
          `align-items: stretch` plus `[&>*]:h-full` makes both as tall as the
          taller card (still capped). On mobile the grid is a single column with
          natural, uncapped heights. */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5 [--dash-card-h:39rem]">
        {cardOrder.map((id, index) => (
          <div
            key={id}
            data-card-id={id}
            data-card-size={cardSize(id)}
            data-focused={id === focusedCard || undefined}
            className={`min-w-0 scroll-mt-16 md:scroll-mt-4 data-[focused]:[&>*]:ring-2 data-[focused]:[&>*]:ring-inset data-[focused]:[&>*]:ring-[var(--primary)]/60 [&>*]:h-full [&>*]:overflow-y-auto ${
              id !== "recent" ? "lg:[&>*]:max-h-[var(--dash-card-h)]" : ""
            } ${cardSize(id) === "full" ? "lg:col-span-2" : ""}`}
          >
            {/* The first cards render eagerly (above the fold on any viewport);
                the rest wait until scrolled near, so their analytics requests
                don't compete with the header + top cards on first paint. The
                placeholder reserves the card's capped height so lower cards
                stay below the fold and the layout doesn't jump on mount, and
                the watch starts only once the first reads are in — before
                that the cards above are short skeletons, and everything
                looked near. */}
            <DeferUntilVisible
              eager={index < EAGER_CARD_COUNT}
              armed={firstLoadSettled}
              reserveClassName={cardSize(id) === "full" ? "min-h-[39rem]" : "min-h-[20rem]"}
            >
              {cardRenderers[id]()}
            </DeferUntilVisible>
          </div>
        ))}
      </div>
    </div>
  );
}

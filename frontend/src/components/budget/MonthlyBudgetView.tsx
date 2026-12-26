import React, { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { budgetApi } from "../../services/api";
import { Skeleton } from "../common/Skeleton";
import { LoadError } from "../common/LoadError";
import { EmptyState } from "../common/EmptyState";
import { BudgetRuleModal } from "../modals/BudgetRuleModal";
import { TransactionCollapsibleList } from "./TransactionCollapsibleList";
import type { Transaction } from "../../types/transaction";
import { PendingRefundsSection } from "./PendingRefundsSection";
import { SavingsGoalsBudgetSection } from "./SavingsGoalsBudgetSection";
import { useConfirm } from "../../context/DialogContext";
import { BAR_CONTROL, BudgetCommandBar, PeriodNav } from "./BudgetCommandBar";
import { BudgetStatusBand } from "./BudgetStatusBand";
import { BudgetNoticeLine } from "./BudgetNoticeLine";
import { OwnBudgetNotice } from "./OwnBudgetNotice";
import { useRulesCopiedToast } from "./useRulesCopiedToast";
import { BudgetLedgerRow, LedgerRowAction } from "./BudgetLedgerRow";
import {
  OtherExpensesBreakdown,
  type OtherExpensesCategory,
} from "./OtherExpensesBreakdown";
import { useOtherBreakdown } from "./useOtherBreakdown";
import { isOtherExpenses, sortRules, useRuleSort } from "./ruleSort";
import { RuleSortControl } from "./RuleSortControl";
import { MonthTrendStrip, type MonthTrendPoint } from "./MonthTrendStrip";
import { DataFreshnessBadge } from "./DataFreshnessBadge";
import { monthMayStillChange, useBudgetFreshness } from "../../hooks/useBudgetFreshness";
import { formatMonthYear } from "../../utils/dateFormatting";
import { useIsAnyScraping } from "../../stores/scrapingStore";
import {
  ProjectsThisMonthSummary,
  type ProjectSpendingItem,
} from "./ProjectsThisMonthSummary";
import { useEntryPeriod } from "../../hooks/useEntryPeriod";
import { useEntryState } from "../../hooks/useEntryState";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { qkPrefix } from "../../services/queryKeys";
import { monthlyRulePlan } from "./budgetPlans";
import { isTotalBudget, monthTransactions } from "./monthTransactions";
import { prefetchNeighbourMonths } from "./prefetchNeighbourMonths";

/** The longest history `GET /budget/trend` serves in one request. */
const TREND_MONTHS = 36;

interface BudgetRule {
  id: number;
  name: string;
  category: string;
  amount: number;
}

interface BudgetAnalysisItem {
  rule: BudgetRule;
  current_amount: number;
  data: Transaction[];
  allow_edit: boolean;
  allow_delete: boolean;
  /** Only on the "Other Expenses" catch-all: its spend per category. */
  breakdown?: OtherExpensesCategory[];
}

interface MonthlyBudgetViewProps {
  onViewProjects: () => void;
  /** Tab group rendered into the shared command bar. */
  tabs: React.ReactNode;
  /** Month to open on, when the link that got here named one. */
  initialYear?: number;
  initialMonth?: number;
}

export const MonthlyBudgetView: React.FC<MonthlyBudgetViewProps> = ({
  onViewProjects,
  tabs,
  initialYear,
  initialMonth,
}) => {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const today = new Date();
  const [{ year, month }, setPeriod] = useEntryPeriod("budget.period", initialYear, initialMonth);
  const [isRuleModalOpen, setIsRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<BudgetRule | null>(null);
  const [expandedRuleId, setExpandedRuleId] = useEntryState<string | null>(
    "budget.expandedRule",
    null,
  );
  const [showTotalTransactions, setShowTotalTransactions] = useEntryState(
    "budget.showTotal",
    false,
  );
  const [ruleSort, setRuleSort] = useRuleSort();
  const [showOtherBreakdown, toggleOtherBreakdown] = useOtherBreakdown();

  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const freshness = useBudgetFreshness();
  const isAnyScraping = useIsAnyScraping();

  const {
    data: analysis,
    isPending: isLoading,
    isLoadingError,
    isPlaceholderData,
    refetch,
  } = useQuery({
    queryKey: qk.budget.analysis(year, month, false),
    queryFn: () => budgetApi.getAnalysis(year, month).then((res) => res.data),
    placeholderData: keepPreviousData,
  });

  // One series for the month strip, ending at the later of today's month and
  // the viewed one — so browsing back through history reuses one request, and
  // a viewed future month still has its column.
  const viewedIdx = year * 12 + (month - 1);
  const todayIdx = today.getFullYear() * 12 + today.getMonth();
  const trendEnd = Math.max(viewedIdx, todayIdx);
  const trendEndYear = Math.floor(trendEnd / 12);
  const trendEndMonth = (trendEnd % 12) + 1;
  const { data: trendPoints } = useQuery({
    queryKey: qk.budget.trend(trendEndYear, trendEndMonth, TREND_MONTHS, false),
    queryFn: () =>
      budgetApi
        .getTrend(trendEndYear, trendEndMonth, TREND_MONTHS)
        .then((res) => res.data),
    placeholderData: keepPreviousData,
  });

  // Prefetch adjacent months for instant navigation — once the month on
  // screen has arrived, nearest first, one at a time, never past the current
  // calendar month (see `prefetchNeighbourMonths`).
  const viewedMonthReady = !!analysis && !isPlaceholderData;
  useEffect(() => {
    if (!viewedMonthReady) return;
    return prefetchNeighbourMonths(queryClient, year, month, (y, m) => ({
      queryKey: qk.budget.analysis(y, m, false),
      queryFn: () => budgetApi.getAnalysis(y, m).then((res) => res.data),
    }));
  }, [viewedMonthReady, year, month, queryClient, qk]);

  // An auto-fill is a write: other cached months may predate it (a later
  // month filled before this one was). Mark them stale; only the ones on
  // screen refetch now — the rest when next viewed — rather than every month
  // ever cached refetching at once.
  useEffect(() => {
    if (!analysis?.copied_from) return;
    void queryClient.invalidateQueries(
      {
        queryKey: qkPrefix.budgetAnalysis,
        refetchType: "active",
        predicate: (query) => {
          const [, , qYear, qMonth] = query.queryKey as [string, string, number, number, boolean, boolean];
          return qYear !== year || qMonth !== month;
        },
      },
      { cancelRefetch: false },
    );
  }, [analysis?.copied_from, year, month, queryClient]);

  useRulesCopiedToast(`${year}-${month}`, analysis?.copied_from);

  // Started with the month rather than once it renders: the notice line
  // under the command bar shows the conflicts, and it mounts only after the
  // month has arrived.
  useQuery({
    queryKey: qk.budget.categoryConflicts(),
    queryFn: () => budgetApi.getCategoryConflicts().then((r) => r.data.conflicts),
  });

  // Not rendered here: a retag patches this month on click
  // (`budgetOptimistic.ts`), and a project owns its category whatever the
  // tag, so the patch has to know every project — not only the ones with
  // spend this month.
  useQuery({
    queryKey: qk.budget.projectsStatus(),
    queryFn: () => budgetApi.getProjectsStatus().then((res) => res.data),
  });

  // Rule writes refresh along a plan the mutation cache follows: this
  // month's analysis first, then only what a rule can reach. Row writes in
  // the transaction lists are mutations too, planned by `budgetOptimistic.ts`.
  const rulePlan = () => ({ refresh: monthlyRulePlan(year, month) });

  const createMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: budgetApi.createRule,
    onMutate: rulePlan,
  });

  const updateMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: ({ id, rule }: { id: number; rule: object }) =>
      budgetApi.updateRule(id, rule),
    onMutate: rulePlan,
  });

  const deleteMutation = useMutation({
    mutationFn: budgetApi.deleteRule,
    onMutate: rulePlan,
  });

  const handlePreviousMonth = () => {
    if (month === 1) setPeriod(year - 1, 12);
    else setPeriod(year, month - 1);
  };

  const handleNextMonth = () => {
    if (month === 12) setPeriod(year + 1, 1);
    else setPeriod(year, month + 1);
  };

  const handleCurrentMonth = () => {
    setPeriod(today.getFullYear(), today.getMonth() + 1);
  };

  const handleSaveRule = async (ruleData: object) => {
    if (editingRule) {
      await updateMutation.mutateAsync({ id: editingRule.id, rule: ruleData });
    } else {
      await createMutation.mutateAsync(ruleData);
    }
    setEditingRule(null);
    setIsRuleModalOpen(false);
  };

  const openAddModal = () => {
    setEditingRule(null);
    setIsRuleModalOpen(true);
  };

  const toggleExpand = (id: string) =>
    setExpandedRuleId((prev) => (prev === id ? null : id));

  const monthLabel = formatMonthYear(new Date(year, month - 1));
  const isCurrentMonth =
    year === today.getFullYear() && month === today.getMonth() + 1;

  const showFreshness = monthMayStillChange(freshness, year, month, today);
  const isBudgetStale =
    showFreshness &&
    !isAnyScraping &&
    (freshness.tier === "stale" ||
      freshness.tier === "veryStale" ||
      freshness.tier === "never");

  const commandBar = (
    <BudgetCommandBar
      tabs={tabs}
      freshnessBadge={
        showFreshness ? (
          <DataFreshnessBadge
            tier={freshness.tier}
            oldestSyncDate={freshness.oldestSyncDate}
            staleAccounts={freshness.staleAccounts}
            isSyncing={isAnyScraping}
            year={year}
            month={month}
          />
        ) : undefined
      }
      actions={
        <button
          onClick={openAddModal}
          aria-label={t("budget.addRule")}
          className={`inline-flex items-center justify-center gap-2 px-2.5 sm:px-3 md:px-4 text-xs md:text-sm bg-[var(--primary-solid)] text-white rounded-lg hover:bg-[var(--primary-solid-hover)] transition-colors shadow-sm font-medium whitespace-nowrap ${BAR_CONTROL}`}
        >
          <Plus size={18} className="shrink-0" />
          <span className="hidden sm:inline">{t("budget.addRule")}</span>
        </button>
      }
    >
      <PeriodNav
        label={monthLabel}
        isCurrent={isCurrentMonth}
        onPrev={handlePreviousMonth}
        onNext={handleNextMonth}
        onToday={handleCurrentMonth}
        todayTitle={t("budget.currentMonth")}
      />
    </BudgetCommandBar>
  );

  if (isLoading)
    return (
      <div className="space-y-1.5">
        {commandBar}
        <Skeleton variant="card" className="h-28" />
        <Skeleton variant="card" className="h-12" />
        <Skeleton variant="card" className="h-12" />
        <Skeleton variant="card" className="h-12" />
      </div>
    );

  if (isLoadingError)
    return (
      <div className="space-y-1.5">
        {commandBar}
        <LoadError onRetry={refetch} />
      </div>
    );

  const { rules = [], project_spending } = analysis || {};

  // Summary calculations (exclude the Total Budget anchor row)
  const budgetRules: BudgetAnalysisItem[] = rules.filter(
    (item: BudgetAnalysisItem) => !isTotalBudget(item.rule),
  );
  const daysInMonth = new Date(year, month, 0).getDate();
  // The days after today, as the Overview and the forecast count them: their
  // per-day figures divide by this number.
  const daysLeft = isCurrentMonth ? daysInMonth - today.getDate() : daysInMonth;
  const isPastMonth = viewedIdx < todayIdx;


  // SavingsGoalsBudgetSection self-hides when there is nothing to show, so the
  // row needs the same test to decide whether the goals half exists at all.
  const hasGoalMovement = (analysis?.savings_goals?.goals?.length ?? 0) > 0;
  const monthProjects = (project_spending?.projects ?? []) as ProjectSpendingItem[];
  const hasExtras =
    hasGoalMovement ||
    monthProjects.length > 0 ||
    (analysis?.pending_refunds?.items?.length ?? 0) > 0;

  const totalItem = rules.find((i: BudgetAnalysisItem) => isTotalBudget(i.rule));

  // `/budget/trend` is read-only, while the analysis auto-fills an empty
  // month, so the viewed month's column is read off the analysis on screen.
  const monthPoints: MonthTrendPoint[] = (() => {
    const points = (trendPoints ?? []).map((point) =>
      point.year === year && point.month === month && totalItem
        ? {
            year,
            month,
            budget: totalItem.rule.amount,
            actual: Math.max(totalItem.current_amount, 0),
          }
        : { year: point.year, month: point.month, budget: point.budget, actual: point.actual },
    );
    // Only months with something to show: the history starts at the first
    // month that had a budget or spending.
    const first = points.findIndex((point) => point.budget > 0 || point.actual > 0);
    return first === -1 ? [] : points.slice(first);
  })();


  // Both slots always render — a row that omitted them got a wider grid and
  // fell out of line with its neighbours (see LedgerRowAction).
  const buildActions = (item: BudgetAnalysisItem) => (
    <>
      {isOtherExpenses(item) ? (
        // The catch-all has nothing to edit, so its first slot toggles the
        // per-category split instead — the slot count, and so the row's
        // width, stays the same as every rule above it.
        <LedgerRowAction
          kind="breakdown"
          label={
            showOtherBreakdown
              ? t("budget.otherBreakdown.hide")
              : t("budget.otherBreakdown.show")
          }
          pressed={showOtherBreakdown}
          testId="other-expenses-breakdown-toggle"
          onClick={toggleOtherBreakdown}
        />
      ) : (
        <LedgerRowAction
          kind="edit"
          label={t("budget.editRule")}
          onClick={
            item.allow_edit
              ? () => {
                  setEditingRule(item.rule);
                  setIsRuleModalOpen(true);
                }
              : undefined
          }
        />
      )}
      <LedgerRowAction
        kind="delete"
        label={t("budget.deleteRule")}
        pending={deleteMutation.isPending && deleteMutation.variables === item.rule.id}
        onClick={
          item.allow_delete
            ? async () => {
                const ok = await confirm({
                  title: t("budget.deleteRule"),
                  message: t("budget.confirmDeleteRule"),
                  confirmLabel: t("common.delete"),
                  isDestructive: true,
                });
                if (ok) deleteMutation.mutate(item.rule.id);
              }
            : undefined
        }
      />
    </>
  );

  const renderRow = (item: BudgetAnalysisItem) => (
    <BudgetLedgerRow
      key={item.rule.id}
      label={item.rule.name}
      current={item.current_amount}
      total={item.rule.amount}
      isExpanded={expandedRuleId === String(item.rule.id)}
      onToggleExpand={() => toggleExpand(String(item.rule.id))}
      actions={buildActions(item)}
      details={
        isOtherExpenses(item) && showOtherBreakdown ? (
          <OtherExpensesBreakdown
            breakdown={item.breakdown ?? []}
            transactions={item.data}
          />
        ) : undefined
      }
    >
      <div className="ps-3 pb-3">
        <TransactionCollapsibleList
          transactions={item.data}
          isOpen={expandedRuleId === String(item.rule.id)}
          monthMoves
        />
      </div>
    </BudgetLedgerRow>
  );

  return (
    <div className="space-y-1.5">
      {commandBar}

      <BudgetNoticeLine />

      {analysis?.has_own_budget && !isPlaceholderData && (
        <OwnBudgetNotice year={year} month={month} />
      )}

      {totalItem && (
        <BudgetStatusBand
          label={t("budget.totalBudget")}
          spent={totalItem.current_amount}
          total={totalItem.rule.amount}
          stats={[]}
          isStale={isBudgetStale}
          figureAside={
            isPastMonth ? undefined : (
              <span
                className="text-xs text-[var(--text-muted)] whitespace-nowrap"
                data-testid="days-left"
              >
                {t("budget.daysLeft", { count: daysLeft })}
              </span>
            )
          }
          footer={
            <button
              onClick={() => setShowTotalTransactions((v) => !v)}
              className="text-xs font-medium text-[var(--primary-text)] hover:text-[var(--primary-text-hover)] transition-colors"
            >
              {showTotalTransactions
                ? t("budget.hideTransactions")
                : t("budget.viewMonthTransactions")}
            </button>
          }
          barEnd={
            <LedgerRowAction
              kind="edit"
              label={t("budget.editTotalBudget")}
              testId="edit-total-budget"
              onClick={
                totalItem.allow_edit
                  ? () => {
                      setEditingRule(totalItem.rule);
                      setIsRuleModalOpen(true);
                    }
                  : undefined
              }
            />
          }
        >
          <MonthTrendStrip
            points={monthPoints}
            year={year}
            month={month}
            onSelect={(y, m) => {
              setPeriod(y, m);
            }}
          />
          {showTotalTransactions && (
            <TransactionCollapsibleList
              transactions={monthTransactions<Transaction>(rules)}
              isOpen
              monthMoves
            />
          )}
        </BudgetStatusBand>
      )}

      {budgetRules.length === 0 && (
        <EmptyState
          title={t("emptyStates.budget.title")}
          description={t("emptyStates.budget.description")}
          cta={{ label: t("budget.addRule"), onClick: () => setIsRuleModalOpen(true) }}
          demoOffer
        />
      )}

      {budgetRules.length > 1 && (
        <RuleSortControl value={ruleSort} onChange={setRuleSort} />
      )}

      {rules.length > 0 && (
        <div className="w-full space-y-1.5">
          {sortRules(budgetRules, ruleSort).map(renderRow)}
        </div>
      )}

      {/* Goals, projects and refunds sit beside the ledger rather than in
          it, so they share a shaded region of their own — the shade behind
          the cards is what separates them from the rule rows above. */}
      {hasExtras && (
        <section
          data-testid="budget-extras"
          aria-label={t("budget.alsoThisMonth")}
          className="rounded-2xl bg-[var(--surface-light)]/25 p-1.5 md:p-2 space-y-1.5"
        >
          <p className="type-label px-1.5 pt-0.5 text-[var(--text-muted)]">
            {t("budget.alsoThisMonth")}
          </p>
          {/* Goals and projects share one row, half each. Both are month summaries
              that sit beside the ledger rather than in it, and neither earns a full
              row alone — projects used to ride in the 272px rail beside the ledger,
              which left a tall column of empty space under it and was too narrow
              for the transaction lists it now expands to. Either half takes the
              whole row when the other has nothing to show. */}
          {(hasGoalMovement || monthProjects.length > 0) && (
            <div className="flex flex-col xl:flex-row items-start gap-1.5">
              {hasGoalMovement && (
                <div className="w-full min-w-0 xl:flex-1">
                  <SavingsGoalsBudgetSection month={analysis?.savings_goals} />
                </div>
              )}
              {monthProjects.length > 0 && (
                <div className="w-full min-w-0 xl:flex-1">
                  <ProjectsThisMonthSummary
                    projects={monthProjects}
                    onViewAll={onViewProjects}
                  />
                </div>
              )}
            </div>
          )}

          {analysis?.pending_refunds && (
            <PendingRefundsSection pendingRefunds={analysis.pending_refunds} />
          )}
        </section>
      )}

      <BudgetRuleModal
        isOpen={isRuleModalOpen}
        onClose={() => {
          setIsRuleModalOpen(false);
          setEditingRule(null);
        }}
        onSave={handleSaveRule}
        initialData={editingRule}
        selectedYear={year}
        selectedMonth={month}
      />
    </div>
  );
};

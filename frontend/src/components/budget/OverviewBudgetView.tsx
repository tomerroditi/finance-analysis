import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { Lock, Repeat } from "lucide-react";
import i18n from "../../i18n";
import {
  analyticsApi,
  budgetApi,
  type BudgetLongRule,
  type SavingsGoalMonth,
} from "../../services/api";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatShortDate } from "../../utils/dateFormatting";
import type { BudgetLinkParams, BudgetTabId } from "../../utils/budgetNavigation";
import { Skeleton } from "../common/Skeleton";
import { ForwardArrow } from "../common/ForwardArrow";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useBudgetTrend } from "../../hooks/useBudgetTrend";
import { useBudgetFreshness } from "../../hooks/useBudgetFreshness";
import { dashboardCardLink } from "../../hooks/useScrollToDashboardCard";
import { useIsAnyScraping } from "../../stores/scrapingStore";
import { DataFreshnessBadge } from "./DataFreshnessBadge";
import { BAR_CONTROL, BudgetCommandBar, PeriodNav } from "./BudgetCommandBar";
import { CommitmentBar } from "./overview/CommitmentBar";
import { AcrossAllThree } from "./overview/AcrossAllThree";
import { AttentionList, type AttentionItem } from "./overview/AttentionList";
import { BudgetTrendChart } from "./overview/BudgetTrendChart";
import { LongRules } from "./overview/LongRules";
import { TidyUp } from "./overview/TidyUp";
import { monthStatus, type MonthStatus } from "./overview/overviewStatus";
import { monthlyAlerts, percentOf, rankRules, type MonthlyAlert } from "./overview/ruleMath";
import { uncategorizedSummary } from "./monthTransactions";
import { LoadingSpinner } from "../common/LoadingSpinner";

/** Months in the budget-vs-actual figure. Closed months compare cleanly. */
const TREND_MONTHS = 12;

/** A rule is "close to its limit" once this full — the ledger rows' threshold. */
const HOT = 90;

const HEADLINE_TONE: Record<MonthStatus["kind"], string> = {
  free: "text-emerald-400",
  closedUnder: "text-emerald-400",
  over: "text-rose-400",
  closedOver: "text-rose-400",
  notStarted: "",
  noBudget: "",
};

interface OverviewBudgetViewProps {
  /** Tab group rendered into the shared command bar. */
  tabs: React.ReactNode;
  /** Open another tab on a period or project — every row here leads somewhere. */
  onOpenTab: (tab: BudgetTabId, params?: BudgetLinkParams) => void;
  /** Month to open on, when the link that got here named one. */
  initialYear?: number;
  initialMonth?: number;
}

/**
 * The Budget page's Overview tab: one month read across all three kinds.
 *
 * Deliberately free of pacing. Spend is not spread evenly through a month —
 * rent, school fees and insurances land in the first days — so a "you should be
 * 63% through by now" reading calls every first week an overspend. Instead the
 * month is decomposed into what was always going to happen (recurring charges),
 * what was chosen day to day, what is still owed before month end, and what is
 * genuinely free; the projection is built from those parts rather than from
 * elapsed days.
 *
 * The page reads top to bottom as answer, then action, then context: one hero
 * card states where the month stands (and what left the accounts across all
 * three kinds of budget), the rules needing a decision sit beside it, the
 * month's unfinished bookkeeping follows, and the twelve-month trend and the
 * yearly/project rules close it. Every row leads to the place it is fixed —
 * the screen used to name problems without offering a way to any of them.
 *
 * Stepping back to a settled month changes the question from "can I still act?"
 * to "how did it close?", so the screen changes with it: nothing is committed,
 * the projection becomes a final figure, and only monthly rules keep a
 * percentage — yearly and project rules report what that month contributed,
 * because their own percentages always describe today.
 */
export const OverviewBudgetView: React.FC<OverviewBudgetViewProps> = ({
  tabs,
  onOpenTab,
  initialYear,
  initialMonth,
}) => {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const today = new Date();
  const [year, setYear] = useState(initialYear ?? today.getFullYear());
  const [month, setMonth] = useState(initialMonth ?? today.getMonth() + 1);

  const { data: overview, isLoading } = useQuery({
    queryKey: qk.budget.overview(year, month, false),
    queryFn: () => budgetApi.getOverview(year, month).then((res) => res.data),
    placeholderData: keepPreviousData,
  });

  // Warm from the other tabs' prefetch in practice — the Overview only needs
  // its leftovers (unbudgeted, uncategorized, refunds, goals) and the monthly
  // rules' fill, which ride along on the month analysis rather than being
  // asked of a second endpoint.
  const { data: analysis } = useQuery({
    queryKey: qk.budget.analysis(year, month, false),
    queryFn: () => budgetApi.getAnalysis(year, month, false).then((res) => res.data),
    placeholderData: keepPreviousData,
  });

  // The fixed/committed split is built from *confirmed* recurring charges. A
  // month with none reads as a row of zeros, which looks broken rather than
  // unconfigured — so that is the one case where the candidates awaiting a
  // verdict are asked for, to say what would fill it in.
  //
  // Deliberately not limited to the live month. A settled month with nothing
  // on the fixed side is explained by the same unreviewed candidates, and
  // "live" is the server's call: a hosted backend on UTC still reports the
  // old month for the first hours of a new one in a timezone ahead of it,
  // and the note vanished for exactly those hours.
  const noFixedSplit =
    !!overview &&
    overview.fixed_charge_count === 0 &&
    overview.charges_due.length === 0;
  const { data: recurring } = useQuery({
    queryKey: qk.analytics.recurring(false),
    queryFn: () => analyticsApi.getRecurring(false).then((res) => res.data),
    enabled: noFixedSplit,
  });
  const pendingRecurring = noFixedSplit ? (recurring?.pending_count ?? 0) : 0;

  const freshness = useBudgetFreshness();
  const isAnyScraping = useIsAnyScraping();

  const trend = useBudgetTrend(year, month, TREND_MONTHS, false);

  const locale = i18n.language === "he" ? "he-IL" : "en-US";
  const monthLabel = new Date(year, month - 1).toLocaleString(locale, { month: "long" });
  const periodLabel = new Date(year, month - 1).toLocaleString(locale, {
    month: "long",
    year: "numeric",
  });
  const isCurrentMonth =
    year === today.getFullYear() && month === today.getMonth() + 1;

  // Same gate the Monthly tab applies: a month can only be short of data if it
  // ends on or after the oldest sync. As the landing tab, the Overview has to
  // carry this warning — it was the first thing the page said before, and
  // moving the landing tab must not quietly drop it.
  const viewedIndex = year * 12 + (month - 1);
  const currentIndex = today.getFullYear() * 12 + today.getMonth();
  const monthEnd = new Date(year, month, 0, 23, 59, 59, 999).getTime();
  const monthCouldBeIncomplete =
    viewedIndex <= currentIndex &&
    (isCurrentMonth ||
      (freshness.oldestSyncDate !== null &&
        monthEnd >= new Date(freshness.oldestSyncDate).getTime()));
  const showFreshness = freshness.hasScrapableAccounts && monthCouldBeIncomplete;

  const step = (delta: number) => {
    const next = new Date(year, month - 1 + delta);
    setYear(next.getFullYear());
    setMonth(next.getMonth() + 1);
  };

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
    >
      <PeriodNav
        label={periodLabel}
        isCurrent={isCurrentMonth}
        onPrev={() => step(-1)}
        onNext={() => step(1)}
        onToday={() => {
          setYear(today.getFullYear());
          setMonth(today.getMonth() + 1);
        }}
        todayTitle={t("budget.currentMonth")}
      />
      {viewedIndex < currentIndex && (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium text-[var(--text-muted)] bg-[var(--surface-light)]/40 ${BAR_CONTROL}`}
        >
          <Lock size={12} />
          {t("budget.overview.closed")}
        </span>
      )}
    </BudgetCommandBar>
  );

  if (isLoading || !overview) {
    return (
      <div className="space-y-1.5">
        {commandBar}
        <Skeleton variant="card" className="h-24" />
        <Skeleton variant="card" className="h-64" />
        <Skeleton variant="card" className="h-40" />
      </div>
    );
  }

  const {
    is_current_month: isCurrent,
    monthly_spent: spent,
    monthly_budget: budget,
    charges_due: chargesDue,
    days_left: daysLeft,
    long_envelopes: longRules,
  } = overview;

  const status = monthStatus(overview);
  const openMonthly = () => onOpenTab("monthly", { year, month });
  const openLongRule = (rule: BudgetLongRule) =>
    rule.kind === "project"
      ? onOpenTab("projects", { project: rule.category })
      : onOpenTab("yearly", { year });

  // Monthly trouble is read off the month's analysis (what the server's
  // `/budget/alerts` computes, from the same rule view); the long rules are
  // already in the overview payload. Neither is fetched twice.
  const monthlyAttention: AttentionItem[] = monthlyAlerts(analysis?.rules ?? [], HOT / 100).map(
    (alert: MonthlyAlert) => ({
      key: `monthly-${alert.rule_id}`,
      name: alert.name,
      kind: "monthly" as const,
      percent: Math.round(alert.percentage * 100),
      remaining: alert.amount - alert.spent,
      onOpen: openMonthly,
    }),
  );
  // A settled month lists monthly rules only: a yearly or project rule's
  // percentage always describes today, never the month being looked back on.
  const longAttention: AttentionItem[] = isCurrent
    ? longRules
        .filter((rule) => percentOf(rule) >= HOT)
        .map((rule: BudgetLongRule) => ({
          key: `${rule.kind}-${rule.name}`,
          name: rule.name,
          kind: rule.kind,
          percent: percentOf(rule),
          remaining: rule.budget - rule.spent,
          onOpen: () => openLongRule(rule),
        }))
    : [];
  const attention = [...monthlyAttention, ...longAttention].sort(
    (a, b) => b.percent - a.percent,
  );

  const otherRow = (analysis?.rules ?? []).find(
    (item: { rule: { name: string } }) => item.rule.name === "Other Expenses",
  );
  const unbudgetedAmount = otherRow?.current_amount ?? 0;
  const { count: uncategorizedCount, amount: uncategorizedAmount } =
    uncategorizedSummary(analysis);
  const refunds = analysis?.pending_refunds;
  const refundsCount = refunds?.items?.length ?? 0;
  const goals: SavingsGoalMonth | undefined = analysis?.savings_goals;
  const intoGoals = (goals?.goals ?? []).reduce((sum, row) => sum + row.added + row.income, 0);
  const hasTidyUp = uncategorizedCount > 0 || unbudgetedAmount > 0 || refundsCount > 0;

  const headlineLabel = {
    free: t("budget.overview.freeToSpend"),
    over: t("budget.overview.headlineOver"),
    closedUnder: t("budget.overview.headlineClosedUnder"),
    closedOver: t("budget.overview.headlineClosedOver"),
    notStarted: t("budget.overview.headlineNotStarted"),
    noBudget: t("budget.overview.headlineNoBudget"),
  }[status.kind];

  const chip =
    status.kind === "free"
      ? {
          tone: "bg-emerald-500/15 text-emerald-400",
          text: t("budget.overview.chipOnTrack", { amount: formatCurrency(status.delta) }),
        }
      : status.kind === "over"
        ? {
            tone: "bg-rose-500/15 text-rose-400",
            text:
              status.delta < 0
                ? t("budget.overview.chipHeadingOver", {
                    amount: formatCurrency(Math.abs(status.delta)),
                  })
                : t("budget.overview.chipCommittedOver"),
          }
        : null;

  return (
    <div className="space-y-1.5">
      {commandBar}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5">
        {/* The answer: where the month stands / how it closed. */}
        <div
          data-testid="overview-hero"
          className="xl:col-span-7 bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3.5"
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex flex-col gap-1 min-w-0">
              <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                {isCurrent
                  ? t("budget.overview.whereItStands")
                  : status.kind === "notStarted"
                    ? t("budget.overview.notStartedYet", { month: monthLabel })
                    : t("budget.overview.howItClosed", { month: monthLabel })}
              </p>
              <p className="flex items-baseline gap-2 flex-wrap">
                <span
                  data-testid="overview-headline"
                  className={`text-3xl md:text-4xl font-bold font-mono leading-none ${HEADLINE_TONE[status.kind]}`}
                >
                  {formatCurrency(status.amount)}
                </span>
                <span className="text-sm font-semibold">{headlineLabel}</span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {budget > 0
                  ? t("budget.overview.spentOfBudget", {
                      spent: formatCurrency(spent),
                      budget: formatCurrency(budget),
                      percent: status.spentPercent,
                    })
                  : t("budget.overview.noBudgetForMonth")}
                {status.perDay !== null && (
                  <>
                    {" · "}
                    {t("budget.overview.perDayLeft", {
                      amount: formatCurrency(status.perDay),
                      count: daysLeft,
                    })}
                  </>
                )}
              </p>
            </div>
            {chip && (
              <span
                data-testid="overview-status-chip"
                className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold ${chip.tone}`}
              >
                {chip.text}
              </span>
            )}
          </div>

          {/* The headline already states what is free, so the legend does not. */}
          <CommitmentBar overview={overview} height={16} hideFreeInLegend={isCurrent} />

          {pendingRecurring > 0 && (
            <Link
              to={dashboardCardLink("recurring")}
              data-testid="overview-recurring-nudge"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--primary)]/10 text-[13px] hover:bg-[var(--primary)]/15 transition-colors"
            >
              <Repeat size={16} className="shrink-0 text-[var(--primary)]" />
              <span className="flex-1 min-w-0 text-pretty">
                {t("budget.overview.recurringNudge", { count: pendingRecurring })}
              </span>
              <span className="shrink-0 font-semibold text-[var(--primary)] whitespace-nowrap">
                {t("budget.overview.recurringNudgeAction")} <ForwardArrow />
              </span>
            </Link>
          )}

          {isCurrent && chargesDue.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                {t("budget.overview.stillToLand")}
              </p>
              <ul className="flex flex-wrap gap-1.5">
                {chargesDue.map((charge) => (
                  <li
                    key={`${charge.label}-${charge.expected_date}`}
                    data-testid="overview-charge-due"
                    className="inline-flex items-baseline gap-1.5 max-w-full px-2.5 py-1 rounded-lg border border-[var(--surface-light)] text-xs"
                  >
                    <span className="font-semibold truncate" dir="auto">
                      {charge.label}
                    </span>
                    <span className="font-mono">{formatCurrency(charge.amount)}</span>
                    <span className="text-[var(--text-muted)]">
                      {formatShortDate(charge.expected_date)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-auto">
            <AcrossAllThree
              overview={overview}
              monthLabel={monthLabel}
              intoGoals={intoGoals}
              onOpen={(tab) =>
                onOpenTab(tab, tab === "monthly" ? { year, month } : tab === "yearly" ? { year } : {})
              }
            />
          </div>
        </div>

        {/* The action: rules that need a decision. */}
        <div className="xl:col-span-5">
          <AttentionList items={attention} isPast={!isCurrent} monthLabel={monthLabel} />
        </div>
      </div>

      {/* Bookkeeping comes before the chart in reading order (and on a phone),
          but sits beside it on a wide screen; with nothing to tidy the chart
          takes the whole row. */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5">
        {hasTidyUp && (
          <div className="xl:col-span-5 xl:order-2">
            <TidyUp
              unbudgetedAmount={unbudgetedAmount}
              unbudgetedCount={otherRow?.data?.length ?? 0}
              uncategorizedCount={uncategorizedCount}
              uncategorizedAmount={uncategorizedAmount}
              refundsAmount={refunds?.total_expected ?? 0}
              refundsCount={refundsCount}
              onOpenMonthly={openMonthly}
            />
          </div>
        )}
        <div
          className={`${hasTidyUp ? "xl:col-span-7" : "xl:col-span-12"} bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3`}
        >
          <p className="font-bold text-sm md:text-base">{t("budget.overview.trendTitle")}</p>
          {trend.isLoading ? (
            <LoadingSpinner size="inline" />
          ) : trend.hasData ? (
            <BudgetTrendChart
              data={trend.data}
              onSelectMonth={(nextYear, nextMonth) => {
                setYear(nextYear);
                setMonth(nextMonth);
              }}
            />
          ) : (
            <p className="text-sm text-[var(--text-muted)]">
              {t("budget.spendOverTimeEmpty")}
            </p>
          )}
        </div>
      </div>

      <LongRules
        rules={rankRules(longRules)}
        monthLabel={monthLabel}
        isPast={!isCurrent}
        onOpen={openLongRule}
      />
    </div>
  );
};

import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { AlertTriangle, HelpCircle, Lock, Target, Undo2, Wallet } from "lucide-react";
import i18n from "../../i18n";
import { budgetApi, type BudgetLongRule, type SavingsGoalMonth } from "../../services/api";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatShortDate } from "../../utils/dateFormatting";
import { Skeleton } from "../common/Skeleton";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useBudgetTrend } from "../../hooks/useBudgetTrend";
import { useBudgetFreshness } from "../../hooks/useBudgetFreshness";
import { useIsAnyScraping } from "../../stores/scrapingStore";
import { DataFreshnessBadge } from "./DataFreshnessBadge";
import { BAR_CONTROL, BudgetCommandBar, PeriodNav } from "./BudgetCommandBar";
import { RuleSparkline } from "./RuleSparkline";
import { CommitmentBar } from "./overview/CommitmentBar";
import { AcrossAllThree } from "./overview/AcrossAllThree";
import { LongRules } from "./overview/LongRules";
import { monthlyAlerts, percentOf, rankRules, type MonthlyAlert } from "./overview/ruleMath";
import { isTotalBudget, uncategorizedSummary } from "./monthTransactions";
import { LoadingSpinner } from "../common/LoadingSpinner";

/** Months in the budget-vs-actual figure. Closed months compare cleanly. */
const TREND_MONTHS = 12;

/** A rule is "hot" once this full — the same threshold the ledger rows use. */
const HOT = 90;

interface AttentionItem {
  key: string;
  name: string;
  kind: "monthly" | "yearly" | "project";
  percent: number;
  /** Signed: positive is headroom left, negative is the overspend. */
  remaining: number;
}

function Kpi({
  label,
  value,
  sub,
  tone = "muted",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "muted" | "good" | "bad";
}) {
  const subColor =
    tone === "good"
      ? "text-emerald-400"
      : tone === "bad"
        ? "text-rose-400"
        : "text-[var(--text-muted)]";
  return (
    <div className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm px-4 py-3.5 flex flex-col gap-1.5 min-w-0">
      <p className="text-xs uppercase tracking-wide text-[var(--text-muted)] truncate">
        {label}
      </p>
      <p dir="ltr" className="text-xl md:text-[22px] font-bold font-mono leading-tight">
        {value}
      </p>
      <span className={`text-[11px] ${subColor}`}>{sub}</span>
    </div>
  );
}

function LooseEnd({
  icon: Icon,
  figure,
  caption,
  tone,
}: {
  icon: typeof Wallet;
  figure: string;
  caption: string;
  tone?: "warn";
}) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <span className="inline-flex p-1.5 rounded-lg bg-[var(--surface-light)]/60 text-[var(--text-muted)] shrink-0">
        <Icon size={16} />
      </span>
      <div className="flex flex-col min-w-0">
        <span
          dir="ltr"
          className={`text-[13px] font-bold font-mono ${tone === "warn" ? "text-amber-400" : ""}`}
        >
          {figure}
        </span>
        <span className="text-[11px] text-[var(--text-muted)] truncate">{caption}</span>
      </div>
    </div>
  );
}

interface OverviewBudgetViewProps {
  /** Tab group rendered into the shared command bar. */
  tabs: React.ReactNode;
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
 * Stepping back to a settled month changes the question from "can I still act?"
 * to "how did it close?", so the screen changes with it: nothing is committed,
 * the projection becomes a final figure, and only monthly rules keep a
 * percentage — yearly and project rules report what that month contributed,
 * because their own percentages always describe today.
 */
export const OverviewBudgetView: React.FC<OverviewBudgetViewProps> = ({
  tabs,
  initialYear,
  initialMonth,
}) => {
  const { t } = useTranslation();
  const [trendBox, trendBoxRef] = useState<HTMLDivElement | null>(null);
  const [trendBoxHeight, setTrendBoxHeight] = useState(0);
  useEffect(() => {
    if (!trendBox) return;
    const measure = () => setTrendBoxHeight(trendBox.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(trendBox);
    return () => observer.disconnect();
  }, [trendBox]);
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

  const freshness = useBudgetFreshness();
  const isAnyScraping = useIsAnyScraping();

  const trend = useBudgetTrend(year, month, TREND_MONTHS, false);
  const trendLabels = useMemo(
    () => trend.data.map((point) => point.key),
    [trend.data],
  );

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
      {!isCurrentMonth && (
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
    committed_remaining: committed,
    free_to_spend: free,
    projected,
    charges_due: chargesDue,
    days_left: daysLeft,
    long_envelopes: longRules,
  } = overview;

  const spentPercent =
    budget > 0 ? Math.round((Math.max(spent, 0) / budget) * 100) : 0;
  const finalOrProjected = projected ?? spent;
  const delta = budget - finalOrProjected;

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
    }),
  );
  const longAttention: AttentionItem[] = longRules
    .filter((rule) => percentOf(rule) >= HOT)
    .map((rule: BudgetLongRule) => ({
      key: `${rule.kind}-${rule.name}`,
      name: rule.name,
      kind: rule.kind,
      percent: percentOf(rule),
      remaining: rule.budget - rule.spent,
    }));
  const attention = [...monthlyAttention, ...longAttention].sort(
    (a, b) => b.percent - a.percent,
  );
  const overCount = attention.filter((item) => item.percent > 100).length;
  const hotCount = attention.length - overCount;

  const otherRow = (analysis?.rules ?? []).find(
    (item: { rule: { name: string } }) => item.rule.name === "Other Expenses",
  );
  const { count: uncategorizedCount, amount: uncategorizedAmount } =
    uncategorizedSummary(analysis);
  const refunds = analysis?.pending_refunds;
  const goals: SavingsGoalMonth | undefined = analysis?.savings_goals;
  const intoGoals = (goals?.goals ?? []).reduce((sum, row) => sum + row.added + row.income, 0);

  const ruleCount =
    (analysis?.rules ?? []).filter(
      (item: { rule: { name: string; category: string } }) =>
        !isTotalBudget(item.rule) && item.rule.name !== "Other Expenses",
    ).length + longRules.length;

  return (
    <div className="space-y-1.5">
      {commandBar}

      {/* KPI strip. On a settled month the forward-looking tiles become
          backward-looking ones — there is no commitment or projection left. */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-1.5">
        <Kpi
          label={t("budget.overview.spent")}
          value={formatCurrency(spent)}
          sub={t("budget.overview.ofMonthly", {
            amount: formatCurrency(budget),
            percent: spentPercent,
          })}
        />
        {isCurrent ? (
          <Kpi
            label={t("budget.overview.fixedCommitted")}
            value={formatCurrency(committed)}
            sub={t("budget.overview.chargesDueCount", { count: chargesDue.length })}
          />
        ) : (
          <Kpi
            label={
              delta < 0
                ? t("budget.overview.overBudgetSegment")
                : t("budget.overview.freeToSpend")
            }
            value={formatCurrency(Math.abs(delta))}
            sub={
              delta < 0
                ? t("budget.overview.closedOver")
                : t("budget.overview.closedUnder")
            }
            tone={delta < 0 ? "bad" : "good"}
          />
        )}
        {isCurrent && (
          <Kpi
            label={t("budget.overview.freeToSpend")}
            value={formatCurrency(free)}
            sub={t("budget.overview.perDay", {
              amount: formatCurrency(daysLeft > 0 ? free / daysLeft : free),
            })}
            tone={free < 0 ? "bad" : "good"}
          />
        )}
        {isCurrent && (
          <Kpi
            label={t("budget.overview.projected")}
            value={formatCurrency(finalOrProjected)}
            sub={
              delta < 0
                ? t("budget.overview.overBudget", {
                    amount: formatCurrency(Math.abs(delta)),
                  })
                : t("budget.overview.underBudget", {
                    amount: formatCurrency(delta),
                  })
            }
            tone={delta < 0 ? "bad" : "good"}
          />
        )}
        <Kpi
          label={t("budget.overview.attention")}
          value={t("budget.overview.attentionCounts", {
            over: overCount,
            hot: hotCount,
          })}
          sub={t("budget.overview.ofRules", { count: ruleCount })}
          tone={overCount > 0 ? "bad" : "muted"}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5">
        {/* Where the month stands / how it closed. */}
        <div className="xl:col-span-7 bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3">
          <p className="font-bold text-sm md:text-base">
            {isCurrent
              ? t("budget.overview.whereItStands")
              : t("budget.overview.howItClosed", { month: monthLabel })}
          </p>

          <CommitmentBar overview={overview} height={16} />

          {isCurrent && (
            <div className="border-t border-[var(--surface-light)] pt-3 flex flex-col gap-1">
              <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                {t("budget.overview.stillToLand")}
              </p>
              <p className="text-[13px]">
                {chargesDue.length === 0
                  ? t("budget.overview.nothingToLand")
                  : chargesDue
                      .map(
                        (charge) =>
                          `${charge.label} ${formatCurrency(charge.amount)} (${formatShortDate(charge.expected_date)})`,
                      )
                      .join(" · ")}
              </p>
            </div>
          )}

          <div className="border-t border-[var(--surface-light)] pt-3 flex flex-col gap-2.5">
            <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
              {t("budget.overview.looseEnds")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <LooseEnd
                icon={Wallet}
                figure={formatCurrency(otherRow?.current_amount ?? 0)}
                caption={`${t("budget.overview.unbudgetedSpend")} · ${t("budget.overview.transactionCount", { count: otherRow?.data?.length ?? 0 })}`}
                tone={(otherRow?.current_amount ?? 0) > 0 ? "warn" : undefined}
              />
              <LooseEnd
                icon={HelpCircle}
                figure={String(uncategorizedCount)}
                caption={`${t("budget.overview.uncategorized")} · ${t("budget.overview.notCounted", { amount: formatCurrency(uncategorizedAmount) })}`}
                tone={uncategorizedCount > 0 ? "warn" : undefined}
              />
              <LooseEnd
                icon={Undo2}
                figure={formatCurrency(refunds?.total_expected ?? 0)}
                caption={`${t("budget.pendingRefunds")} · ${t("budget.overview.expectedBackCount", { count: refunds?.items?.length ?? 0 })}`}
              />
              <LooseEnd
                icon={Target}
                figure={formatCurrency(intoGoals)}
                caption={t("budget.goals.into")}
              />
            </div>
          </div>
        </div>

        {/* Needs attention / rule by rule. */}
        <div className="xl:col-span-5 bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex p-1.5 rounded-lg bg-rose-500/15 text-rose-400 shrink-0">
                <AlertTriangle size={16} />
              </span>
              <p className="font-bold text-sm md:text-base truncate">
                {isCurrent
                  ? t("budget.overview.needsAttention")
                  : t("budget.overview.monthlyRules")}
              </p>
            </div>
            <span className="text-xs text-[var(--text-muted)] shrink-0">
              {isCurrent
                ? attention.length
                : t("budget.overview.monthlyRulesOnly")}
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            {(isCurrent
              ? attention
              : monthlyAttention.sort((a, b) => b.percent - a.percent)
            ).map((item) => (
              <div
                key={item.key}
                data-testid="overview-attention-row"
                className="flex items-center gap-3 px-3 py-2 rounded-xl border border-[var(--surface-light)]"
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.percent > 100 ? "bg-rose-500" : "bg-amber-500"}`}
                />
                <span className="flex-1 min-w-0 font-semibold text-sm truncate" dir="auto">
                  {item.name}
                </span>
                <span
                  dir="ltr"
                  className={`text-xs font-mono font-bold shrink-0 ${item.percent > 100 ? "text-rose-400" : "text-amber-400"}`}
                >
                  {item.percent}%
                </span>
                <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">
                  {item.remaining < 0
                    ? t("budget.overByAmount", {
                        amount: formatCurrency(Math.abs(item.remaining)),
                      })
                    : t("budget.remainingAmount", {
                        amount: formatCurrency(item.remaining),
                      })}
                </span>
              </div>
            ))}
            {(isCurrent ? attention : monthlyAttention).length === 0 && (
              <p className="text-sm text-emerald-400 py-2">{t("budget.allGood")}</p>
            )}
          </div>

          {!isCurrent && (
            <p className="text-[11px] text-[var(--text-muted)] text-pretty mt-auto">
              {t("budget.overview.closedAgainstLimit", { month: monthLabel })}
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5">
        <div className="xl:col-span-7 bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] shadow-sm p-4 md:p-5 flex flex-col gap-3">
          <p className="font-bold text-sm md:text-base">{t("budget.trend.title")}</p>
          {trend.isLoading ? (
            <LoadingSpinner size="inline" />
          ) : trend.hasData ? (
            // The chart fills what its card has beside "across all three"
            // rather than a fixed 96px strip over an empty card. The box is
            // measured and the chart drawn absolutely inside it, so the chart
            // never feeds back into the height it is given.
            <div
              ref={trendBoxRef}
              data-testid="overview-trend-box"
              className="relative flex-1 min-h-24"
            >
              <div className="absolute inset-0">
                <RuleSparkline
                  variant="bars"
                  series={trend.data.map((point) => point.actual)}
                  labels={trendLabels}
                  budget={trend.data[trend.data.length - 1]?.budget ?? 0}
                  budgets={trend.data.map((point) => point.budget)}
                  height={Math.max(96, Math.floor(trendBoxHeight))}
                  fluid
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">
              {t("budget.spendOverTimeEmpty")}
            </p>
          )}
        </div>
        <div className="xl:col-span-5">
          <AcrossAllThree overview={overview} monthLabel={monthLabel} />
        </div>
      </div>

      <LongRules
        rules={rankRules(longRules)}
        monthLabel={monthLabel}
        isPast={!isCurrent}
      />
    </div>
  );
};

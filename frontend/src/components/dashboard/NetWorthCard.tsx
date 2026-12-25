import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  ComposedChart,
  LineChart,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  Cell,
} from "recharts";
import { analyticsApi, liabilitiesApi } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useTranslation } from "react-i18next";
import { formatCurrency, formatChange, formatPercentChange } from "../../utils/numberFormatting";
import {
  CHART_FONT_SIZE,
  AXIS_DEFAULTS,
  BAR_RADIUS,
  CHART_TEXT_COLOR,
  formatAxisNumber,
} from "../../utils/chartStyle";
import { ChartTooltip } from "../charts/ChartTooltip";
import { ChartLegend } from "../charts/ChartLegend";
import { LoadError } from "../common/LoadError";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { formatMonthCompact, formatMonthYear, monthsAgoKey } from "../../utils/dateFormatting";

type NetWorthView = "all" | "bank_balance" | "investments" | "net_worth" | "debt_payments";

const DEBT_TOTAL_COLOR = "#f43f5e";
const DEBT_COLORS = [
  "#3b82f6", "#f59e0b", "#8b5cf6", "#06b6d4",
  "#ec4899", "#10b981", "#f97316", "#6366f1",
];


/** Net Worth analytics dashboard card (period chips + bank/investments/net-worth/debt toggle). */
export function NetWorthCard() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const [netWorthView, setNetWorthView] = useState<NetWorthView>("all");

  // Only the debt view reads these, so they wait until it is opened.
  const {
    data: debtPaymentsData,
    isPending: isDebtPaymentsLoading,
    isLoadingError: debtPaymentsFailed,
    refetch: refetchDebtPayments,
  } = useQuery({
    queryKey: qk.analytics.debtPayments(),
    queryFn: async () => (await analyticsApi.getDebtPaymentsOverTime()).data,
    enabled: netWorthView === "debt_payments",
  });

  const {
    data: debtOverTime,
    isPending: isDebtLoading,
    isLoadingError: debtFailed,
    refetch: refetchDebt,
  } = useQuery<{ total: { date: string; balance: number }[] }>({
    queryKey: qk.liabilities.debtOverTime(),
    queryFn: async () => (await liabilitiesApi.getDebtOverTime()).data,
    enabled: netWorthView === "debt_payments",
  });

  const {
    data: netWorthData,
    isPending: isNetWorthLoading,
    isLoadingError: netWorthFailed,
    refetch: refetchNetWorth,
  } = useQuery({
    queryKey: qk.analytics.netWorthOverTime(),
    queryFn: async () => (await analyticsApi.getNetWorthOverTime()).data,
  });

  const netWorthDeltas = useMemo(() => {
    if (!netWorthData || netWorthData.length < 2) return null;
    return netWorthData.slice(1).map((d, i) => ({
      month: d.month,
      bank_balance: d.bank_balance,
      investment_value: d.investment_value,
      net_worth: d.net_worth,
      bank_balance_delta: d.bank_balance - netWorthData[i].bank_balance,
      investment_value_delta: d.investment_value - netWorthData[i].investment_value,
      net_worth_delta: d.net_worth - netWorthData[i].net_worth,
    }));
  }, [netWorthData]);

  // Monthly debt payments stacked per tag, plus the outstanding debt at each month's end.
  const debtSeries = useMemo(() => {
    if (!debtPaymentsData || debtPaymentsData.length === 0) return null;
    const allTags = Array.from(
      new Set(debtPaymentsData.flatMap((d: { tags: Record<string, number> }) => Object.keys(d.tags))),
    ).sort() as string[];
    const paymentsByMonth = new Map<string, Record<string, number>>(
      debtPaymentsData.map((d: { month: string; tags: Record<string, number> }) => [d.month, d.tags]),
    );
    const debtPoints = debtOverTime?.total ?? [];
    const months = Array.from(
      new Set([...paymentsByMonth.keys(), ...debtPoints.map((p) => p.date.slice(0, 7))]),
    ).sort();
    let pointIdx = 0;
    let debt: number | undefined;
    const rows = months.map((month) => {
      while (pointIdx < debtPoints.length && debtPoints[pointIdx].date.slice(0, 7) <= month) {
        debt = debtPoints[pointIdx].balance;
        pointIdx++;
      }
      const tags = paymentsByMonth.get(month) ?? {};
      const row: Record<string, number | string | undefined> = { month, debt };
      for (const tag of allTags) row[tag] = tags[tag] || 0;
      return row;
    });
    return { allTags, rows };
  }, [debtPaymentsData, debtOverTime]);

  const seriesConfig = {
    bank_balance: {
      label: t("dashboard.bankBalance"),
      color: "#f59e0b",
      dataKey: "bank_balance" as const,
      deltaKey: "bank_balance_delta" as const,
    },
    investments: {
      label: t("dashboard.investmentValue"),
      color: "#6366f1",
      dataKey: "investment_value" as const,
      deltaKey: "investment_value_delta" as const,
    },
    net_worth: {
      label: t("dashboard.netWorth"),
      color: "#ef4444",
      dataKey: "net_worth" as const,
      deltaKey: "net_worth_delta" as const,
    },
  };

  const chartTooltip = (
    <ChartTooltip labelFormatter={(m) => formatMonthYear(String(m) + "-01")} />
  );

  const renderChart = () => {
    if (netWorthView === "debt_payments") {
      if (isDebtPaymentsLoading || isDebtLoading) return <LoadingSpinner />;
      if (!debtSeries) {
        if (debtPaymentsFailed) return <LoadError onRetry={refetchDebtPayments} />;
        return <p className="text-[var(--text-muted)]">{t("common.noData")}</p>;
      }
      const lastTag = debtSeries.allTags[debtSeries.allTags.length - 1];
      const chart = (
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={debtSeries.rows} margin={{ top: 8, bottom: 4, left: 0, right: 0 }}>
            <XAxis dataKey="month" {...AXIS_DEFAULTS} tickFormatter={formatMonthCompact} />
            <YAxis
              yAxisId="left"
              {...AXIS_DEFAULTS}
              tickFormatter={formatAxisNumber}
              width={56}
              label={{
                value: t("dashboard.monthlyDebtPayment"),
                angle: -90,
                position: "insideLeft",
                style: { fill: CHART_TEXT_COLOR, fontSize: CHART_FONT_SIZE },
              }}
            />
            {!debtFailed && (
              <YAxis
                yAxisId="right"
                orientation="right"
                axisLine={false}
                tickLine={false}
                tick={{ fill: DEBT_TOTAL_COLOR, fontSize: CHART_FONT_SIZE }}
                tickFormatter={formatAxisNumber}
                width={56}
                label={{
                  value: t("dashboard.outstandingDebt"),
                  angle: 90,
                  position: "insideRight",
                  style: { fill: DEBT_TOTAL_COLOR, fontSize: CHART_FONT_SIZE },
                }}
              />
            )}
            <Tooltip cursor={false} content={chartTooltip} />
            <Legend content={<ChartLegend />} />
            {debtSeries.allTags.map((tag, i) => (
              <Bar
                key={tag}
                yAxisId="left"
                dataKey={tag}
                name={tag}
                stackId="debt"
                fill={DEBT_COLORS[i % DEBT_COLORS.length]}
                radius={tag === lastTag ? BAR_RADIUS : 0}
                isAnimationActive={false}
              />
            ))}
            {!debtFailed && (
              <Line
                yAxisId="right"
                dataKey="debt"
                name={t("dashboard.outstandingDebt")}
                type="monotone"
                stroke={DEBT_TOTAL_COLOR}
                strokeWidth={3}
                dot={false}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      );
      if (!debtFailed) return chart;
      // The payments still stand on their own; only the debt line is missing.
      return (
        <div className="h-full flex flex-col">
          <div className="flex flex-wrap items-center justify-center gap-x-2">
            <span className="text-xs font-bold">{t("dashboard.outstandingDebt")}</span>
            <LoadError onRetry={refetchDebt} size="inline" />
          </div>
          <div className="flex-1 min-h-0">{chart}</div>
        </div>
      );
    }

    if (!netWorthData || netWorthData.length === 0) return null;

    if (netWorthView === "all") {
      const series = [
        { dataKey: "bank_balance", name: t("dashboard.bankBalance"), color: "#f59e0b", width: 2.5 },
        { dataKey: "investment_value", name: t("dashboard.investmentValue"), color: "#6366f1", width: 2.5 },
        { dataKey: "net_worth", name: t("dashboard.netWorth"), color: "#10b981", width: 3 },
      ];
      return (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={netWorthData} margin={{ top: 8, bottom: 4, left: 0, right: 8 }}>
            <XAxis dataKey="month" {...AXIS_DEFAULTS} tickFormatter={formatMonthCompact} />
            <YAxis
              {...AXIS_DEFAULTS}
              tickFormatter={formatAxisNumber}
              width={56}
              label={{
                value: t("dashboard.amountILS"),
                angle: -90,
                position: "insideLeft",
                style: { fill: CHART_TEXT_COLOR, fontSize: CHART_FONT_SIZE },
              }}
            />
            <Tooltip content={chartTooltip} />
            <Legend content={<ChartLegend />} />
            {series.map((s) => (
              <Line
                key={s.dataKey}
                dataKey={s.dataKey}
                name={s.name}
                type="monotone"
                stroke={s.color}
                strokeWidth={s.width}
                dot={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      );
    }

    if (!netWorthDeltas) return null;
    const config = seriesConfig[netWorthView];
    return (
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={netWorthDeltas} margin={{ top: 8, bottom: 4, left: 0, right: 0 }}>
          <XAxis dataKey="month" {...AXIS_DEFAULTS} tickFormatter={formatMonthCompact} />
          <YAxis
            yAxisId="left"
            {...AXIS_DEFAULTS}
            tickFormatter={formatAxisNumber}
            width={56}
            label={{
              value: t("dashboard.monthlyChange"),
              angle: -90,
              position: "insideLeft",
              style: { fill: CHART_TEXT_COLOR, fontSize: CHART_FONT_SIZE },
            }}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            axisLine={false}
            tickLine={false}
            tick={{ fill: config.color, fontSize: CHART_FONT_SIZE }}
            tickFormatter={formatAxisNumber}
            width={56}
            label={{
              value: config.label,
              angle: 90,
              position: "insideRight",
              style: { fill: config.color, fontSize: CHART_FONT_SIZE },
            }}
          />
          <Tooltip cursor={false} content={chartTooltip} />
          <Legend content={<ChartLegend />} />
          <Bar
            yAxisId="left"
            dataKey={config.deltaKey}
            name={t("dashboard.monthlyChange")}
            // Legend swatch colour; per-bar Cells below override the render.
            fill="#10b981"
            radius={BAR_RADIUS}
            isAnimationActive={false}
          >
            {netWorthDeltas.map((d) => (
              <Cell
                key={d.month}
                fill={d[config.deltaKey] >= 0 ? "#10b981" : "#ef4444"}
              />
            ))}
          </Bar>
          <Line
            yAxisId="right"
            dataKey={config.dataKey}
            name={config.label}
            type="monotone"
            stroke={config.color}
            strokeWidth={3}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    );
  };

  return (
    <div className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] overflow-hidden flex flex-col">
      <div className="px-3 md:px-6 pt-4 md:pt-5">
        <h2 className="type-card-title">{t("dashboard.netWorth")}</h2>
      </div>
      <div className="px-3 md:px-6 pb-4 md:pb-6 pt-4 h-[480px] md:h-[600px] overflow-y-auto flex flex-col">
        <div className="flex flex-col flex-1 min-h-0">
          {isNetWorthLoading ? (
            <LoadingSpinner />
          ) : netWorthFailed ? (
            <LoadError onRetry={refetchNetWorth} />
          ) : netWorthData && netWorthData.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center gap-2 md:gap-3 mb-3">
                <div
                  data-testid="net-worth-change-chips"
                  className="flex w-full md:w-auto max-w-full min-w-0 gap-2 md:gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                {(() => {
                  const latest = netWorthData[netWorthData.length - 1];
                  const findMonthsAgo = (n: number) => {
                    const target = monthsAgoKey(n);
                    return [...netWorthData].reverse().find((d) => d.month <= target);
                  };
                  const periods = [
                    { label: t("dashboard.change10Y"), months: 120 },
                    { label: t("dashboard.change5Y"), months: 60 },
                    { label: t("dashboard.change3Y"), months: 36 },
                    { label: t("dashboard.change1Y"), months: 12 },
                    { label: t("dashboard.change9M"), months: 9 },
                    { label: t("dashboard.change6M"), months: 6 },
                    { label: t("dashboard.change1M"), months: 1 },
                  ];
                  return periods.map(({ label, months }) => {
                    const past = findMonthsAgo(months);
                    // The history does not reach that far back: measured from
                    // its first month, "10Y" would be the change of a shorter
                    // time under the wrong name.
                    if (!past) return null;
                    const delta = latest.net_worth - past.net_worth;
                    const pct = past.net_worth !== 0 ? (delta / Math.abs(past.net_worth)) * 100 : null;
                    const isPositive = delta >= 0;
                    return (
                      <div key={label} className="bg-[var(--surface-light)] rounded-lg px-2.5 py-1.5 text-center shrink-0 whitespace-nowrap" title={`${isPositive ? "+" : ""}${formatCurrency(delta)}`}>
                        <p className="text-[var(--text-muted)] text-2xs leading-tight">{label}</p>
                        <p dir="ltr" className={`text-xs font-bold leading-tight ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                          {formatChange(delta)}
                        </p>
                        {pct !== null && (
                          <p dir="ltr" className={`text-2xs leading-tight ${isPositive ? "text-emerald-400" : "text-rose-400"}`}>
                            {formatPercentChange(pct)}
                          </p>
                        )}
                      </div>
                    );
                  });
                })()}
                </div>
                <div className="w-full md:w-auto md:ms-auto bg-[var(--surface-light)] rounded-xl overflow-hidden">
                <div className="flex p-1 overflow-x-auto scrollbar-auto-hide">
                  {(
                    [
                      { key: "all", label: t("dashboard.all") },
                      { key: "bank_balance", label: t("dashboard.bankBalance") },
                      { key: "investments", label: t("dashboard.investmentValue") },
                      { key: "net_worth", label: t("dashboard.netWorth") },
                      { key: "debt_payments", label: t("dashboard.debtPayments") },
                    ] as const
                  ).map(({ key, label }) => (
                    <button
                      key={key}
                      onClick={() => setNetWorthView(key)}
                      className={`px-2 md:px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                        netWorthView === key
                          ? "bg-[var(--surface)] text-[var(--primary-text)] shadow-sm"
                          : "text-[var(--text-muted)] hover:text-[var(--text-default)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                </div>
              </div>
              <div className="flex-1 min-h-0" data-testid="net-worth-chart">
                {renderChart()}
              </div>
            </>
          ) : (
            <p className="text-[var(--text-muted)] text-sm">📭 {t("dashboard.noNetWorthData")}</p>
          )}
        </div>
      </div>
    </div>
  );
}

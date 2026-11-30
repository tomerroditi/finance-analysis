import React from "react";
import { useTranslation } from "react-i18next";
import {
  Bar,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { BudgetTrendPoint } from "../../../hooks/useBudgetTrend";
import { AXIS_DEFAULTS, BAR_RADIUS, formatAxisNumber } from "../../../utils/chartStyle";
import { formatMonthShort, formatMonthYear } from "../../../utils/dateFormatting";
import { formatCurrency } from "../../../utils/numberFormatting";

const GREEN = "#10b981";
const AMBER = "#f59e0b";
const ROSE = "#f43f5e";
const NEUTRAL = "#64748b";
const REFERENCE = "#94a3b8";

/** Same share-of-limit thresholds every other budget surface uses. */
function colorFor(spent: number, budget: number): string {
  if (budget <= 0) return NEUTRAL;
  if (spent > budget) return ROSE;
  if (spent > budget * 0.9) return AMBER;
  return GREEN;
}

interface TrendTooltipProps {
  active?: boolean;
  payload?: { payload: BudgetTrendPoint }[];
}

function TrendTooltip({ active, payload }: TrendTooltipProps) {
  const { t } = useTranslation();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const diff = point.budget - point.actual;
  return (
    <div
      data-testid="budget-trend-tooltip"
      className="rounded-lg border border-[rgba(148,163,184,0.2)] bg-[#1e293b] text-[#e2e8f0] shadow-lg px-3 py-2 text-xs flex flex-col gap-0.5"
    >
      <p className="font-bold mb-0.5">
        {formatMonthYear(new Date(point.year, point.month - 1))}
      </p>
      <p>{t("budget.overview.trendSpent", { amount: formatCurrency(point.actual) })}</p>
      {point.budget > 0 ? (
        <>
          <p>{t("budget.overview.trendBudget", { amount: formatCurrency(point.budget) })}</p>
          <p className={diff < 0 ? "text-rose-400" : "text-emerald-400"}>
            {diff < 0
              ? t("budget.overview.overBudget", { amount: formatCurrency(Math.abs(diff)) })
              : t("budget.overview.underBudget", { amount: formatCurrency(diff) })}
          </p>
        </>
      ) : (
        <p className="text-[#94a3b8]">{t("budget.overview.noBudgetForMonth")}</p>
      )}
    </div>
  );
}

interface BudgetTrendChartProps {
  /** Oldest first; the last point is the month being viewed. */
  data: BudgetTrendPoint[];
  /** Jump the page to the month whose bar was clicked. */
  onSelectMonth: (year: number, month: number) => void;
}

/**
 * Twelve months of monthly-budget spend against the budget each month carried.
 *
 * A real chart rather than the ledger rows' sparkline: on the Overview it has
 * a whole card, so it can afford month labels, an amount axis and a tooltip —
 * without them the bars had no scale and the dashed line no name. The budget
 * is a stepped line because a month's budget is editable, so each month is
 * measured (and coloured) against its own. A month that had no budget draws
 * grey and breaks the line, and the tooltip says so. The viewed month is the
 * only bar at full strength; clicking any other bar goes to that month.
 */
export const BudgetTrendChart: React.FC<BudgetTrendChartProps> = ({ data, onSelectMonth }) => {
  const { t } = useTranslation();
  const rows = data.map((point) => ({
    ...point,
    budgetLine: point.budget > 0 ? point.budget : null,
  }));
  const last = rows.length - 1;

  return (
    <div data-testid="budget-trend-chart" className="flex flex-col gap-2">
      <div className="h-44 md:h-52" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, bottom: 0, left: 0, right: 8 }}>
            <XAxis
              dataKey="key"
              {...AXIS_DEFAULTS}
              tickFormatter={(key: string) => formatMonthShort(key)}
            />
            <YAxis {...AXIS_DEFAULTS} width={44} tickFormatter={formatAxisNumber} />
            <Tooltip
              content={<TrendTooltip />}
              cursor={{ fill: "rgba(148,163,184,0.08)" }}
            />
            <Bar
              dataKey="actual"
              radius={BAR_RADIUS}
              maxBarSize={44}
              isAnimationActive={false}
              cursor="pointer"
              onClick={(entry: { payload?: BudgetTrendPoint }) => {
                if (entry.payload) onSelectMonth(entry.payload.year, entry.payload.month);
              }}
            >
              {rows.map((row, index) => (
                <Cell
                  key={row.key}
                  fill={colorFor(row.actual, row.budget)}
                  fillOpacity={index === last ? 1 : 0.5}
                />
              ))}
            </Bar>
            <Line
              dataKey="budgetLine"
              type="step"
              stroke={REFERENCE}
              strokeWidth={1.5}
              strokeDasharray="4 4"
              dot={false}
              activeDot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex items-center gap-4 text-[11px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="w-2.5 h-2.5 rounded-[3px]" style={{ background: GREEN }} />
          {t("budget.overview.spent")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="w-4 border-t-2 border-dashed" style={{ borderColor: REFERENCE }} />
          {t("budget.trend.budget")}
        </span>
        <span className="ms-auto hidden sm:inline">{t("budget.overview.trendHint")}</span>
      </div>
    </div>
  );
};

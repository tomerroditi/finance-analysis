import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Bar,
  BarChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Liability } from "../../services/api";
import { AXIS_DEFAULTS, CHART_COLORS, formatAxisNumber } from "../../utils/chartStyle";
import { formatMonthCompact, formatMonthYear } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { ChartLegend } from "../charts/ChartLegend";
import { ChartTooltip } from "../charts/ChartTooltip";
import { roundedStackShape, stackEnds } from "../charts/stackedBarShape";
import { paymentsChart, type DebtPaymentMonth } from "./debtSummary";

interface Props {
  months: DebtPaymentMonth[];
  loans: Liability[];
}

/** What went to loans each month, paid-off and untracked ones included. */
export function DebtPaymentsCard({ months, loans }: Props) {
  const { t } = useTranslation();
  const { series, rows, total } = useMemo(() => paymentsChart(months, loans), [months, loans]);
  const ends = useMemo(
    () => stackEnds(rows, series.map((s) => s.key), "month"),
    [rows, series],
  );
  if (rows.length === 0) return null;

  return (
    <section
      data-testid="debt-payments"
      className="rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-6"
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-bold uppercase tracking-widest text-[var(--text-muted)]">
          {t("liabilities.paymentsByMonth")}
        </h2>
        <p className="text-sm text-[var(--text-muted)]">
          {t("liabilities.paidOverMonths", {
            amount: formatCurrency(total),
            count: rows.length,
          })}
        </p>
      </div>
      <div className="h-52 md:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, bottom: 4, left: 0, right: 8 }} maxBarSize={48}>
            <XAxis dataKey="month" {...AXIS_DEFAULTS} tickFormatter={formatMonthCompact} />
            <YAxis {...AXIS_DEFAULTS} tickFormatter={formatAxisNumber} width={56} />
            <Tooltip
              cursor={false}
              content={
                <ChartTooltip
                  labelFormatter={(month) => formatMonthYear(`${month}-01`)}
                  filter={(entry) => entry.value !== 0}
                />
              }
            />
            <Legend content={<ChartLegend />} />
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="payments"
                fill={CHART_COLORS[i % CHART_COLORS.length]}
                shape={roundedStackShape(ends, s.key, "month")}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

import { useTranslation } from "react-i18next";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip } from "../charts/ChartTooltip";
import { AXIS_DEFAULTS, BAR_RADIUS, formatAxisNumber } from "../../utils/chartStyle";
import { formatMonthCompact, formatMonthYear } from "../../utils/dateFormatting";
import { depositsByMonth, type PensionDeposit } from "../../utils/pensionKpis";

/** What went into the funds each month, all funds together. */
export function DepositsChart({ deposits }: { deposits: PensionDeposit[] }) {
  const { t } = useTranslation();
  return (
    <div dir="ltr" className="h-52" data-testid="pension-deposits-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={depositsByMonth(deposits)} margin={{ top: 8, bottom: 4, left: 0, right: 0 }}>
          <XAxis dataKey="month" {...AXIS_DEFAULTS} tickFormatter={formatMonthCompact} />
          <YAxis {...AXIS_DEFAULTS} tickFormatter={formatAxisNumber} width={48} />
          <Tooltip
            cursor={false}
            content={<ChartTooltip labelFormatter={(m) => formatMonthYear(`${m}-01`)} />}
          />
          <Bar
            dataKey="amount"
            name={t("insurance.deposits")}
            fill="#10b981"
            radius={BAR_RADIUS}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

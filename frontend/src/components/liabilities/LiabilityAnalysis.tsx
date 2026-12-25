import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Liability } from "../../services/api";
import { CHART_FONT_SIZE, AXIS_DEFAULTS, CHART_COLORS, formatAxisNumber } from "../../utils/chartStyle";
import { formatDate, formatMonthYearShort } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { ChartTooltip } from "../charts/ChartTooltip";
import { AmortizationTable } from "./AmortizationTable";
import { PaymentHistory, type PaymentActions } from "./PaymentHistory";
import { RateHistory } from "./RateHistory";
import { paymentRows, rateHistory, type AnalysisData } from "./analysisView";
import { isPrimeBased } from "./loanTypes";
import { plannedEnd } from "./debtSummary";

type AnalysisTab = "payments" | "schedule" | "rates";

const TAB_LABELS: Record<AnalysisTab, string> = {
  payments: "liabilities.payments",
  schedule: "liabilities.amortizationSchedule",
  rates: "liabilities.rateHistory",
};

interface Props {
  liability: Liability;
  data: AnalysisData;
  paymentActions: PaymentActions;
}

/**
 * One loan in depth: what is left and until when, where the money goes, the
 * planned balance, and then the detail — what was paid, or the full plan.
 */
export function LiabilityAnalysis({ liability, data, paymentActions }: Props) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<AnalysisTab>("payments");
  const { schedule, summary } = data;
  const isPaidOff = !!liability.is_paid_off;

  const tabs: AnalysisTab[] = isPrimeBased(liability.loan_type)
    ? ["payments", "schedule", "rates"]
    : ["payments", "schedule"];

  const remaining = isPaidOff ? 0 : summary.remaining_balance;
  const percentPaid = isPaidOff ? 100 : Math.min(summary.percent_paid, 100);
  const parts = [
    {
      key: "principalPaid",
      value: liability.principal_amount - remaining,
      color: "bg-emerald-500",
    },
    { key: "interestPaid", value: summary.interest_paid, color: "bg-amber-500" },
    { key: "principalLeft", value: remaining, color: "bg-emerald-500/30" },
    {
      key: "interestRemaining",
      value: isPaidOff ? 0 : summary.interest_remaining,
      color: "bg-amber-500/30",
    },
  ];
  const whole = parts.reduce((sum, part) => sum + part.value, 0);

  const balanceRows = [
    { date: liability.start_date, balance: liability.principal_amount },
    ...schedule.map((entry) => ({ date: entry.date, balance: entry.remaining_balance })),
  ];
  const position = summary.schedule_position ?? summary.payments_made;
  const paidUpTo = balanceRows[Math.min(position, schedule.length)];

  return (
    <div className="space-y-5">
      {/* Headline */}
      <section data-testid="loan-headline">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div>
            <p className="text-sm text-[var(--text-muted)]">{t("liabilities.remainingBalance")}</p>
            <p className="type-hero tabular-nums">
              {formatCurrency(remaining)}
            </p>
          </div>
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <div>
              <dt className="text-xs text-[var(--text-muted)]">
                {t("liabilities.totalPaymentsMade")}
              </dt>
              <dd className="font-bold tabular-nums">{formatCurrency(summary.total_payments)}</dd>
            </div>
            {!isPaidOff && (
              <div>
                <dt className="text-xs text-[var(--text-muted)]">
                  {t("liabilities.monthlyPayment")}
                </dt>
                <dd className="font-bold tabular-nums">
                  {formatCurrency(summary.monthly_payment)}
                </dd>
              </div>
            )}
          </dl>
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-light)]">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percentPaid}%` }} />
        </div>
        <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-xs text-[var(--text-muted)]">
          <span>
            {t("liabilities.paymentsProgress", {
              made: summary.payments_made,
              total: liability.term_months,
            })}
          </span>
          <span>
            {isPaidOff && liability.paid_off_date
              ? t("liabilities.paidOffOn", { date: formatDate(liability.paid_off_date) })
              : t("liabilities.plannedEnd", {
                  date: formatMonthYearShort(plannedEnd(liability)),
                })}
          </span>
        </div>
      </section>

      {/* Principal and interest, paid and still to pay */}
      <section>
        <h3 className="type-card-title mb-2">{t("liabilities.whereMoneyGoes")}</h3>
        <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          {parts
            .filter((part) => part.value > 0 && whole > 0)
            .map((part) => (
              <div
                key={part.key}
                className={part.color}
                style={{ width: `${(part.value / whole) * 100}%` }}
              />
            ))}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          {parts.map((part) => (
            <div key={part.key}>
              <dt className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <span className={`h-2 w-2 shrink-0 rounded-full ${part.color}`} />
                {t(`liabilities.${part.key}`)}
              </dt>
              <dd className="mt-0.5 font-bold tabular-nums">{formatCurrency(part.value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Planned balance */}
      {schedule.length > 0 && (
        <section>
          <h3 className="type-card-title mb-2">{t("liabilities.plannedBalance")}</h3>
          <div className="h-44 md:h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={balanceRows} margin={{ top: 20, bottom: 4, left: 0, right: 8 }}>
                <XAxis
                  dataKey="date"
                  {...AXIS_DEFAULTS}
                  tickFormatter={(date) => formatMonthYearShort(String(date))}
                />
                <YAxis {...AXIS_DEFAULTS} tickFormatter={formatAxisNumber} width={56} />
                <Tooltip
                  content={<ChartTooltip labelFormatter={(date) => formatDate(String(date))} />}
                />
                <Area
                  dataKey="balance"
                  name={t("liabilities.remainingBalance")}
                  type="monotone"
                  stroke={CHART_COLORS[0]}
                  strokeWidth={2}
                  fill={CHART_COLORS[0]}
                  fillOpacity={0.15}
                  isAnimationActive={false}
                />
                {!isPaidOff && position > 0 && (
                  <ReferenceLine
                    x={paidUpTo.date}
                    stroke="var(--text-muted)"
                    strokeDasharray="4 4"
                    label={{
                      value: t("liabilities.paidUpToHere"),
                      position: "top",
                      fill: "var(--text-muted)",
                      fontSize: CHART_FONT_SIZE,
                    }}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Detail */}
      <section>
        <div
          role="tablist"
          className="mb-3 flex gap-1 rounded-xl bg-[var(--surface-base)] p-1"
        >
          {tabs.map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${
                tab === key
                  ? "bg-[var(--primary-solid)] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {t(TAB_LABELS[key])}
            </button>
          ))}
        </div>
        {tab === "payments" ? (
          <PaymentHistory
            rows={paymentRows(
              data.actual_vs_expected,
              isPaidOff ? liability.paid_off_date : null,
            )}
            missing={data.missing_payments ?? []}
            recorded={data.recorded_payments ?? []}
            actions={paymentActions}
          />
        ) : tab === "schedule" ? (
          <AmortizationTable schedule={schedule} paymentsMade={summary.payments_made} />
        ) : (
          <RateHistory periods={rateHistory(schedule)} />
        )}
      </section>
    </div>
  );
}

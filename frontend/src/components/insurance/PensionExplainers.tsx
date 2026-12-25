import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpRight,
  ChevronDown,
  PieChart,
  Receipt,
  ShieldCheck,
  Sunrise,
  type LucideIcon,
} from "lucide-react";
import type { ClearingHouseReport } from "../../services/api";
import { useEntryState } from "../../hooks/useEntryState";
import { formatDate } from "../../utils/dateFormatting";
import {
  formatChange,
  formatCompactCurrency,
  formatCurrency,
} from "../../utils/numberFormatting";
import type { PensionDeposit, PensionKpis } from "../../utils/pensionKpis";
import type { TrackShare } from "../../utils/insurancePolicy";
import { DepositsChart } from "./DepositsChart";
import { FactRow } from "./FactRow";

type FoldId = "forecast" | "cover" | "costs" | "deposits" | "invested";

function fmtPct(value: number): string {
  return `${value.toFixed(2)}%`;
}

function Fold({
  id,
  icon: Icon,
  iconClass,
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  id: FoldId;
  icon: LucideIcon;
  iconClass: string;
  title: string;
  summary: ReactNode;
  open: boolean;
  onToggle: (id: FoldId) => void;
  children: ReactNode;
}) {
  return (
    <div data-testid={`pension-fold-${id}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`pension-fold-${id}-body`}
        onClick={() => onToggle(id)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-start transition-colors hover:bg-[var(--surface-light)]/30 md:px-5"
      >
        <Icon size={18} className={`shrink-0 ${iconClass}`} />
        <span className="min-w-0 flex-1">
          <span className="type-item-title block text-[var(--text)]">{title}</span>
          <span className="block text-xs text-[var(--text-muted)]">{summary}</span>
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div id={`pension-fold-${id}-body`} className="px-4 pb-4 md:px-5">
          {children}
        </div>
      )}
    </div>
  );
}

function ForecastDetails({
  latest,
  previous,
}: {
  latest: ClearingHouseReport;
  previous: ClearingHouseReport | undefined;
}) {
  const { t } = useTranslation();
  const change =
    previous?.forecast_monthly_pension != null && latest.forecast_monthly_pension != null
      ? latest.forecast_monthly_pension - previous.forecast_monthly_pension
      : 0;
  const date = latest.calc_date ? formatDate(new Date(latest.calc_date)) : "—";
  return (
    <>
      <div className="divide-y divide-[var(--surface-light)]/50">
        {latest.forecast_total_balance != null && (
          <FactRow
            label={t("insurance.clearingHouse.projectedSavings")}
            value={formatCurrency(latest.forecast_total_balance)}
          />
        )}
        {latest.forecast_lump_sum != null && (
          <FactRow
            label={t("insurance.clearingHouse.lumpSum")}
            hint={t("insurance.clearingHouse.lumpSumHint")}
            value={formatCurrency(latest.forecast_lump_sum)}
          />
        )}
        {change !== 0 && (
          <FactRow
            label={t("insurance.clearingHouse.pensionChange")}
            value={
              <span className={change > 0 ? "text-emerald-400" : "text-rose-400"}>
                {formatChange(change, { compact: false })}
              </span>
            }
          />
        )}
      </div>
      <p className="mt-2 text-xs text-[var(--text-muted)]">
        {t("insurance.clearingHouse.forecastNote")}{" "}
        {t("insurance.clearingHouse.source")} ·{" "}
        {latest.report_number != null && latest.report_count != null
          ? t("insurance.clearingHouse.asOfReport", {
              date,
              number: latest.report_number,
              count: latest.report_count,
            })
          : t("insurance.clearingHouse.asOf", { date })}
      </p>
    </>
  );
}

function CoverDetails({ report }: { report: ClearingHouseReport }) {
  const { t } = useTranslation();
  const amount = (value: number | null, monthly: boolean) =>
    !value ? (
      <span className="font-normal text-[var(--text-muted)]">
        {t(value === 0 ? "insurance.clearingHouse.noCover" : "insurance.clearingHouse.notReported")}
      </span>
    ) : (
      <>
        {formatCurrency(value)}
        {monthly && (
          <span className="ms-1 text-xs font-normal text-[var(--text-muted)]">{t("insurance.perMonth")}</span>
        )}
      </>
    );
  return (
    <div className="divide-y divide-[var(--surface-light)]/50">
      <FactRow
        testId="clearing-house-disability"
        label={t("insurance.cover.disability")}
        hint={t("insurance.cover.disabilityHint")}
        value={amount(report.disability_monthly, true)}
      />
      <FactRow
        label={t("insurance.cover.spouse")}
        hint={t("insurance.cover.spouseHint")}
        value={amount(report.survivor_spouse_monthly, true)}
      />
      <FactRow
        label={t("insurance.cover.children")}
        hint={t("insurance.cover.childrenHint")}
        value={amount(report.survivor_child_monthly, true)}
      />
      <FactRow
        label={t("insurance.cover.life")}
        hint={t("insurance.cover.lifeHint")}
        value={amount(report.death_lump_sum, false)}
      />
    </div>
  );
}

function CostDetails({ kpis }: { kpis: PensionKpis }) {
  const { t } = useTranslation();
  const rates = [
    kpis.feeOnSavingsPct != null &&
      t("insurance.costs.ofSavings", { pct: fmtPct(kpis.feeOnSavingsPct) }),
    kpis.feeOnDepositsPct != null &&
      t("insurance.costs.ofDeposits", { pct: fmtPct(kpis.feeOnDepositsPct) }),
  ].filter(Boolean);
  return (
    <div className="divide-y divide-[var(--surface-light)]/50">
      <FactRow
        testId="pension-kpi-fee"
        label={t("insurance.costs.managementFees")}
        hint={rates.join(" · ")}
        value={formatCurrency(kpis.managementFee)}
      />
      <FactRow
        label={t("insurance.costs.insurance")}
        hint={t("insurance.costs.insuranceHint")}
        value={formatCurrency(kpis.riskCost)}
      />
      {kpis.unclassified > 0 && (
        <FactRow
          label={<span className="text-amber-400">{t("insurance.unclassifiedDeductions")}</span>}
          hint={t("insurance.unclassifiedDeductionsHint")}
          value={formatCurrency(kpis.unclassified)}
        />
      )}
    </div>
  );
}

/** Track names are long and often Hebrew, so each gets a line of its own over its bar. */
function InvestedDetails({ tracks }: { tracks: TrackShare[] }) {
  return (
    <ul className="space-y-3 pt-1">
      {tracks.map(({ name, amount, share }) => (
        <li key={name} data-testid="pension-track-share">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 text-[var(--text)]">
              <bdi>{name}</bdi>
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--text-muted)]">
              {formatCurrency(amount)} · <bdi>{Math.round(share * 100)}%</bdi>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-light)]">
            <div className="h-full rounded-full bg-blue-500" style={{ width: `${share * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The household-level answers behind the headline, each folded to a title and
 * its one-line answer: what retirement looks like, what the insurance pays,
 * what it all costs, what goes in and where it is invested.
 */
export function PensionExplainers({
  kpis,
  reports,
  deposits,
  tracks,
}: {
  kpis: PensionKpis;
  reports: ClearingHouseReport[];
  deposits: PensionDeposit[];
  tracks: TrackShare[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useEntryState<FoldId[]>("pension-folds", []);
  const latest = reports[reports.length - 1];
  const fold = (id: FoldId) => ({
    id,
    open: open.includes(id),
    onToggle: (toggled: FoldId) =>
      setOpen((ids) =>
        ids.includes(toggled) ? ids.filter((other) => other !== toggled) : [...ids, toggled],
      ),
  });

  return (
    <div className="divide-y divide-[var(--surface-light)] overflow-hidden rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)]">
      {latest && (
        <>
          <Fold
            {...fold("forecast")}
            icon={Sunrise}
            iconClass="text-amber-400"
            title={t("insurance.folds.forecast")}
            summary={
              latest.forecast_total_balance != null
                ? t("insurance.folds.forecastSummary", {
                    amount: formatCompactCurrency(latest.forecast_total_balance),
                  })
                : t("insurance.clearingHouse.source")
            }
          >
            <ForecastDetails latest={latest} previous={reports[reports.length - 2]} />
          </Fold>
          <Fold
            {...fold("cover")}
            icon={ShieldCheck}
            iconClass="text-blue-400"
            title={t("insurance.folds.cover")}
            summary={
              latest.disability_monthly
                ? t("insurance.folds.coverSummary", {
                    amount: formatCurrency(latest.disability_monthly),
                  })
                : t(
                    latest.disability_monthly === 0
                      ? "insurance.folds.coverSummaryNone"
                      : "insurance.folds.coverSummaryUnknown",
                  )
            }
          >
            <CoverDetails report={latest} />
          </Fold>
        </>
      )}
      <Fold
        {...fold("costs")}
        icon={Receipt}
        iconClass="text-rose-400"
        title={t("insurance.folds.costs")}
        summary={
          <span data-testid="pension-kpi-costs">
            {t("insurance.folds.costsSummary", { amount: formatCurrency(kpis.costsThisYear) })}
          </span>
        }
      >
        <CostDetails kpis={kpis} />
      </Fold>
      {deposits.length > 0 && (
        <Fold
          {...fold("deposits")}
          icon={ArrowUpRight}
          iconClass="text-emerald-400"
          title={t("insurance.folds.deposits")}
          summary={
            kpis.monthlyDepositAvg != null
              ? t("insurance.folds.depositsSummary", { amount: formatCurrency(kpis.recentDeposits) })
              : t("insurance.folds.depositsSummaryNone")
          }
        >
          <DepositsChart deposits={deposits} />
        </Fold>
      )}
      {tracks.length > 0 && (
        <Fold
          {...fold("invested")}
          icon={PieChart}
          iconClass="text-purple-400"
          title={t("insurance.folds.invested")}
          summary={t("insurance.folds.investedSummary", { count: tracks.length })}
        >
          <InvestedDetails tracks={tracks} />
        </Fold>
      )}
    </div>
  );
}

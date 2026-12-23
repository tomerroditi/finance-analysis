import type { ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Landmark, PiggyBank, Scale, Sunset, TrendingUp, type LucideIcon } from "lucide-react";
import { analyticsApi, insuranceAccountsApi, liabilitiesApi } from "../services/api";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { NetWorthCard } from "../components/dashboard/NetWorthCard";
import { LoadError } from "../components/common/LoadError";
import { Skeleton } from "../components/common/Skeleton";
import { ForwardArrow } from "../components/common/ForwardArrow";
import { formatChange, formatCurrency } from "../utils/numberFormatting";

const TILE =
  "flex min-w-0 flex-col gap-1 rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-3 transition-colors sm:p-4";

interface TileProps {
  testId: string;
  icon: LucideIcon;
  label: string;
  /** `undefined` while the read is out, `null` when it failed. */
  value: number | null | undefined;
  hint?: ReactNode;
  to?: string;
  tone?: "default" | "debt";
}

/** What a tile shows for one read: its figure, or why there is none yet. */
function tileValue(
  read: { isPending: boolean; isLoadingError: boolean },
  value: number,
): TileProps["value"] {
  if (read.isPending) return undefined;
  return read.isLoadingError ? null : value;
}

function Tile({ testId, icon: Icon, label, value, hint, to, tone = "default" }: TileProps) {
  const { t } = useTranslation();
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon size={14} className="shrink-0" />
          <span className="truncate">{label}</span>
        </span>
        {to && <ForwardArrow className="shrink-0 opacity-60 group-hover:opacity-100" />}
      </span>
      {value === undefined ? (
        <Skeleton variant="text" lines={1} className="mt-1 h-7 w-full max-w-32" />
      ) : value === null ? (
        <span className="text-xl font-bold sm:text-2xl text-[var(--text-muted)]">—</span>
      ) : (
        <span
          dir="ltr"
          className={`truncate text-start text-xl font-bold tabular-nums sm:text-2xl ${tone === "debt" && value > 0 ? "text-rose-400" : ""}`}
        >
          {formatCurrency(value)}
        </span>
      )}
      {(hint || value === null) && (
        <span className="text-xs text-[var(--text-muted)] sm:truncate">
          {value === null ? t("common.loadFailed") : hint}
        </span>
      )}
    </>
  );
  return to ? (
    <Link to={to} data-testid={testId} className={`${TILE} group hover:border-[var(--primary)]/50`}>
      {body}
    </Link>
  ) : (
    <div data-testid={testId} className={TILE}>
      {body}
    </div>
  );
}

/**
 * The Wealth section's front page: what the household owns and owes on one
 * screen, each figure a way into the page that explains it, above the
 * net-worth history.
 *
 * The four figures are shown side by side and deliberately not summed. Net
 * worth here is what the dashboard calls net worth — bank, cash and
 * investments. Pension savings overlap it (a study fund is both a pension
 * policy and a tracked investment), and debt is not netted out of it, so a
 * grand total would count some money twice and present a number no other
 * page shows.
 */
export function Wealth() {
  const { t } = useTranslation();
  const qk = useQueryKeys();

  const netWorthRead = useQuery({
    queryKey: qk.analytics.netWorthOverTime(),
    queryFn: () => analyticsApi.getNetWorthOverTime().then((res) => res.data),
  });
  const policiesRead = useQuery({
    queryKey: qk.insurance.accounts(),
    queryFn: () => insuranceAccountsApi.getAll().then((res) => res.data),
  });
  const liabilitiesRead = useQuery({
    queryKey: qk.liabilities.list(true),
    queryFn: () => liabilitiesApi.getAll(true).then((res) => res.data),
  });

  const { data: netWorth } = netWorthRead;
  const { data: policies } = policiesRead;
  const { data: liabilities } = liabilitiesRead;
  const failedReads = [netWorthRead, policiesRead, liabilitiesRead].filter(
    (read) => read.isLoadingError,
  );

  const latest = netWorth?.length ? netWorth[netWorth.length - 1] : undefined;
  const previous = netWorth && netWorth.length > 1 ? netWorth[netWorth.length - 2] : undefined;
  const pension = (policies ?? []).reduce((sum, policy) => sum + (policy.balance ?? 0), 0);
  const openLoans = (liabilities ?? []).filter((liability) => !liability.is_paid_off);
  const debt = openLoans.reduce((sum, liability) => sum + liability.remaining_balance, 0);

  return (
    <div className="space-y-1.5 animate-in fade-in duration-300">
      <div data-testid="wealth-summary" className="grid grid-cols-2 gap-1.5 xl:grid-cols-4">
        <Tile
          testId="wealth-net-worth"
          icon={Scale}
          label={t("wealth.netWorth")}
          value={tileValue(netWorthRead, latest?.net_worth ?? 0)}
          hint={
            latest && previous ? (
              <>
                <span
                  dir="ltr"
                  className={latest.net_worth >= previous.net_worth ? "text-emerald-400" : "text-rose-400"}
                >
                  {formatChange(latest.net_worth - previous.net_worth)}
                </span>{" "}
                {t("wealth.sinceLastMonth")}
              </>
            ) : (
              t("wealth.netWorthHint")
            )
          }
        />
        <Tile
          testId="wealth-investments"
          icon={TrendingUp}
          label={t("sidebar.investments")}
          value={tileValue(netWorthRead, latest?.investment_value ?? 0)}
          hint={t("wealth.investmentsHint")}
          to="/investments"
        />
        <Tile
          testId="wealth-pension"
          icon={PiggyBank}
          label={t("sidebar.insurance")}
          value={tileValue(policiesRead, pension)}
          hint={policies && t("wealth.pensionHint", { count: policies.length })}
          to="/insurances"
        />
        <Tile
          testId="wealth-debt"
          icon={Landmark}
          label={t("wealth.debt")}
          value={tileValue(liabilitiesRead, debt)}
          hint={liabilities && t("wealth.debtHint", { count: openLoans.length })}
          to="/liabilities"
          tone="debt"
        />
      </div>

      {/* One retry for the tiles: they are links, which cannot hold a button. */}
      {failedReads.length > 0 && (
        <LoadError
          onRetry={() => failedReads.forEach((read) => read.refetch())}
          size="inline"
          className="rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] px-4"
        />
      )}

      <NetWorthCard />

      <Link
        to="/early-retirement"
        data-testid="wealth-retirement"
        className="group flex w-full items-center gap-3 rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--primary)]/50"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400">
          <Sunset size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t("sidebar.earlyRetirement")}</span>
          <span className="block truncate text-xs text-[var(--text-muted)]">{t("wealth.retirementHint")}</span>
        </span>
        <ForwardArrow className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--primary)]" />
      </Link>
    </div>
  );
}

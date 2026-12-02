import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useScrollLock } from "../../hooks/useScrollLock";
import { useBackToClose } from "../../hooks/useBackToClose";
import {
  X,
  Wallet,
  DollarSign,
  Percent,
  TrendingUp,
  Trash2,
  Pencil,
  Check,
  BarChart2,
  Lock,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { investmentsApi } from "../../services/api";
import { AXIS_DEFAULTS, formatAxisNumber } from "../../utils/chartStyle";
import { ChartTooltip } from "../charts/ChartTooltip";
import { AreaGradientDef } from "../charts/AreaGradientDef";
import { formatDate, formatShortDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { InfoTooltip } from "../common/InfoTooltip";
import { Skeleton } from "../common/Skeleton";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { investmentPlan } from "./investmentPlans";
import { PendingButton } from "../common/PendingButton";

interface Investment {
  id: number;
  name: string;
  interest_rate?: number;
  interest_rate_type?: string;
  rate_spread?: number | null;
}

interface BalancePoint {
  date: string;
  balance: number;
}

interface Snapshot {
  /** ``null`` for a closed investment's closing zero, which is derived, not stored. */
  id: number | null;
  date: string;
  balance: number;
  source: string;
}

interface Flow {
  date: string;
  deposits: number;
  withdrawals: number;
}

interface MonthRow {
  key: string;
  month: string;
  date: string | null;
  snapshot: Snapshot | null;
  deposits: number;
  withdrawals: number;
  profit: number | null;
  profitPct: number | null;
}

function StatCard({
  title,
  value,
  icon: Icon,
  color,
  tooltip,
}: {
  title: string;
  value: string | number;
  icon: React.ComponentType<{ size: number }>;
  color: string;
  tooltip?: string;
}) {
  return (
    <div
      data-testid="analysis-kpi"
      className="bg-[var(--surface)] rounded-xl p-4 border border-[var(--surface-light)] flex items-center justify-between gap-3 lg:gap-2 shadow-sm"
    >
      <div className="min-w-0 flex-1">
        <p className="text-[var(--text-muted)] text-[10px] uppercase tracking-widest font-bold flex items-center gap-1.5">
          <span className="min-w-0">{title}</span>
          {tooltip && (
            <InfoTooltip
              text={tooltip}
              iconSize={12}
              width={220}
              className="shrink-0"
            />
          )}
        </p>
        {/* The modal caps at `max-w-4xl`, so the four-up tier gets ~196px per
            card however wide the screen is — the amount steps down a size
            there to stay on one line beside the icon. `break-words` over
            `truncate` is the backstop: a card too narrow for the amount wraps
            it, never hides digits or spills it under the icon. */}
        <p
          data-testid="analysis-kpi-value"
          className="text-xl lg:text-lg font-black mt-1 text-white break-words"
          dir="ltr"
        >
          {value}
        </p>
      </div>
      <div data-testid="analysis-kpi-icon" className={`p-2.5 rounded-xl shrink-0 ${color}`}>
        <Icon size={20} />
      </div>
    </div>
  );
}

const formatPercent = (val: number) =>
  `${val >= 0 ? "+" : "-"}${Math.abs(val).toFixed(2)}%`;


interface InvestmentAnalysisModalProps {
  investmentId: number;
  investment: Investment | undefined;
  onClose: () => void;
}

export function InvestmentAnalysisModal({
  investmentId,
  investment,
  onClose,
}: InvestmentAnalysisModalProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  useScrollLock(true);
  useBackToClose(true, onClose);

  const [editingSnapshotId, setEditingSnapshotId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<{ date: string; balance: string }>({
    date: "",
    balance: "",
  });

  const { data: selectedAnalysis, isLoading: isLoadingAnalysis } = useQuery({
    queryKey: qk.investments.analysis(investmentId),
    queryFn: () =>
      investmentsApi
        .getInvestmentAnalysis(investmentId)
        .then((res) => res.data),
  });

  const { data: selectedSnapshots } = useQuery({
    queryKey: qk.investments.snapshots(investmentId),
    queryFn: () =>
      investmentsApi
        .getBalanceSnapshots(investmentId)
        .then((res) => res.data),
  });

  // Every snapshot write refreshes along the investments plan: this
  // investment's snapshots and analysis first, then the portfolio, net worth
  // and the retirement plan — nothing a snapshot cannot reach.
  const snapshotsKey = qk.investments.snapshots(investmentId);
  const plan = () =>
    investmentPlan([
      ["investments", "snapshots", investmentId],
      ["investments", "analysis", investmentId],
    ]);

  /** Patch the cached snapshot list now; hand back how to undo it. */
  const patchSnapshots = async (change: (list: Snapshot[]) => Snapshot[]) => {
    await queryClient.cancelQueries({ queryKey: snapshotsKey });
    const before = queryClient.getQueryData<Snapshot[]>(snapshotsKey);
    if (before) queryClient.setQueryData<Snapshot[]>(snapshotsKey, change(before));
    return () => queryClient.setQueryData(snapshotsKey, before);
  };

  const deleteSnapshotMutation = useMutation({
    mutationFn: ({ snapshotId }: { snapshotId: number }) =>
      investmentsApi.deleteBalanceSnapshot(investmentId, snapshotId),
    onMutate: async ({ snapshotId }) => ({
      ...plan(),
      restore: await patchSnapshots((list) => list.filter((s) => s.id !== snapshotId)),
    }),
    onError: (_error, _variables, context) => context?.restore(),
  });

  const updateSnapshotMutation = useMutation({
    mutationFn: ({ snapshotId, date, balance }: { snapshotId: number; date: string; balance: number }) =>
      investmentsApi.updateBalanceSnapshot(investmentId, snapshotId, { date, balance }),
    onMutate: async ({ snapshotId, date, balance }) => ({
      ...plan(),
      restore: await patchSnapshots((list) =>
        list.map((s) => (s.id === snapshotId ? { ...s, date, balance } : s)),
      ),
    }),
    onSuccess: () => setEditingSnapshotId(null),
    onError: (_error, _variables, context) => context?.restore(),
  });

  const calculateMutation = useMutation({
    mutationFn: () =>
      investmentsApi.calculateFixedRateSnapshots(investmentId),
    onMutate: plan,
  });

  const startEdit = (snap: Snapshot) => {
    setEditingSnapshotId(snap.id);
    setEditForm({ date: snap.date, balance: String(snap.balance) });
  };
  const cancelEdit = () => setEditingSnapshotId(null);
  const saveEdit = (snapshotId: number) => {
    const balance = parseFloat(editForm.balance);
    if (!editForm.date || Number.isNaN(balance)) return;
    updateSnapshotMutation.mutate({ snapshotId, date: editForm.date, balance });
  };

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-[var(--surface)] border border-[var(--surface-light)] rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl animate-in zoom-in-95 duration-200">
        {/* The panel clips; the body scrolls. A scroll container paints its
            scrollbar outside its own border radius. */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className="sticky top-0 z-10 bg-[var(--surface)]/95 backdrop-blur border-b border-[var(--surface-light)] p-6 flex justify-between items-center">
          <h2 className="text-2xl font-bold flex items-center gap-3">
            <BarChart2 className="text-[var(--primary)]" /> {t("investments.investmentAnalysis")}
          </h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-[var(--surface-light)] rounded-full transition-colors"
          >
            <X size={24} />
          </button>
        </div>

        <div className="p-4 md:p-8 space-y-6 md:space-y-8">
          {isLoadingAnalysis || !selectedAnalysis ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Skeleton variant="card" className="h-24" />
                <Skeleton variant="card" className="h-24" />
                <Skeleton variant="card" className="h-24" />
                <Skeleton variant="card" className="h-24" />
              </div>
              <Skeleton variant="card" className="h-[400px]" />
            </div>
          ) : selectedAnalysis.metrics.total_deposits === 0 &&
            selectedAnalysis.metrics.total_withdrawals === 0 &&
            !selectedAnalysis.metrics.opening_balance ? (
            <div className="text-center py-16 space-y-3">
              <div className="p-4 bg-[var(--surface-light)] rounded-2xl w-fit mx-auto text-[var(--text-muted)]">
                <BarChart2 size={32} />
              </div>
              <h3 className="text-lg font-bold">{t("investments.noTransactionsYet")}</h3>
              <p className="text-sm text-[var(--text-muted)] max-w-sm mx-auto">
                {t("investments.noTransactionsYetDesc")}
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  title={t("investments.currentBalance")}
                  value={formatCurrency(
                    selectedAnalysis.metrics.current_balance,
                  )}
                  icon={Wallet}
                  color="bg-blue-500/10 text-blue-400"
                  tooltip={t("investments.tooltips.currentBalance")}
                />
                <StatCard
                  title={t("investments.profitLoss")}
                  value={formatCurrency(
                    selectedAnalysis.metrics.absolute_profit_loss,
                  )}
                  icon={DollarSign}
                  color={
                    selectedAnalysis.metrics.absolute_profit_loss >= 0
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-red-500/10 text-red-400"
                  }
                  tooltip={t("investments.tooltips.profitLoss")}
                />
                <StatCard
                  title={t("investments.roi")}
                  value={formatPercent(
                    selectedAnalysis.metrics.roi_percentage,
                  )}
                  icon={Percent}
                  color={
                    selectedAnalysis.metrics.roi_percentage >= 0
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-red-500/10 text-red-400"
                  }
                  tooltip={t("investments.tooltips.roi")}
                />
                <StatCard
                  title={t("investments.cagr")}
                  value={formatPercent(
                    selectedAnalysis.metrics.cagr_percentage,
                  )}
                  icon={TrendingUp}
                  color="bg-purple-500/10 text-purple-400"
                  tooltip={t("investments.tooltips.cagr")}
                />
              </div>

              <div className="bg-[var(--surface-base)] rounded-2xl p-6 border border-[var(--surface-light)]">
                <h3 className="text-lg font-bold mb-6">{t("investments.balanceHistory")}</h3>
                <div className="h-[400px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={selectedAnalysis.history as BalancePoint[]}
                      margin={{ top: 8, bottom: 4, left: 0, right: 8 }}
                    >
                      <AreaGradientDef id="investment-balance" color="#3b82f6" />
                      <XAxis
                        dataKey="date"
                        {...AXIS_DEFAULTS}
                        tickFormatter={(d) => formatShortDate(String(d))}
                      />
                      <YAxis {...AXIS_DEFAULTS} tickFormatter={formatAxisNumber} width={56} />
                      <Tooltip
                        content={<ChartTooltip labelFormatter={(d) => formatDate(String(d))} />}
                      />
                      <Area
                        dataKey="balance"
                        name={t("investments.balance")}
                        type="monotone"
                        stroke="#3b82f6"
                        strokeWidth={3}
                        fill="url(#investment-balance)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div
                className={`grid grid-cols-1 ${
                  selectedAnalysis.metrics.opening_balance > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"
                } gap-6 text-sm text-[var(--text-muted)] font-medium bg-[var(--surface-base)] p-6 rounded-2xl border border-[var(--surface-light)]`}
              >
                {selectedAnalysis.metrics.opening_balance > 0 && (
                  <div data-testid="investment-opening-balance">
                    <p className="uppercase text-[10px] tracking-widest font-bold mb-1 flex items-center gap-1">
                      {t("investments.openingBalance")}
                      <InfoTooltip text={t("investments.tooltips.openingBalance")} iconSize={12} width={220} />
                    </p>
                    <p className="text-white text-lg font-bold">
                      {formatCurrency(selectedAnalysis.metrics.opening_balance)}
                    </p>
                  </div>
                )}
                <div>
                  <p className="uppercase text-[10px] tracking-widest font-bold mb-1">
                    {t("investments.totalDeposits")}
                  </p>
                  <p className="text-white text-lg font-bold">
                    {formatCurrency(
                      selectedAnalysis.metrics.total_deposits,
                    )}
                  </p>
                </div>
                <div>
                  <p className="uppercase text-[10px] tracking-widest font-bold mb-1">
                    {t("investments.totalWithdrawals")}
                  </p>
                  <p className="text-white text-lg font-bold">
                    {formatCurrency(
                      selectedAnalysis.metrics.total_withdrawals,
                    )}
                  </p>
                </div>
                <div>
                  <p className="uppercase text-[10px] tracking-widest font-bold mb-1">
                    {t("investments.holdingPeriod")}
                  </p>
                  <p className="text-white text-lg font-bold">
                    {selectedAnalysis.metrics.total_years.toFixed(1)} {t("investments.years")}
                  </p>
                </div>
              </div>

              {/* Rate-based balance calculation (fixed or prime-linked) */}
              {((investment?.interest_rate_type === "fixed" &&
                !!investment?.interest_rate) ||
                (investment?.interest_rate_type === "prime_linked" &&
                  investment?.rate_spread != null)) && (
                <div className="flex justify-end">
                  <PendingButton
                    pending={calculateMutation.isPending}
                    onClick={() => calculateMutation.mutate()}
                    className="px-4 py-2 bg-purple-500/10 text-purple-400 hover:bg-purple-500/20 rounded-xl text-sm font-bold transition-all disabled:opacity-50"
                  >
                    {calculateMutation.isPending
                      ? t("investments.calculating")
                      : investment?.interest_rate_type === "prime_linked"
                        ? t("investments.calculatePrimeLinked")
                        : t("investments.calculateFixedRate")}
                  </PendingButton>
                </div>
              )}

              {/* Snapshots + Deposits */}
              {(() => {
                const flows: Flow[] = selectedAnalysis.flows ?? [];
                const snapshotRows: MonthRow[] = [...(selectedSnapshots ?? [])]
                  .sort((a: Snapshot, b: Snapshot) => a.date.localeCompare(b.date))
                  .map((snap: Snapshot) => ({
                    key: `s-${snap.id ?? "closed"}`,
                    month: snap.date.slice(0, 7),
                    date: snap.date,
                    snapshot: snap,
                    deposits: 0,
                    withdrawals: 0,
                    profit: null,
                    profitPct: null,
                  }));

                if (snapshotRows.length === 0 && flows.length === 0) return null;

                // A flow belongs to the first snapshot on or after its date (a
                // snapshot already includes that day's flows) when an earlier
                // snapshot brackets it; otherwise it has no snapshot pair to be
                // netted against and is listed on its own month row.
                const monthRows = new Map<string, MonthRow>();
                for (const flow of flows) {
                  const idx = snapshotRows.findIndex((r) => r.date! >= flow.date);
                  let row = idx > 0 ? snapshotRows[idx] : undefined;
                  if (!row) {
                    const month = flow.date.slice(0, 7);
                    row = monthRows.get(month) ?? {
                      key: `m-${month}`,
                      month,
                      date: null,
                      snapshot: null,
                      deposits: 0,
                      withdrawals: 0,
                      profit: null,
                      profitPct: null,
                    };
                    monthRows.set(month, row);
                  }
                  row.deposits += flow.deposits;
                  row.withdrawals += flow.withdrawals;
                }

                for (let i = 1; i < snapshotRows.length; i++) {
                  const prev = snapshotRows[i - 1];
                  const curr = snapshotRows[i];
                  const netInflow = curr.deposits - curr.withdrawals;
                  const profit =
                    curr.snapshot!.balance - prev.snapshot!.balance - netInflow;
                  const base = prev.snapshot!.balance + netInflow;
                  curr.profit = profit;
                  curr.profitPct = base > 0 ? (profit / base) * 100 : null;
                }

                const rows = [...snapshotRows, ...monthRows.values()];
                rows.sort((a, b) => {
                  const ka = a.date ?? `${a.month}-00`;
                  const kb = b.date ?? `${b.month}-00`;
                  return kb.localeCompare(ka);
                });

                return (
                  <div className="bg-[var(--surface-base)] rounded-2xl p-4 md:p-6 border border-[var(--surface-light)]">
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-bold">{t("investments.balanceSnapshots")}</h3>
                      <span className="text-xs text-[var(--text-muted)]">
                        {rows.length} {t("investments.entries")}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-sm">
                        <thead>
                          <tr className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] border-b border-[var(--surface-light)]">
                            <th className="text-start px-3 py-2 font-bold whitespace-nowrap">{t("common.date")}</th>
                            <th className="text-center px-3 py-2 font-bold whitespace-nowrap">{t("investments.balance")}</th>
                            <th className="text-center px-3 py-2 font-bold whitespace-nowrap">{t("investments.deposits")}</th>
                            <th className="text-center px-3 py-2 font-bold whitespace-nowrap">{t("investments.withdrawals")}</th>
                            <th className="text-center px-3 py-2 font-bold whitespace-nowrap">{t("investments.profit")}</th>
                            <th className="text-center px-3 py-2 font-bold w-px"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row) => {
                            const isEditing =
                              row.snapshot?.id != null && editingSnapshotId === row.snapshot.id;
                            return (
                              <tr
                                key={row.key}
                                className="border-b border-[var(--surface-light)]/50 hover:bg-[var(--surface-light)]/30"
                              >
                                <td className="px-3 py-2 text-white font-medium whitespace-nowrap">
                                  {isEditing ? (
                                    <input
                                      type="date"
                                      value={editForm.date}
                                      onChange={(e) =>
                                        setEditForm({ ...editForm, date: e.target.value })
                                      }
                                      className="bg-[var(--surface-base)] border border-[var(--surface-light)] rounded px-2 py-1 text-sm w-36"
                                    />
                                  ) : (
                                    row.date ?? row.month
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center font-bold whitespace-nowrap">
                                  {isEditing ? (
                                    <input
                                      type="number"
                                      step="0.01"
                                      value={editForm.balance}
                                      onChange={(e) =>
                                        setEditForm({ ...editForm, balance: e.target.value })
                                      }
                                      className="bg-[var(--surface-base)] border border-[var(--surface-light)] rounded px-2 py-1 text-sm w-28 text-end"
                                    />
                                  ) : row.snapshot ? (
                                    <span className="text-white" dir="ltr">{formatCurrency(row.snapshot.balance)}</span>
                                  ) : (
                                    <span
                                      data-testid="snapshot-not-available"
                                      className="text-[var(--text-muted)] text-xs font-medium"
                                      title={t("investments.noBalanceReading")}
                                    >
                                      {t("investments.notAvailable")}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center font-bold whitespace-nowrap">
                                  {row.deposits > 0 ? (
                                    <span className="text-emerald-400" dir="ltr">{formatCurrency(row.deposits)}</span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center font-bold whitespace-nowrap">
                                  {row.withdrawals > 0 ? (
                                    <span className="text-amber-400" dir="ltr">{formatCurrency(row.withdrawals)}</span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center font-bold whitespace-nowrap">
                                  {row.profit !== null ? (
                                    <div
                                      className={`inline-flex items-baseline gap-1 ${
                                        row.profit >= 0 ? "text-emerald-400" : "text-rose-400"
                                      }`}
                                      dir="ltr"
                                    >
                                      <span>
                                        {row.profit >= 0 ? "+" : ""}
                                        {formatCurrency(row.profit)}
                                      </span>
                                      {row.profitPct !== null && (
                                        <span className="text-[10px] font-medium opacity-80">
                                          ({row.profitPct >= 0 ? "+" : ""}
                                          {row.profitPct.toFixed(1)}%)
                                        </span>
                                      )}
                                    </div>
                                  ) : !row.snapshot ? (
                                    <span
                                      data-testid="snapshot-not-available"
                                      className="text-[var(--text-muted)] text-xs font-medium"
                                      title={t("investments.noBalanceReading")}
                                    >
                                      {t("investments.notAvailable")}
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center whitespace-nowrap">
                                  {row.snapshot && isEditing ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        onClick={() => saveEdit(row.snapshot!.id!)}
                                        disabled={updateSnapshotMutation.isPending}
                                        className="p-1 rounded hover:bg-emerald-500/20 text-emerald-400 transition-all disabled:opacity-50"
                                        title={t("common.save")}
                                      >
                                        <Check size={14} />
                                      </button>
                                      <button
                                        onClick={cancelEdit}
                                        className="p-1 rounded hover:bg-[var(--surface-light)] text-[var(--text-muted)] transition-all"
                                        title={t("common.cancel")}
                                      >
                                        <X size={14} />
                                      </button>
                                    </div>
                                  ) : row.snapshot?.id === null ? (
                                    <span
                                      data-testid="snapshot-closing-zero"
                                      className="inline-flex p-1 text-[var(--text-muted)]"
                                      title={t("investments.closingBalanceReadOnly")}
                                      aria-label={t("investments.closingBalanceReadOnly")}
                                    >
                                      <Lock size={14} />
                                    </span>
                                  ) : row.snapshot ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        onClick={() => startEdit(row.snapshot!)}
                                        className="p-1 rounded hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-all"
                                        title={t("common.edit")}
                                      >
                                        <Pencil size={14} />
                                      </button>
                                      <button
                                        onClick={() =>
                                          deleteSnapshotMutation.mutate({
                                            snapshotId: row.snapshot!.id!,
                                          })
                                        }
                                        className="p-1 rounded hover:bg-red-500/20 text-[var(--text-muted)] hover:text-red-400 transition-all"
                                        title={t("common.delete")}
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </div>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}

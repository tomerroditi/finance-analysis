import { useState, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
} from "recharts";
import { AXIS_DEFAULTS, CHART_COLORS, formatAxisNumber } from "../utils/chartStyle";
import { ChartTooltip } from "../components/charts/ChartTooltip";
import { ChartLegend } from "../components/charts/ChartLegend";
import { DonutChart } from "../components/charts/DonutChart";
import {
  Plus,
  Landmark,
  Trash2,
  Power,
  PowerOff,
  BarChart2,
  Pencil,
  Info,
} from "lucide-react";
import { liabilitiesApi, ratesApi, type Liability } from "../services/api";
import { Skeleton } from "../components/common/Skeleton";
import { EmptyState } from "../components/common/EmptyState";
import { LoadError } from "../components/common/LoadError";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";
import { formatCurrency } from "../utils/numberFormatting";
import { formatDate, formatShortDate, todayISO } from "../utils/dateFormatting";
import { useCategories } from "../hooks/useCategories";
import { useCategoryTagCreate } from "../hooks/useCategoryTagCreate";
import { useConfirm } from "../context/DialogContext";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { qkPrefix } from "../services/queryKeys";
import { UNCHANGED_BY_RETAG } from "../components/budget/budgetOptimistic";
import {
  LiabilityCreateModal,
  type NewLiabilityForm,
  type TagDetection,
} from "../components/liabilities/LiabilityCreateModal";
import {
  debtChart,
  TOTAL_DEBT_KEY,
  type DebtOverTimeData,
} from "../components/liabilities/debtOverTime";
import { LiabilityEditModal } from "../components/liabilities/LiabilityEditModal";
import { LiabilityPayOffModal } from "../components/liabilities/LiabilityPayOffModal";
import {
  LiabilityAnalysisModal,
  type AnalysisData,
} from "../components/liabilities/LiabilityAnalysisModal";
import { PendingButton } from "../components/common/PendingButton";

const EMPTY_LIABILITY: NewLiabilityForm = {
  name: "",
  lender: "",
  tag: "",
  principal_amount: "",
  interest_rate: "",
  loan_type: "fixed_unlinked",
  amortization_method: "shpitzer",
  rate_spread: "",
  rate_reset_months: "",
  term_months: "",
  start_date: "",
  notes: "",
};

function LiabilityCard({
  liability,
  onAnalysis,
  onEdit,
  onPayOff,
  onReopen,
  onDelete,
  writing = null,
}: {
  liability: Liability;
  onAnalysis: (id: number) => void;
  onEdit: (l: Liability) => void;
  onPayOff: (id: number) => void;
  onReopen: (id: number) => void;
  onDelete: (id: number) => void;
  /** This card's reopen or delete is waiting for the server. */
  writing?: "reopen" | "delete" | null;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const isPaidOff = !!liability.is_paid_off;
  const [showNotes, setShowNotes] = useState(false);

  return (
    <div
      className={`group bg-[var(--surface)] rounded-2xl border ${isPaidOff ? "border-emerald-500/10 opacity-60" : "border-[var(--surface-light)]"} p-4 md:p-6 shadow-sm hover:shadow-xl transition-all flex flex-col`}
    >
      {/* Header */}
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-4">
          <div
            className={`p-3 rounded-xl ${isPaidOff ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400"}`}
          >
            <Landmark size={24} />
          </div>
          <div>
            <h3 className="font-bold text-lg text-white">{liability.name}</h3>
            {liability.lender && (
              <p className="text-xs text-[var(--text-muted)] font-medium mt-0.5">
                {liability.lender}
              </p>
            )}
            {liability.insurance_loan_key && (
              <p
                data-testid="liability-clearing-house-badge"
                className="text-[10px] font-bold text-blue-400 mt-0.5"
              >
                {t("liabilities.fromClearingHouse")}
              </p>
            )}
          </div>
        </div>
        <div
          className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-tighter ${isPaidOff ? "bg-emerald-500/20 text-emerald-400" : "bg-rose-500/20 text-rose-400"}`}
        >
          {isPaidOff ? t("liabilities.paidOff") : t("liabilities.active")}
        </div>
      </div>

      {/* Metadata */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)] font-medium mb-4 px-1">
        <span>{t(`liabilities.loanTypes.${liability.loan_type}`)}</span>
        {liability.amortization_method !== "shpitzer" && (
          <>
            <span>·</span>
            <span>
              {t(`liabilities.amortizationMethods.${liability.amortization_method}`)}
            </span>
          </>
        )}
        <span>·</span>
        <span dir="ltr">
          {liability.current_rate ?? liability.interest_rate}%{" "}
          {t("liabilities.interest")}
        </span>
        {liability.loan_type !== "fixed_unlinked" &&
          liability.rate_spread != null && (
            <>
              <span>·</span>
              <span dir="ltr">
                {t("liabilities.primeLabel")}
                {liability.rate_spread >= 0 ? "+" : ""}
                {liability.rate_spread}%
              </span>
            </>
          )}
        <span>·</span>
        <span>
          {t("liabilities.termMonthsCount", { count: liability.term_months })}
        </span>
        <span>·</span>
        <span>
          {t("liabilities.startDate")} <span dir="ltr">{formatDate(liability.start_date)}</span>
        </span>
      </div>

      {/* Progress bar */}
      <div className="mb-5">
        <div className="flex justify-between text-xs font-bold text-[var(--text-muted)] mb-1.5">
          <span>{t("liabilities.percentPaid")}</span>
          {isPaidOff ? (
            <span className="text-emerald-400">{t("liabilities.closed")}</span>
          ) : (
            <span dir="ltr">{liability.percent_paid.toFixed(1)}%</span>
          )}
        </div>
        <div className="w-full h-2.5 bg-[var(--surface-base)] rounded-full overflow-hidden border border-[var(--surface-light)]">
          <div
            className={`h-full rounded-full transition-all ${isPaidOff ? "bg-emerald-500" : "bg-rose-500"}`}
            style={{ width: `${isPaidOff ? 100 : Math.min(liability.percent_paid, 100)}%` }}
          />
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <div className="text-center p-3 rounded-lg bg-[var(--surface-base)]">
          <p className="text-[9px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
            {t("liabilities.loanAmount")}
          </p>
          <p className="text-base font-bold text-white mt-1" dir="ltr">
            {formatCurrency(liability.principal_amount)}
          </p>
        </div>
        <div className="text-center p-3 rounded-lg bg-[var(--surface-base)]">
          <p className="text-[9px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
            {t("liabilities.remainingBalance")}
          </p>
          <p className="text-base font-bold text-white mt-1" dir="ltr">
            {formatCurrency(isPaidOff ? 0 : liability.remaining_balance)}
          </p>
        </div>
        <div className="text-center p-3 rounded-lg bg-[var(--surface-base)]">
          <p className="text-[9px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
            {t("liabilities.monthlyPayment")}
          </p>
          <p className="text-base font-bold text-white mt-1" dir="ltr">
            {formatCurrency(liability.monthly_payment)}
          </p>
        </div>
        <div className="text-center p-3 rounded-lg bg-[var(--surface-base)]">
          <p className="text-[9px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
            {t("liabilities.totalInterestCost")}
          </p>
          <p className="text-base font-bold text-white mt-1" dir="ltr">
            {formatCurrency(liability.total_interest)}
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="mt-auto flex items-center justify-between pt-4 border-t border-[var(--surface-light)]">
        <div className="flex gap-2">
          {!isPaidOff ? (
            <button
              onClick={() => onPayOff(liability.id)}
              className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-all"
              title={t("liabilities.payOff")}
            >
              <PowerOff size={16} />
            </button>
          ) : (
            <PendingButton
              pending={writing === "reopen"}
              disabled={writing !== null}
              onClick={() => onReopen(liability.id)}
              className="p-2 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition-all disabled:opacity-60"
              title={t("liabilities.reopen")}
              icon={<Power size={16} />}
              spinnerSize={16}
            />
          )}
          <PendingButton
            pending={writing === "delete"}
            disabled={writing !== null}
            onClick={async () => {
              const ok = await confirm({
                title: t("common.deleteTitle"),
                message: t("liabilities.confirmDelete"),
                confirmLabel: t("common.delete"),
                isDestructive: true,
              });
              if (ok) onDelete(liability.id);
            }}
            className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-red-400 transition-all disabled:opacity-60"
            title={t("common.delete")}
            icon={<Trash2 size={16} />}
            spinnerSize={16}
          />
          {liability.notes && (
            <div className="relative">
              <button
                className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] cursor-help hover:text-white transition-colors"
                onClick={() => setShowNotes(!showNotes)}
              >
                <Info size={16} />
              </button>
              {showNotes && (
                <>
                  <div className="fixed inset-0 z-[9]" onClick={() => setShowNotes(false)} />
                  <div className="absolute bottom-full start-0 mb-2 w-48 max-w-[calc(100vw-3rem)] p-2 rounded-lg bg-[var(--surface-light)] text-[10px] text-white z-10 shadow-xl border border-white/5">
                    {liability.notes}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => onEdit(liability)}
            className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-all"
            title={t("common.edit")}
          >
            <Pencil size={16} />
          </button>
          <button
            onClick={() => onAnalysis(liability.id)}
            className="p-2 rounded-lg bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-all"
            title={t("liabilities.analysis")}
          >
            <BarChart2 size={16} />
          </button>
        </div>
      </div>

    </div>
  );
}

export function Liabilities() {
  const { t } = useTranslation();
  const qk = useQueryKeys();

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const [analysisModalId, setAnalysisModalId] = useState<number | null>(null);
  const [payOffForm, setPayOffForm] = useState<{
    id: number | null;
    date: string;
  }>({ id: null, date: todayISO() });

  // Create form
  const [newLiability, setNewLiability] = useState(EMPTY_LIABILITY);

  // Detection result for tag transactions
  const [tagDetection, setTagDetection] = useState<TagDetection | null>(null);
  /** The tag the form is on now; an answer about any other came too late. */
  const detectingTag = useRef("");

  const handleTagChange = useCallback(async (tag: string) => {
    detectingTag.current = tag;
    // The amount and date belong to the tag they were found (or typed) for.
    setNewLiability((prev) => ({ ...prev, tag, principal_amount: "", start_date: "" }));
    setTagDetection(null);
    if (!tag) return;

    let detection: TagDetection;
    try {
      detection = (await liabilitiesApi.detectTransactions(tag)).data;
    } catch {
      // The form opens its own amount and date fields instead: without a
      // detection it would show neither and never let the loan be saved.
      detection = { has_receipt: false, receipt: null, payments: [], failed: true };
    }
    if (detectingTag.current !== tag) return;

    setTagDetection(detection);
    const { receipt } = detection;
    if (detection.has_receipt && receipt) {
      setNewLiability((prev) => ({
        ...prev,
        principal_amount: String(receipt.amount),
        start_date: receipt.date,
      }));
    }
  }, []);

  // Edit form
  const [editForm, setEditForm] = useState<{
    id: number | null;
    name: string;
    lender: string;
    loan_type: string;
    interest_rate: string;
    rate_spread: string;
    notes: string;
  }>({
    id: null,
    name: "",
    lender: "",
    loan_type: "fixed_unlinked",
    interest_rate: "",
    rate_spread: "",
    notes: "",
  });

  // Queries
  const {
    data: liabilities,
    isLoading,
    isLoadingError: listFailed,
    refetch: refetchLiabilities,
  } = useQuery({
    queryKey: qk.liabilities.list(true),
    queryFn: () => liabilitiesApi.getAll(true).then((r) => r.data),
  });

  const { data: categories } = useCategories();
  const { createTag } = useCategoryTagCreate();

  const { data: currentRates } = useQuery({
    queryKey: qk.rates.current(),
    queryFn: () => ratesApi.getCurrent().then((r) => r.data),
    enabled: isAddOpen,
  });

  const {
    data: analysisData,
    isLoadingError: analysisFailed,
    refetch: refetchAnalysis,
  } = useQuery<AnalysisData>({
    queryKey: qk.liabilities.analysis(analysisModalId ?? 0),
    queryFn: () =>
      liabilitiesApi.getAnalysis(analysisModalId!).then((r) => r.data),
    enabled: !!analysisModalId,
  });

  // Mutations. A liability record feeds the liabilities reads, the analytics
  // (net worth, debt) and the retirement plan — never a transaction, the
  // budget, an investment, a cash balance, a goal or the app's static reads.
  // So each write refreshes along a plan: the list first, then what it feeds.
  const liabilityPlan = () => ({
    refresh: {
      first: [["liabilities", "list"]],
      skip: [
        ...UNCHANGED_BY_RETAG,
        qkPrefix.transactions,
        qkPrefix.pendingRefunds,
        qkPrefix.budget,
        qkPrefix.investments,
        qkPrefix.cashBalances,
        qkPrefix.savingsGoals,
      ],
    },
  });

  const createMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) => liabilitiesApi.create(data),
    onMutate: liabilityPlan,
    onSuccess: () => {
      setIsAddOpen(false);
      detectingTag.current = "";
      setTagDetection(null);
      setNewLiability(EMPTY_LIABILITY);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: object }) =>
      liabilitiesApi.update(id, data),
    onMutate: liabilityPlan,
    onSuccess: () => {
      setEditForm({
        id: null,
        name: "",
        lender: "",
        loan_type: "fixed_unlinked",
        interest_rate: "",
        rate_spread: "",
        notes: "",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => liabilitiesApi.delete(id),
    onMutate: liabilityPlan,
  });

  const payOffMutation = useMutation({
    mutationFn: ({ id, date }: { id: number; date: string }) =>
      liabilitiesApi.payOff(id, date),
    onMutate: liabilityPlan,
    onSuccess: () => {
      setPayOffForm({
        id: null,
        date: todayISO(),
      });
    },
  });

  const reopenMutation = useMutation({
    mutationFn: (id: number) => liabilitiesApi.reopen(id),
    onMutate: liabilityPlan,
  });

  /** The card write waiting on the server for one liability, if any. */
  const cardWrite = (id: number) =>
    reopenMutation.isPending && reopenMutation.variables === id
      ? "reopen"
      : deleteMutation.isPending && deleteMutation.variables === id
        ? "delete"
        : null;

  // Generating writes transactions, so it reaches everything they feed; only
  // the static reads are left alone. The open analysis goes first.
  const generateMutation = useMutation({
    mutationFn: (id: number) => liabilitiesApi.generateTransactions(id),
    onMutate: (id: number) => ({
      refresh: {
        first: [["liabilities", "analysis", id], ["liabilities", "list"]],
        skip: UNCHANGED_BY_RETAG,
      },
    }),
  });

  // Summary calculations
  const activeLiabilities =
    liabilities?.filter((l: Liability) => !l.is_paid_off) || [];
  const paidOffLiabilities =
    liabilities?.filter((l: Liability) => !!l.is_paid_off) || [];
  const totalDebt = activeLiabilities.reduce(
    (sum: number, l: Liability) => sum + l.remaining_balance,
    0,
  );
  const totalMonthly = activeLiabilities.reduce(
    (sum: number, l: Liability) => sum + l.monthly_payment,
    0,
  );
  const totalInterest = (liabilities || []).reduce(
    (sum: number, l: Liability) => sum + l.total_interest,
    0,
  );

  // Available tags: Liabilities tags not already used by existing liabilities
  const usedTags = new Set(
    liabilities?.map((l: Liability) => l.tag) || [],
  );
  const availableTags: string[] = categories?.["Liabilities"]
    ? categories["Liabilities"].filter((tag: string) => !usedTags.has(tag))
    : [];
  const canAdd = availableTags.length > 0;

  // Debt over time chart data from actual transactions
  const { data: debtOverTimeRaw } = useQuery<DebtOverTimeData>({
    queryKey: qk.liabilities.debtOverTime(),
    queryFn: () => liabilitiesApi.getDebtOverTime().then((r) => r.data),
  });
  const { lines: debtLines, rows: debtRows } = useMemo(
    () => debtChart(debtOverTimeRaw),
    [debtOverTimeRaw],
  );

  // Shared card callbacks
  const handleEdit = useCallback((l: Liability) => {
    setEditForm({
      id: l.id,
      name: l.name,
      lender: l.lender || "",
      loan_type: l.loan_type || "fixed_unlinked",
      interest_rate: String(l.interest_rate),
      rate_spread: l.rate_spread != null ? String(l.rate_spread) : "",
      notes: l.notes || "",
    });
  }, []);

  const handlePayOff = useCallback((id: number) => {
    setPayOffForm({
      id,
      date: todayISO(),
    });
  }, []);

  if (isLoading)
    return (
      <div className="space-y-1.5">
        <Skeleton variant="text" lines={2} className="w-64" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-1.5">
          <Skeleton variant="card" className="h-24" />
          <Skeleton variant="card" className="h-24" />
          <Skeleton variant="card" className="h-24" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
          <Skeleton variant="card" className="h-40" />
          <Skeleton variant="card" className="h-40" />
        </div>
      </div>
    );

  if (listFailed) return <LoadError onRetry={refetchLiabilities} />;

  return (
    <div className="space-y-1.5 animate-in fade-in duration-500 pb-20">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-1.5">
        <div className="bg-[var(--surface)] border border-[var(--surface-light)] rounded-2xl p-4 md:p-6">
          <p className="text-[10px] uppercase font-black tracking-widest text-rose-400 mb-1">
            {t("liabilities.totalDebt")}
          </p>
          <p className="text-xl md:text-2xl font-black text-white" dir="ltr">
            {formatCurrency(totalDebt)}
          </p>
        </div>
        <div className="bg-[var(--surface)] border border-[var(--surface-light)] rounded-2xl p-4 md:p-6">
          <p className="text-[10px] uppercase font-black tracking-widest text-[var(--text-muted)] mb-1">
            {t("liabilities.monthlyPayments")}
          </p>
          <p className="text-xl md:text-2xl font-black text-white" dir="ltr">
            {formatCurrency(totalMonthly)}
          </p>
        </div>
        <div className="bg-[var(--surface)] border border-[var(--surface-light)] rounded-2xl p-4 md:p-6">
          <p className="text-[10px] uppercase font-black tracking-widest text-amber-400 mb-1">
            {t("liabilities.totalInterest")}
          </p>
          <p className="text-xl md:text-2xl font-black text-white" dir="ltr">
            {formatCurrency(totalInterest)}
          </p>
        </div>
      </div>

      {/* Charts: Debt Over Time + Debt Allocation */}
      {activeLiabilities.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-1.5">
          {/* Debt Over Time */}
          <div className="lg:col-span-2 bg-[var(--surface)] rounded-2xl p-4 md:p-6 border border-[var(--surface-light)]">
            <h3 className="text-sm font-bold uppercase tracking-widest text-[var(--text-muted)] mb-4">
              {t("liabilities.debtOverTime")}
            </h3>
            <div className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={debtRows} margin={{ top: 8, bottom: 4, left: 0, right: 8 }}>
                  <XAxis
                    dataKey="date"
                    {...AXIS_DEFAULTS}
                    tickFormatter={(d) => formatShortDate(String(d))}
                  />
                  <YAxis {...AXIS_DEFAULTS} tickFormatter={formatAxisNumber} width={56} />
                  <Tooltip
                    content={<ChartTooltip labelFormatter={(d) => formatDate(String(d))} />}
                  />
                  <Legend content={<ChartLegend fontSize={10} />} />
                  {debtLines.map((line, i) => (
                    <Line
                      key={line.key}
                      dataKey={line.key}
                      name={line.name}
                      type="monotone"
                      stroke={CHART_COLORS[i % CHART_COLORS.length]}
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ))}
                  {debtLines.length > 1 && (
                    <Line
                      dataKey={TOTAL_DEBT_KEY}
                      name={t("liabilities.totalDebt")}
                      type="monotone"
                      stroke="var(--text)"
                      strokeWidth={3}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Debt Allocation Pie Chart */}
          <div className="bg-[var(--surface)] rounded-2xl p-4 md:p-6 border border-[var(--surface-light)]">
            <h3 className="text-sm font-bold uppercase tracking-widest text-[var(--text-muted)] mb-4">
              {t("liabilities.debtAllocation")}
            </h3>
            <div className="h-[300px]">
              <DonutChart
                data={activeLiabilities.map((l: Liability) => ({
                  name: String(l.id),
                  label: l.name,
                  value: l.remaining_balance,
                }))}
                sorted
                showLegend
                labelMode="percent"
                centerLabel={
                  <span className="text-base font-semibold text-[var(--text)]">
                    {formatCurrency(totalDebt)}
                  </span>
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Active Liabilities */}
      <div>
        {activeLiabilities.length > 0 ? (
          <>
            {/* The add button sits on its section's heading, as on the
                Investments page, rather than alone in an empty row above
                the summary cards. */}
            <div className="flex items-center justify-between gap-3 mb-4 md:mb-6">
              <h2 className="text-lg md:text-xl font-bold flex items-center gap-2">
                {t("liabilities.activeLiabilities")}
                <span className="text-[10px] font-black bg-[var(--primary)]/20 text-[var(--primary)] px-2 py-0.5 rounded-full">
                  {activeLiabilities.length}
                </span>
              </h2>
              <button
                onClick={() => setIsAddOpen(true)}
                disabled={!canAdd}
                className={`flex items-center gap-2 px-4 md:px-6 py-2 rounded-xl font-bold transition-all text-sm md:text-base ${canAdd ? "bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] shadow-lg shadow-[var(--primary)]/20" : "bg-[var(--surface-light)] text-[var(--text-muted)] cursor-not-allowed"}`}
              >
                <Plus size={18} /> {t("liabilities.addLiability")}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
              {activeLiabilities.map((l: Liability) => (
                <LiabilityCard
                  key={l.id}
                  liability={l}
                  onAnalysis={setAnalysisModalId}
                  onEdit={handleEdit}
                  onPayOff={handlePayOff}
                  onReopen={reopenMutation.mutate}
                  onDelete={deleteMutation.mutate}
                  writing={cardWrite(l.id)}
                />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title={t("emptyStates.liabilities.title")}
            description={t("emptyStates.liabilities.description")}
            cta={{
              label: t("liabilities.addFirstLiability"),
              onClick: () => setIsAddOpen(true),
            }}
            demoOffer={() => setShowDemoConfirm(true)}
            footer={
              showDemoConfirm ? (
                <DemoModeConfirmPopover onClose={() => setShowDemoConfirm(false)} />
              ) : undefined
            }
          />
        )}
      </div>

      {/* Paid Off Liabilities */}
      {paidOffLiabilities.length > 0 && (
        <div className="pt-8 border-t border-[var(--surface-light)]">
          <h2 className="text-xl font-bold mb-6 flex items-center gap-2 text-[var(--text-muted)]">
            {t("liabilities.paidOffLiabilities")}
            <span className="text-[10px] font-black bg-[var(--surface-light)] px-2 py-0.5 rounded-full">
              {paidOffLiabilities.length}
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 opacity-75 grayscale-[0.5]">
            {paidOffLiabilities.map((l: Liability) => (
              <LiabilityCard
                key={l.id}
                liability={l}
                onAnalysis={setAnalysisModalId}
                onEdit={handleEdit}
                onPayOff={handlePayOff}
                onReopen={reopenMutation.mutate}
                onDelete={deleteMutation.mutate}
                writing={cardWrite(l.id)}
              />
            ))}
          </div>
        </div>
      )}

      <LiabilityCreateModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        form={newLiability}
        setForm={setNewLiability}
        tagDetection={tagDetection}
        availableTags={availableTags}
        onTagChange={handleTagChange}
        onCreateTag={async (name) => {
          const formatted = await createTag("Liabilities", name);
          await handleTagChange(formatted);
        }}
        currentRates={currentRates ?? null}
        isPending={createMutation.isPending}
        onSubmit={() => {
          const primeBased = newLiability.loan_type !== "fixed_unlinked";
          createMutation.mutate({
            name: newLiability.name,
            lender: newLiability.lender || undefined,
            tag: newLiability.tag,
            principal_amount: Number(newLiability.principal_amount),
            interest_rate:
              !primeBased && newLiability.interest_rate
                ? Number(newLiability.interest_rate)
                : undefined,
            loan_type: newLiability.loan_type,
            amortization_method: newLiability.amortization_method,
            rate_spread:
              primeBased && newLiability.rate_spread !== ""
                ? Number(newLiability.rate_spread)
                : undefined,
            rate_reset_months:
              newLiability.loan_type === "variable_unlinked" &&
              newLiability.rate_reset_months
                ? Number(newLiability.rate_reset_months)
                : undefined,
            term_months: Number(newLiability.term_months),
            start_date: newLiability.start_date,
            notes: newLiability.notes || undefined,
          });
        }}
      />

      <LiabilityEditModal
        form={editForm}
        setForm={setEditForm}
        onClose={() =>
          setEditForm({
            id: null,
            name: "",
            lender: "",
            loan_type: "fixed_unlinked",
            interest_rate: "",
            rate_spread: "",
            notes: "",
          })
        }
        isPending={updateMutation.isPending}
        onSubmit={() =>
          updateMutation.mutate({
            id: editForm.id!,
            data: {
              name: editForm.name,
              // An emptied box is sent as null: a field left out of the
              // request keeps its old value.
              lender: editForm.lender || null,
              interest_rate:
                editForm.loan_type === "fixed_unlinked" && editForm.interest_rate
                  ? Number(editForm.interest_rate)
                  : undefined,
              rate_spread:
                editForm.loan_type !== "fixed_unlinked" && editForm.rate_spread !== ""
                  ? Number(editForm.rate_spread)
                  : undefined,
              notes: editForm.notes || null,
            },
          })
        }
      />

      <LiabilityPayOffModal
        form={payOffForm}
        setForm={setPayOffForm}
        onClose={() => setPayOffForm({ id: null, date: todayISO() })}
        isPending={payOffMutation.isPending}
        onSubmit={() =>
          payOffMutation.mutate({ id: payOffForm.id!, date: payOffForm.date })
        }
      />

      <LiabilityAnalysisModal
        isOpen={analysisModalId != null}
        onClose={() => setAnalysisModalId(null)}
        analysisData={analysisData}
        loadFailed={analysisFailed}
        onRetry={refetchAnalysis}
        onGenerate={() => generateMutation.mutate(analysisModalId!)}
        isGenerating={generateMutation.isPending}
      />
    </div>
  );
}

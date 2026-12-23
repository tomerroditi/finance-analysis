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
import { Landmark, Plus } from "lucide-react";
import { analyticsApi, liabilitiesApi, ratesApi, type Liability } from "../services/api";
import { Skeleton } from "../components/common/Skeleton";
import { EmptyState } from "../components/common/EmptyState";
import { LoadError } from "../components/common/LoadError";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";
import { formatCurrency } from "../utils/numberFormatting";
import { formatDate, formatShortDate, todayISO } from "../utils/dateFormatting";
import { useCategories } from "../hooks/useCategories";
import { useCategoryTagCreate } from "../hooks/useCategoryTagCreate";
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
import { LiabilityAnalysisModal } from "../components/liabilities/LiabilityAnalysisModal";
import type { AnalysisData } from "../components/liabilities/analysisView";
import { LiabilityCard } from "../components/liabilities/LiabilityCard";
import { NoOpenDebtOverview, OpenDebtOverview } from "../components/liabilities/DebtOverview";
import { DebtPaymentsCard } from "../components/liabilities/DebtPaymentsCard";
import { UntrackedLoans } from "../components/liabilities/UntrackedLoans";
import { defaultPayOffDate, untrackedPayments } from "../components/liabilities/debtSummary";
import { LoadingSpinner } from "../components/common/LoadingSpinner";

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
  // Available tags: Liabilities tags not already used by existing liabilities
  const usedTags = new Set(
    liabilities?.map((l: Liability) => l.tag) || [],
  );
  const availableTags: string[] = categories?.["Liabilities"]
    ? categories["Liabilities"].filter((tag: string) => !usedTags.has(tag))
    : [];

  // Debt over time chart data from actual transactions
  const {
    data: debtOverTimeRaw,
    isPending: debtOverTimePending,
    isLoadingError: debtOverTimeFailed,
    refetch: refetchDebtOverTime,
  } = useQuery<DebtOverTimeData>({
    queryKey: qk.liabilities.debtOverTime(),
    queryFn: () => liabilitiesApi.getDebtOverTime().then((r) => r.data),
  });
  const { lines: debtLines, rows: debtRows } = useMemo(
    () => debtChart(debtOverTimeRaw),
    [debtOverTimeRaw],
  );

  const {
    data: debtPayments = [],
    isLoadingError: paymentsFailed,
    refetch: refetchPayments,
  } = useQuery({
    queryKey: qk.analytics.debtPayments(),
    queryFn: () => analyticsApi.getDebtPaymentsOverTime().then((r) => r.data),
  });

  /** Opens the new-loan form on a tag whose payments are already on file. */
  const trackTag = (tag: string) => {
    setNewLiability({ ...EMPTY_LIABILITY, name: tag });
    void handleTagChange(tag);
    setIsAddOpen(true);
  };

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

  const handlePayOff = useCallback((l: Liability) => {
    setPayOffForm({ id: l.id, date: defaultPayOffDate(l) });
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
      {activeLiabilities.length > 0 ? (
        <OpenDebtOverview loans={activeLiabilities} />
      ) : paidOffLiabilities.length > 0 ? (
        <NoOpenDebtOverview loans={paidOffLiabilities} onAdd={() => setIsAddOpen(true)} />
      ) : (
        <EmptyState
          icon={Landmark}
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

      {/* Charts: Debt Over Time + Debt Allocation */}
      {activeLiabilities.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-1.5">
          {/* Debt Over Time */}
          <div
            className={`${activeLiabilities.length > 1 ? "lg:col-span-2" : "lg:col-span-3"} bg-[var(--surface)] rounded-2xl p-4 md:p-6 border border-[var(--surface-light)]`}
          >
            <h3 className="text-sm font-bold uppercase tracking-widest text-[var(--text-muted)] mb-4">
              {t("liabilities.debtOverTime")}
            </h3>
            <div className="h-[300px]">
              {debtOverTimePending ? (
                <LoadingSpinner />
              ) : debtOverTimeFailed ? (
                <LoadError onRetry={refetchDebtOverTime} />
              ) : (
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
              )}
            </div>
          </div>

          {/* Debt allocation: a single loan would only draw a full ring */}
          {activeLiabilities.length > 1 && (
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
          )}
        </div>
      )}

      {/* Active Liabilities */}
      {activeLiabilities.length > 0 && (
        <div className="pt-4">
          {/* The add button sits on its section's heading, as on the
              Investments page, rather than alone in an empty row above. */}
          <div className="flex items-center justify-between gap-3 mb-3 md:mb-4">
            <h2 className="text-lg md:text-xl font-bold flex items-center gap-2">
              {t("liabilities.activeLiabilities")}
              <span className="text-[10px] font-black bg-[var(--primary)]/20 text-[var(--primary)] px-2 py-0.5 rounded-full">
                {activeLiabilities.length}
              </span>
            </h2>
            <button
              onClick={() => setIsAddOpen(true)}
              className="flex items-center gap-2 px-4 md:px-6 py-2 rounded-xl font-bold transition-all text-sm md:text-base bg-[var(--primary)] text-white hover:bg-[var(--primary-dark)] shadow-lg shadow-[var(--primary)]/20"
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
        </div>
      )}

      <UntrackedLoans
        payments={untrackedPayments(debtPayments, availableTags)}
        onTrack={trackTag}
      />

      {paymentsFailed ? (
        <LoadError
          onRetry={refetchPayments}
          size="inline"
          className="rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] px-4"
        />
      ) : (
        <DebtPaymentsCard months={debtPayments} loans={liabilities ?? []} />
      )}

      {/* Paid Off Liabilities */}
      {paidOffLiabilities.length > 0 && (
        <div className="pt-4">
          <h2 className="text-lg md:text-xl font-bold mb-3 md:mb-4 flex items-center gap-2 text-[var(--text-muted)]">
            {t("liabilities.paidOffLiabilities")}
            <span className="text-[10px] font-black bg-[var(--surface-light)] px-2 py-0.5 rounded-full">
              {paidOffLiabilities.length}
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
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
        liability={liabilities?.find((l) => l.id === analysisModalId)}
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

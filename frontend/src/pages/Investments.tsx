import { useState, useMemo, useId } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, TrendingUp } from "lucide-react";
import { useNavigate } from "react-router";
import { investmentsApi, ratesApi, type Investment } from "../services/api";
import { Modal } from "../components/common/Modal";
import { SelectDropdown } from "../components/common/SelectDropdown";
import { LoadError } from "../components/common/LoadError";
import { Skeleton } from "../components/common/Skeleton";
import { EmptyState } from "../components/common/EmptyState";
import { DemoModeConfirmPopover } from "../components/common/DemoModeConfirmPopover";
import { PortfolioOverview } from "../components/investments/PortfolioOverview";
import { InvestmentAnalysisModal } from "../components/investments/InvestmentAnalysisModal";
import { InvestmentCard, type AllocationItem } from "../components/investments/InvestmentCard";
import { useCategories } from "../hooks/useCategories";
import { useCategoryTagCreate } from "../hooks/useCategoryTagCreate";
import { todayISO } from "../utils/dateFormatting";
import { serverMessage } from "../utils/serverMessage";
import { useQueryKeys } from "../hooks/useQueryKeys";
import { investmentPlan, PAGE_FIRST } from "../components/investments/investmentPlans";
import {
  INVESTMENT_TYPES,
  RATE_TYPES,
  withInvestmentType,
} from "../components/investments/investmentTypes";
import { PendingButton } from "../components/common/PendingButton";
import { NumberInput } from "../components/common/NumberInput";

const KH_TYPES = new Set(["hishtalmut"]);

export type InvestmentFormState = {
  name: string;
  category: string;
  tag: string;
  type: string;
  interest_rate: number;
  interest_rate_type: string;
  rate_spread: number;
  notes: string;
  liquidity_date: string;
  commission_deposit: string;
  commission_management: string;
};

/**
 * Shape the Keren Hishtalmut-only fields (liquidity date, commission
 * fields) for a request body. Empty for non-KH types. `liquidity_date`
 * omits on empty string (the backend validates it as an ISO date and
 * rejects `""` with a 422). `commission_deposit`/`commission_management`
 * are empty-by-default strings, not numbers, so a genuine 0% fee — a
 * non-empty `"0"` — is distinguishable from a field the user never
 * touched: an emptiness check (not truthiness) decides omission, and a
 * non-empty value is sent as a number.
 *
 * With `clearEmpty` an empty field is sent as `null`, which the update
 * endpoint reads as "remove the stored value"; omitting it would keep it.
 */
function khFields(
  type: string,
  liquidity_date: string,
  commission_deposit: string,
  commission_management: string,
  clearEmpty = false,
): Record<string, unknown> {
  if (!KH_TYPES.has(type)) return {};
  const fields = {
    liquidity_date: liquidity_date || null,
    commission_deposit: commission_deposit !== "" ? Number(commission_deposit) : null,
    commission_management: commission_management !== "" ? Number(commission_management) : null,
  };
  if (clearEmpty) return fields;
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));
}

/**
 * Build the create request body from the create form's state.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function buildInvestmentPayload(
  form: InvestmentFormState,
): Record<string, unknown> {
  const { liquidity_date, commission_deposit, commission_management, ...rest } = form;
  return { ...rest, ...khFields(form.type, liquidity_date, commission_deposit, commission_management) };
}

export type InvestmentEditFormState = {
  name: string;
  type: string;
  interest_rate: number;
  interest_rate_type: string;
  rate_spread: number;
  notes: string;
  insurancePolicyId: string | null;
  liquidity_date: string;
  commission_deposit: string;
  commission_management: string;
};

/**
 * Build the update request body from the edit form's state.
 *
 * `type` is omitted entirely when the investment is owned by the scraped
 * insurance pipeline (`insurancePolicyId != null`) — the backend rejects a
 * `type` change on those records with a 400, and this keeps an unrelated
 * rename from tripping that guard. An emptied KH-only field is sent as `null`
 * so the stored value goes (see `khFields`); on a scraped policy those fields
 * are locked, and an empty one is omitted.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function buildInvestmentUpdatePayload(
  form: InvestmentEditFormState,
): Record<string, unknown> {
  return {
    name: form.name,
    interest_rate: form.interest_rate,
    interest_rate_type: form.interest_rate_type,
    rate_spread: form.rate_spread,
    notes: form.notes,
    ...(form.insurancePolicyId == null ? { type: form.type } : {}),
    ...khFields(
      form.type,
      form.liquidity_date,
      form.commission_deposit,
      form.commission_management,
      form.insurancePolicyId == null,
    ),
  };
}

const EDIT_FORM_RESET: InvestmentEditFormState & { investmentId: number | null } = {
  investmentId: null,
  name: "",
  type: "",
  interest_rate: 0,
  interest_rate_type: "variable",
  rate_spread: 0,
  notes: "",
  insurancePolicyId: null,
  liquidity_date: "",
  commission_deposit: "",
  commission_management: "",
};

/**
 * Seed the edit form from an investment when the edit modal is opened.
 *
 * `commission_deposit`/`commission_management` use an emptiness check
 * (`!= null`), not truthiness, so a stored genuine `0` seeds as the string
 * `"0"` rather than `""` — mirroring `khFields`' distinction between "the
 * user set this to 0%" and "this was never set". A truthiness-based seed
 * (`inv.commission_deposit || ""`) would silently turn a stored `0` back
 * into `""`, and the next save would clear the fee.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function seedEditForm(
  inv: Investment,
): InvestmentEditFormState & { investmentId: number } {
  return {
    investmentId: inv.id,
    name: inv.name,
    type: inv.type || "",
    interest_rate: inv.interest_rate || 0,
    interest_rate_type: inv.interest_rate_type || "variable",
    rate_spread: inv.rate_spread ?? 0,
    notes: inv.notes || "",
    insurancePolicyId: inv.insurance_policy_id ?? null,
    liquidity_date: inv.liquidity_date ?? "",
    commission_deposit: inv.commission_deposit != null ? String(inv.commission_deposit) : "",
    commission_management:
      inv.commission_management != null ? String(inv.commission_management) : "",
  };
}

export function Investments() {
  const { t } = useTranslation();
  const fieldId = useId();
  const qk = useQueryKeys();
  const navigate = useNavigate();
  const [showDemoConfirm, setShowDemoConfirm] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedAnalysisId, setSelectedAnalysisId] = useState<number | null>(
    null,
  );

  // Form state
  const [newInvestment, setNewInvestment] = useState({
    name: "",
    category: "",
    tag: "",
    type: "stocks",
    interest_rate: 0,
    interest_rate_type: "fixed",
    rate_spread: 0,
    notes: "",
    liquidity_date: "",
    commission_deposit: "",
    commission_management: "",
  });

  const [editForm, setEditForm] = useState<
    InvestmentEditFormState & { investmentId: number | null }
  >(EDIT_FORM_RESET);

  const [balanceForm, setBalanceForm] = useState<{
    investmentId: number | null;
    date: string;
    balance: string;
  }>({ investmentId: null, date: todayISO(), balance: "" });

  const [closeForm, setCloseForm] = useState<{
    investmentId: number | null;
    date: string;
    mode: "close" | "edit";
  }>({ investmentId: null, date: todayISO(), mode: "close" });

  // Queries
  const {
    data: investments,
    isLoading,
    isLoadingError: listFailed,
    error,
    refetch: refetchInvestments,
  } = useQuery({
    queryKey: qk.investments.list(true),
    queryFn: () => investmentsApi.getAll(true).then((res) => res.data),
  });

  const { data: categories, isPending: isCategoriesLoading } = useCategories();
  const { createTag } = useCategoryTagCreate();

  const { data: currentRates } = useQuery({
    queryKey: qk.rates.current(),
    queryFn: () => ratesApi.getCurrent().then((res) => res.data),
    enabled: isAddOpen || editForm.investmentId != null,
  });

  const { data: portfolioAnalysis } = useQuery({
    queryKey: qk.investments.portfolio(),
    queryFn: () =>
      investmentsApi.getPortfolioAnalysis().then((res) => res.data),
  });

  // The balance chart's default series, started beside the portfolio rather
  // than once PortfolioOverview mounts — which waits for the portfolio.
  useQuery({
    queryKey: qk.investments.balanceHistory(true),
    queryFn: () => investmentsApi.getPortfolioBalanceHistory(true).then((res) => res.data),
  });


  // Mutations
  const editMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: object }) =>
      investmentsApi.update(id, data),
    // An edit can rename a synced fund, so the insurance accounts refresh too.
    onMutate: () => investmentPlan(PAGE_FIRST, { insurance: true }),
    onSuccess: () => setEditForm(EDIT_FORM_RESET),
  });

  const createMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (data: Record<string, unknown>) => investmentsApi.create(data),
    onMutate: () => investmentPlan(PAGE_FIRST, { onboarding: true }),
    onSuccess: () => {
      setIsAddOpen(false);
      setNewInvestment({
        name: "",
        category: "",
        tag: "",
        type: "stocks",
        interest_rate: 0,
        interest_rate_type: "fixed",
        rate_spread: 0,
        notes: "",
        liquidity_date: "",
        commission_deposit: "",
        commission_management: "",
      });
    },
  });

  const closeAdd = () => {
    setIsAddOpen(false);
    // A refusal is about the attempt it answered, not the next one.
    if (createMutation.isError) createMutation.reset();
  };

  const closeMutation = useMutation({
    mutationFn: ({ id, closedDate }: { id: number; closedDate: string }) =>
      investmentsApi.close(id, closedDate),
    onMutate: () => investmentPlan(PAGE_FIRST),
    onSuccess: () => {
      setCloseForm({ investmentId: null, date: todayISO(), mode: "close" });
    },
  });

  const updateCloseDateMutation = useMutation({
    mutationFn: ({ id, closedDate }: { id: number; closedDate: string }) =>
      investmentsApi.update(id, { closed_date: closedDate }),
    onMutate: () => investmentPlan(PAGE_FIRST, { insurance: true }),
    onSuccess: () => {
      setCloseForm({ investmentId: null, date: todayISO(), mode: "close" });
    },
  });

  const reopenMutation = useMutation({
    mutationFn: (id: number) => investmentsApi.reopen(id),
    onMutate: () => investmentPlan(PAGE_FIRST),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => investmentsApi.delete(id),
    onMutate: () => investmentPlan(PAGE_FIRST, { onboarding: true }),
  });

  /** The card write waiting on the server for one investment, if any. */
  const cardWrite = (id: number) =>
    reopenMutation.isPending && reopenMutation.variables === id
      ? "reopen"
      : deleteMutation.isPending && deleteMutation.variables === id
        ? "delete"
        : null;

  const balanceSnapshotMutation = useMutation({
    mutationFn: (data: { investmentId: number; date: string; balance: number }) =>
      investmentsApi.createBalanceSnapshot(data.investmentId, {
        date: data.date,
        balance: data.balance,
      }),
    onMutate: ({ investmentId }) =>
      investmentPlan([...PAGE_FIRST, ["investments", "snapshots", investmentId]]),
    onSuccess: () => {
      setBalanceForm({ investmentId: null, date: todayISO(), balance: "" });
    },
  });


  // Filtering logic for New Investment dropdowns
  const usedTagsSet = new Set(
    investments?.map((inv: Investment) => `${inv.category}:${inv.tag}`),
  );

  const filteredCategories = categories
    ? Object.keys(categories)
        .filter((cat) => ["Investments"].includes(cat))
        .reduce((obj, key) => {
          // Kept even with every tag taken: the form can create a new one.
          obj[key] = categories[key].filter(
            (tag: string) => !usedTagsSet.has(`${key}:${tag}`),
          );
          return obj;
        }, {} as Record<string, string[]>)
    : {};

  const activeInvestments =
    investments?.filter((inv: Investment) => !inv.is_closed) || [];
  const closedInvestments =
    investments?.filter((inv: Investment) => inv.is_closed) || [];

  const allocationById = useMemo(() => {
    const map = new Map<number, AllocationItem>();
    for (const a of (portfolioAnalysis?.allocation ?? []) as AllocationItem[]) {
      map.set(a.id, a);
    }
    return map;
  }, [portfolioAnalysis]);

  const getAllocationData = (invId: number) => allocationById.get(invId);

  if (isLoading || isCategoriesLoading)
    return (
      <div className="space-y-1.5">
        <Skeleton variant="text" lines={2} className="w-48 md:w-64" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5">
          <Skeleton variant="card" className="h-24" />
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

  if (listFailed) return <LoadError onRetry={refetchInvestments} />;

  return (
    <div className="space-y-1.5 pb-20">
      {error && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium">
          {t("investments.failedToLoad")}
        </div>
      )}

      {/* Portfolio Overview */}
      {portfolioAnalysis && (
        <PortfolioOverview portfolioAnalysis={portfolioAnalysis} />
      )}

      {/* Active Investments */}
      <div className="pt-4">
        {activeInvestments.length > 0 ? (
          <>
            <div className="flex items-center justify-between gap-2 mb-3 md:mb-4">
              <h2 className="type-section-title flex items-center gap-2">
                {t("investments.activeInvestments")}
                <span className="text-2xs font-bold bg-[var(--primary)]/20 text-[var(--primary-text)] px-2 py-0.5 rounded-full">
                  {activeInvestments.length}
                </span>
              </h2>
              <button
                onClick={() => setIsAddOpen(true)}
                disabled={Object.keys(filteredCategories).length === 0}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 md:gap-2 md:px-6 py-2 bg-[var(--primary-solid)] text-white rounded-xl font-bold hover:bg-[var(--primary-solid-hover)] transition-all shadow-lg shadow-[var(--primary)]/20 disabled:opacity-50 disabled:cursor-not-allowed disabled:grayscale text-sm"
                title={
                  Object.keys(filteredCategories).length === 0
                    ? t("investments.allTagsInUse")
                    : ""
                }
              >
                <Plus size={18} /> {t("investments.newInvestment")}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5">
              {activeInvestments.map((inv: Investment) => (
                <InvestmentCard
                  key={inv.id}
                  inv={inv}
                  onViewAnalysis={setSelectedAnalysisId}
                  onClose={(id: number) =>
                    setCloseForm({ investmentId: id, date: todayISO(), mode: "close" })
                  }
                  onReopen={reopenMutation.mutate}
                  onDelete={deleteMutation.mutate}
                  writing={cardWrite(inv.id)}
                  onUpdateBalance={(id: number) =>
                    setBalanceForm({
                      investmentId: id,
                      date: todayISO(),
                      balance: "",
                    })
                  }
                  onEditCloseDate={() => {}}
                  onEdit={(inv: Investment) => setEditForm(seedEditForm(inv))}
                  analysisData={getAllocationData(inv.id)}
                />
              ))}
            </div>
          </>
        ) : (
          <EmptyState
            title={
              Object.keys(filteredCategories).length === 0
                ? t("investments.noActiveInvestments")
                : t("emptyStates.investments.title")
            }
            description={
              Object.keys(filteredCategories).length === 0
                ? t("investments.noTagsAvailable")
                : t("emptyStates.investments.description")
            }
            cta={
              Object.keys(filteredCategories).length === 0
                ? {
                    label: t("sidebar.categories"),
                    onClick: () => navigate("/categories"),
                  }
                : {
                    label: t("investments.addFirstInvestment"),
                    onClick: () => setIsAddOpen(true),
                  }
            }
            demoOffer={
              Object.keys(filteredCategories).length > 0
                ? () => setShowDemoConfirm(true)
                : undefined
            }
            footer={
              showDemoConfirm ? (
                <DemoModeConfirmPopover onClose={() => setShowDemoConfirm(false)} />
              ) : undefined
            }
          />
        )}
      </div>

      {/* Closed Investments */}
      {closedInvestments.length > 0 && (
        <div className="pt-6">
          <h2 className="type-section-title mb-3 md:mb-4 flex items-center gap-2 text-[var(--text-muted)]">
            {t("investments.closedInvestments")}
            <span className="text-2xs font-bold bg-[var(--surface-light)] px-2 py-0.5 rounded-full">
              {closedInvestments.length}
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5 opacity-75 grayscale-[0.5]">
            {closedInvestments.map((inv: Investment) => (
              <InvestmentCard
                key={inv.id}
                inv={inv}
                onViewAnalysis={setSelectedAnalysisId}
                onClose={(id: number) =>
                  setCloseForm({ investmentId: id, date: todayISO(), mode: "close" })
                }
                onReopen={reopenMutation.mutate}
                onDelete={deleteMutation.mutate}
                writing={cardWrite(inv.id)}
                onUpdateBalance={(id: number) =>
                  setBalanceForm({
                    investmentId: id,
                    date: todayISO(),
                    balance: "",
                  })
                }
                onEditCloseDate={(id: number, closedDate?: string) =>
                  setCloseForm({ investmentId: id, date: closedDate || "", mode: "edit" })
                }
                onEdit={(inv: Investment) => setEditForm(seedEditForm(inv))}
                analysisData={getAllocationData(inv.id)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Analysis Modal */}
      {selectedAnalysisId != null && (
        <InvestmentAnalysisModal
          investmentId={selectedAnalysisId}
          investment={investments?.find((i: Investment) => i.id === selectedAnalysisId)}
          onClose={() => setSelectedAnalysisId(null)}
        />
      )}

      {/* Update Balance Modal */}
      <Modal
        isOpen={balanceForm.investmentId != null}
        onClose={() =>
          setBalanceForm({ investmentId: null, date: todayISO(), balance: "" })
        }
        title={t("investments.updateBalance")}
        maxWidth="sm"
      >
        <div className="p-4 md:p-6 overflow-y-auto">
            <div className="space-y-4">
              <div>
                <label htmlFor={`${fieldId}-date`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("common.date")}
                </label>
                <input
                  id={`${fieldId}-date`}
                  type="date"
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                  value={balanceForm.date}
                  onChange={(e) =>
                    setBalanceForm({ ...balanceForm, date: e.target.value })
                  }
                />
              </div>
              <div>
                <label htmlFor={`${fieldId}-current-market-value`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.currentMarketValue")}
                </label>
                <input
                  id={`${fieldId}-current-market-value`}
                  type="number"
                  step="0.01"
                  placeholder={t("investments.currentMarketValuePlaceholder")}
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                  value={balanceForm.balance}
                  onChange={(e) =>
                    setBalanceForm({ ...balanceForm, balance: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() =>
                  setBalanceForm({
                    investmentId: null,
                    date: todayISO(),
                    balance: "",
                  })
                }
                className="flex-1 py-3 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
              >
                {t("common.cancel")}
              </button>
              <PendingButton
                pending={balanceSnapshotMutation.isPending}
                disabled={!balanceForm.balance}
                onClick={() =>
                  balanceSnapshotMutation.mutate({
                    investmentId: balanceForm.investmentId!,
                    date: balanceForm.date,
                    balance: parseFloat(balanceForm.balance),
                  })
                }
                className="flex-[2] py-3 bg-blue-500 rounded-xl text-white font-bold hover:bg-blue-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {balanceSnapshotMutation.isPending ? t("investments.saving") : t("common.save")}
              </PendingButton>
            </div>
        </div>
      </Modal>

      {/* Close / Edit Close Date Modal */}
      <Modal
        isOpen={closeForm.investmentId != null}
        onClose={() =>
          setCloseForm({ investmentId: null, date: todayISO(), mode: "close" })
        }
        title={
          closeForm.mode === "close"
            ? t("investments.closeInvestment")
            : t("investments.editCloseDate")
        }
        maxWidth="sm"
      >
        <div className="p-4 md:p-6 overflow-y-auto">
            <div>
              <label htmlFor={`${fieldId}-close-date`} className="type-label block text-[var(--text-muted)] mb-2">
                {t("investments.closeDate")}
              </label>
              <input
                id={`${fieldId}-close-date`}
                type="date"
                className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                value={closeForm.date}
                onChange={(e) =>
                  setCloseForm({ ...closeForm, date: e.target.value })
                }
              />
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() =>
                  setCloseForm({ investmentId: null, date: todayISO(), mode: "close" })
                }
                className="flex-1 py-3 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
              >
                {t("common.cancel")}
              </button>
              <PendingButton
                pending={closeMutation.isPending || updateCloseDateMutation.isPending}
                disabled={!closeForm.date}
                onClick={() => {
                  if (closeForm.mode === "close") {
                    closeMutation.mutate({ id: closeForm.investmentId!, closedDate: closeForm.date });
                  } else {
                    updateCloseDateMutation.mutate({ id: closeForm.investmentId!, closedDate: closeForm.date });
                  }
                }}
                className="flex-[2] py-3 bg-red-600 rounded-xl text-white font-bold hover:bg-red-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {closeMutation.isPending || updateCloseDateMutation.isPending
                  ? t("investments.saving")
                  : closeForm.mode === "close"
                    ? t("investments.closeInvestment")
                    : t("investments.updateDate")}
              </PendingButton>
            </div>
        </div>
      </Modal>

      {/* Edit Investment Modal */}
      <Modal
        isOpen={editForm.investmentId != null}
        onClose={() => setEditForm(EDIT_FORM_RESET)}
        title={t("investments.editInvestment")}
        maxWidth="sm"
      >
        <div className="p-4 md:p-6 overflow-y-auto">
            <div className="space-y-4">
              <div>
                <label htmlFor={`${fieldId}-name`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.name")}
                </label>
                <input
                  id={`${fieldId}-name`}
                  type="text"
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                />
              </div>
              <div>
                <label id={`${fieldId}-type-label`} htmlFor={`${fieldId}-type`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.type")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-type`}
                  options={INVESTMENT_TYPES.map(([value, key]) => ({
                    label: t(`investments.types.${key}`),
                    value,
                  }))}
                  value={editForm.type}
                  onChange={(val) => setEditForm(withInvestmentType(editForm, val))}
                  placeholder={t("investments.selectType")}
                  disabled={editForm.insurancePolicyId != null}
                />
              </div>
              {KH_TYPES.has(editForm.type) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor={`${fieldId}-liquidity-date`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.liquidityDate")}
                    </label>
                    <input
                      id={`${fieldId}-liquidity-date`}
                      type="date"
                      disabled={editForm.insurancePolicyId != null}
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                      value={editForm.liquidity_date}
                      onChange={(e) =>
                        setEditForm({ ...editForm, liquidity_date: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`${fieldId}-deposit-fee`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.depositFee")}
                    </label>
                    <input
                      id={`${fieldId}-deposit-fee`}
                      type="number"
                      step="0.01"
                      dir="ltr"
                      disabled={editForm.insurancePolicyId != null}
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                      value={editForm.commission_deposit}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          commission_deposit: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`${fieldId}-management-fee`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.managementFee")}
                    </label>
                    <input
                      id={`${fieldId}-management-fee`}
                      type="number"
                      step="0.01"
                      dir="ltr"
                      disabled={editForm.insurancePolicyId != null}
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                      value={editForm.commission_management}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          commission_management: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
              )}
              {editForm.insurancePolicyId != null && (
                <p className="text-2xs text-[var(--text-muted)] font-medium">
                  {t("investments.typeLockedByPolicy")}
                </p>
              )}
              {RATE_TYPES.has(editForm.type) && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {editForm.interest_rate_type === "prime_linked" ? (
                      <div>
                        <label htmlFor={`${fieldId}-spread-vs-prime`} className="type-label block text-[var(--text-muted)] mb-2">
                          {t("investments.spreadVsPrime")}
                        </label>
                        <NumberInput
                          id={`${fieldId}-spread-vs-prime`}
                          step="0.01"
                          placeholder={t("investments.spreadPlaceholder")}
                          dir={editForm.rate_spread ? "ltr" : undefined}
                          className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium rtl:text-right"
                          value={editForm.rate_spread}
                          onValueChange={(rate_spread) => setEditForm({ ...editForm, rate_spread })}
                        />
                      </div>
                    ) : (
                      <div>
                        <label htmlFor={`${fieldId}-interest-rate-pct`} className="type-label block text-[var(--text-muted)] mb-2">
                          {t("investments.interestRatePct")}
                        </label>
                        <NumberInput
                          id={`${fieldId}-interest-rate-pct`}
                          step="0.01"
                          className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                          value={editForm.interest_rate}
                          onValueChange={(interest_rate) => setEditForm({ ...editForm, interest_rate })}
                        />
                      </div>
                    )}
                    <div>
                      <label htmlFor={`${fieldId}-rate-type`} className="type-label block text-[var(--text-muted)] mb-2">
                        {t("investments.rateType")}
                      </label>
                      <select
                        id={`${fieldId}-rate-type`}
                        className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium"
                        value={editForm.interest_rate_type}
                        onChange={(e) => setEditForm({ ...editForm, interest_rate_type: e.target.value })}
                      >
                        <option value="variable">{t("investments.variableRate")}</option>
                        <option value="fixed">{t("investments.fixedRate")}</option>
                        <option value="prime_linked">{t("investments.primeLinkedRate")}</option>
                      </select>
                    </div>
                  </div>
                  {editForm.interest_rate_type === "prime_linked" && !!currentRates?.prime && (
                    <p className="text-xs text-sky-400 font-medium">
                      {t("investments.currentPrimeHint", { prime: currentRates.prime })}
                    </p>
                  )}
                </>
              )}
              <div>
                <label htmlFor={`${fieldId}-notes`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.notes")}
                </label>
                <textarea
                  id={`${fieldId}-notes`}
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3 outline-none focus:border-[var(--primary)] transition-all font-medium resize-none"
                  rows={3}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setEditForm(EDIT_FORM_RESET)}
                className="flex-1 py-3 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
              >
                {t("common.cancel")}
              </button>
              <PendingButton
                pending={editMutation.isPending}
                disabled={!editForm.name}
                onClick={() =>
                  editMutation.mutate({
                    id: editForm.investmentId!,
                    data: buildInvestmentUpdatePayload(editForm),
                  })
                }
                className="flex-[2] py-3 bg-[var(--primary-solid)] rounded-xl text-white font-bold hover:opacity-90 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {editMutation.isPending ? t("investments.saving") : t("common.save")}
              </PendingButton>
            </div>
        </div>
      </Modal>

      {/* Add Modal */}
      <Modal
        isOpen={isAddOpen}
        onClose={closeAdd}
        title={t("investments.newInvestment")}
        titleIcon={<TrendingUp size={20} />}
        maxWidth="lg"
      >
        <div className="p-4 md:p-8 overflow-y-auto">
            {createMutation.isError && (
              <div className="mb-4 md:mb-6 p-3 md:p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm font-medium animate-in slide-in-from-top-2">
                {serverMessage(createMutation.error) ?? t("investments.failedToCreate")}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4 mb-4 md:mb-6">
              <div className="sm:col-span-2">
                <label htmlFor={`${fieldId}-investment-name`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.investmentName")}
                </label>
                <input
                  id={`${fieldId}-investment-name`}
                  type="text"
                  placeholder={t("investments.investmentNamePlaceholder")}
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium"
                  value={newInvestment.name}
                  onChange={(e) =>
                    setNewInvestment({ ...newInvestment, name: e.target.value })
                  }
                />
              </div>
              <div>
                <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("common.category")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-category`}
                  options={Object.keys(filteredCategories).map((cat) => ({ label: cat, value: cat }))}
                  value={newInvestment.category}
                  onChange={(val) =>
                    setNewInvestment({
                      ...newInvestment,
                      category: val,
                      tag: "",
                    })
                  }
                  placeholder={t("investments.selectCategory")}
                />
              </div>
              <div>
                <label id={`${fieldId}-tag-label`} htmlFor={`${fieldId}-tag`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("common.tag")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-tag`}
                  options={newInvestment.category && filteredCategories[newInvestment.category] ? filteredCategories[newInvestment.category].map((tag: string) => ({ label: tag, value: tag })) : []}
                  value={newInvestment.tag}
                  onChange={(val) =>
                    setNewInvestment({ ...newInvestment, tag: val })
                  }
                  placeholder={t("investments.selectTag")}
                  disabled={!newInvestment.category}
                  onCreateNew={async (name) => {
                    const { category } = newInvestment;
                    const formatted = await createTag(category, name);
                    // The rest of the form can change while the tag is saved.
                    setNewInvestment((form) =>
                      form.category === category ? { ...form, tag: formatted } : form,
                    );
                  }}
                />
              </div>
              <div>
                <label id={`${fieldId}-type-2-label`} htmlFor={`${fieldId}-type-2`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.type")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-type-2`}
                  options={INVESTMENT_TYPES.map(([value, key]) => ({
                    label: t(`investments.types.${key}`),
                    value,
                  }))}
                  value={newInvestment.type}
                  onChange={(val) =>
                    setNewInvestment(withInvestmentType(newInvestment, val))
                  }
                  placeholder={t("investments.selectType")}
                />
              </div>
              {KH_TYPES.has(newInvestment.type) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor={`${fieldId}-liquidity-date-2`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.liquidityDate")}
                    </label>
                    <input
                      id={`${fieldId}-liquidity-date-2`}
                      type="date"
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium"
                      value={newInvestment.liquidity_date}
                      onChange={(e) =>
                        setNewInvestment({ ...newInvestment, liquidity_date: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`${fieldId}-deposit-fee-2`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.depositFee")}
                    </label>
                    <input
                      id={`${fieldId}-deposit-fee-2`}
                      type="number"
                      step="0.01"
                      dir="ltr"
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium"
                      value={newInvestment.commission_deposit}
                      onChange={(e) =>
                        setNewInvestment({
                          ...newInvestment,
                          commission_deposit: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`${fieldId}-management-fee-2`} className="type-label block text-[var(--text-muted)] mb-2">
                      {t("investments.managementFee")}
                    </label>
                    <input
                      id={`${fieldId}-management-fee-2`}
                      type="number"
                      step="0.01"
                      dir="ltr"
                      className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium"
                      value={newInvestment.commission_management}
                      onChange={(e) =>
                        setNewInvestment({
                          ...newInvestment,
                          commission_management: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
              )}
              {RATE_TYPES.has(newInvestment.type) && (
              <>
              <div>
                <label id={`${fieldId}-rate-type-2-label`} htmlFor={`${fieldId}-rate-type-2`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.rateType")}
                </label>
                <SelectDropdown
                  id={`${fieldId}-rate-type-2`}
                  options={[
                    { label: t("investments.fixedRate"), value: "fixed" },
                    { label: t("investments.variableRate"), value: "variable" },
                    { label: t("investments.primeLinkedRate"), value: "prime_linked" },
                  ]}
                  value={newInvestment.interest_rate_type}
                  onChange={(interest_rate_type) =>
                    setNewInvestment({ ...newInvestment, interest_rate_type })
                  }
                />
              </div>
              {newInvestment.interest_rate_type === "prime_linked" ? (
                <div>
                  <label htmlFor={`${fieldId}-spread-vs-prime-2`} className="type-label block text-[var(--text-muted)] mb-2">
                    {t("investments.spreadVsPrime")}
                  </label>
                  <NumberInput
                    id={`${fieldId}-spread-vs-prime-2`}
                    step="0.1"
                    placeholder={t("investments.spreadPlaceholder")}
                    dir={newInvestment.rate_spread ? "ltr" : undefined}
                    className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium rtl:text-right"
                    value={newInvestment.rate_spread}
                    onValueChange={(rate_spread) => setNewInvestment({ ...newInvestment, rate_spread })}
                  />
                  {!!currentRates?.prime && (
                    <p className="mt-2 text-xs text-sky-400 font-medium">
                      {t("investments.currentPrimeHint", { prime: currentRates.prime })}
                    </p>
                  )}
                </div>
              ) : (
                <div>
                  <label htmlFor={`${fieldId}-int-rate`} className="type-label block text-[var(--text-muted)] mb-2">
                    {t("investments.intRate")}
                  </label>
                  <NumberInput
                    id={`${fieldId}-int-rate`}
                    step="0.1"
                    className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all font-medium"
                    value={newInvestment.interest_rate}
                    onValueChange={(interest_rate) => setNewInvestment({ ...newInvestment, interest_rate })}
                  />
                </div>
              )}
              </>
              )}
              <div className="sm:col-span-2">
                <label htmlFor={`${fieldId}-notes-2`} className="type-label block text-[var(--text-muted)] mb-2">
                  {t("investments.notes")}
                </label>
                <textarea
                  id={`${fieldId}-notes-2`}
                  className="w-full bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-xl px-4 py-3.5 outline-none focus:border-[var(--primary)] transition-all h-24 font-medium"
                  value={newInvestment.notes}
                  onChange={(e) =>
                    setNewInvestment({
                      ...newInvestment,
                      notes: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={closeAdd}
                className="flex-1 py-4 text-sm font-bold text-[var(--text-muted)] hover:text-white transition-colors"
              >
                {t("common.cancel")}
              </button>
              <PendingButton
                pending={createMutation.isPending}
                disabled={
                  !newInvestment.name ||
                  !newInvestment.category ||
                  !newInvestment.tag
                }
                onClick={() => createMutation.mutate(buildInvestmentPayload(newInvestment))}
                className="flex-[2] py-4 bg-[var(--primary-solid)] rounded-2xl text-white font-bold hover:bg-[var(--primary-solid-hover)] transition-all shadow-xl shadow-[var(--primary)]/20 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {createMutation.isPending ? t("investments.creating") : t("investments.createInvestment")}
              </PendingButton>
            </div>
        </div>
      </Modal>
    </div>
  );
}

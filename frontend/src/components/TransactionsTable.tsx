import React, { Fragment, useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Search,
  X,
  Split,
  Trash2,
  CheckCircle2,
  RefreshCw,
  Link2,
  Plus,
  Filter,
  ChevronUp,
  ChevronDown,
  Settings2,
  Pencil,
  Eraser,
  CalendarMinus,
  CalendarPlus,
  CalendarClock,
  StickyNote,
} from "lucide-react";
import { SplitTransactionModal } from "./modals/SplitTransactionModal";
import { LinkRefundModal } from "./modals/LinkRefundModal";
import { TransactionEditorModal } from "./modals/TransactionEditorModal";
import {
  transactionsApi,
  taggingApi,
  pendingRefundsApi,
  budgetMonthOverridesApi,
  type PendingRefund,
  type RefundLink,
  type BudgetMonthOverride,
} from "../services/api";
import { formatDate } from "../utils/dateFormatting";
import { humanizeProvider } from "../utils/textFormatting";
import { RowActionsMenu, ROW_MENU_ITEM } from "./transactions/RowActionsMenu";
import {
  DEFAULT_FILTERS,
  useTransactionFilters,
  type TransactionFilterState,
} from "../hooks/useTransactionFilters";
import { usePendingRows } from "../hooks/usePendingRows";
import { useScrollLock } from "../hooks/useScrollLock";
import { useBackToClose } from "../hooks/useBackToClose";
import { FilterPanel } from "./transactions/FilterPanel";
import { Pagination } from "./transactions/Pagination";
import { BulkActionsBar, type BulkEditData } from "./transactions/BulkActionsBar";
import { GoalLinkAction } from "./transactions/GoalLinkAction";
import { SplitPartBadge } from "./transactions/SplitPartBadge";
import { NoteLine } from "./transactions/TransactionNote";
import { TransactionNoteModal } from "./modals/TransactionNoteModal";
import { isSplitPart } from "../utils/splitParts";
import { useCategoryTagCreate } from "../hooks/useCategoryTagCreate";
import { useCategories } from "../hooks/useCategories";
import { useTaggingRules } from "../hooks/useTaggingRules";
import { useCashBalances } from "../hooks/useCashBalances";
import { useTranslation } from "react-i18next";
import { formatCurrency } from "../utils/numberFormatting";
import type { Transaction } from "../types/transaction";
import { useConfirm, useNotify } from "../context/DialogContext";
import { useEntryState } from "../hooks/useEntryState";
import { useQueryKeys } from "../hooks/useQueryKeys";
import {
  budgetRefresh,
  patchBudgetForDelete,
  patchBudgetForRetag,
  widenForCascade,
  type RetagEdit,
} from "./budget/budgetOptimistic";
import {
  REFUND_WRITE_PLAN,
  UNCHANGED_BY_ROW_WRITE,
  cancelPendingRefund,
  markPendingRefund,
  patchRefundLink,
  planMonthMove,
  type MonthMove,
  patchTransactionLists,
  removeFromTransactionLists,
} from "../writePlans";


export interface TransactionsTableProps {
  transactions: Transaction[];

  // Feature toggles
  showSelection?: boolean;
  showBulkActions?: boolean; // Show floating bulk tagging bar
  showActions?: boolean;
  showDelete?: boolean;
  showFilter?: boolean;

  // Split parents filter (controlled by parent due to API dependency)
  showSplitParentsFilter?: boolean;
  includeSplitParents?: boolean;
  onIncludeSplitParentsChange?: (value: boolean) => void;

  // "Without rule" filter: bank/credit-card rows no auto-tagging rule matches
  showWithoutRuleFilter?: boolean;

  // Pagination config
  rowsPerPage?: number;
  rowsPerPageOptions?: number[] | null;

  // Callbacks
  onTransactionUpdated?: () => void;
  onSelectionChange?: (ids: Set<string>) => void;
  onAddTransaction?: () => void;
  pendingRefundsMap?: Map<string, PendingRefund>;
  refundLinksMap?: Map<string, RefundLink[]>;

  // Monthly-budget month override (only set on the monthly budget page).
  // When budgetViewYear/budgetViewMonth are provided, per-row "move to
  // prev/next month" actions are shown.
  budgetMonthOverridesMap?: Map<string, BudgetMonthOverride>;
  budgetViewYear?: number;
  budgetViewMonth?: number;

  // External filter control
  onlyUntagged?: boolean;
  /** Seeds the description search — and re-seeds it whenever it changes. */
  searchText?: string;

  /** Names the list being shown; a different list opens on its first page. */
  listKey?: string;

  // Styling
  compact?: boolean;
}

type SortDirection = "asc" | "desc" | null;

interface SortConfig {
  key: string;
  direction: SortDirection;
}

const getTransactionId = (tx: Transaction): string => {
  return `${tx.source || "unknown"}_${tx.unique_id || tx.id || ""}`;
};

const getDescription = (tx: Transaction): string => {
  return tx.description || tx.desc || "";
};


interface SortHeaderProps {
  label: string;
  sortKey: string;
  align?: "left" | "right" | "center";
  width?: string;
  compact: boolean;
  sortConfig: SortConfig;
  onSort: (key: string) => void;
}

// Hoisted to module scope: defined inside the component body their identity
// changed every render, unmounting/remounting every header cell on each
// keystroke in the filter box.
function SortIcon({ columnKey, sortConfig }: { columnKey: string; sortConfig: SortConfig }) {
  if (sortConfig.key !== columnKey || !sortConfig.direction) {
    return (
      <ArrowUpDown
        size={14}
        className="ms-1 opacity-20 group-hover:opacity-50"
      />
    );
  }
  return sortConfig.direction === "asc" ? (
    <ArrowUp size={14} className="ms-1 text-[var(--primary)]" />
  ) : (
    <ArrowDown size={14} className="ms-1 text-[var(--primary)]" />
  );
}

function SortableHeader({
  label,
  sortKey,
  align = "left",
  width,
  compact,
  sortConfig,
  onSort,
}: SortHeaderProps) {
  return (
    <th
      onClick={() => onSort(sortKey)}
      style={{ width }}
      className={`px-4 ${compact ? "py-2" : "py-3"} text-sm font-medium text-[var(--text-muted)] cursor-pointer group hover:text-white transition-colors ${align === "right"
        ? "text-end"
        : align === "center"
          ? "text-center"
          : "text-start"
        }`}
    >
      <div
        className={`flex items-center ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start"}`}
      >
        <span className="truncate">{label}</span>
        <SortIcon columnKey={sortKey} sortConfig={sortConfig} />
      </div>
    </th>
  );
}

export const TransactionsTable: React.FC<TransactionsTableProps> = ({
  transactions,
  showSelection = false,
  showBulkActions = false,
  showActions = false,
  showDelete = false,
  showFilter = false,
  showSplitParentsFilter = false,
  includeSplitParents = false,
  onIncludeSplitParentsChange,
  showWithoutRuleFilter = false,
  rowsPerPage: initialRowsPerPage = 10,
  rowsPerPageOptions = null,
  onTransactionUpdated,
  onSelectionChange,
  onAddTransaction,
  pendingRefundsMap,
  refundLinksMap,
  budgetMonthOverridesMap,
  budgetViewYear,
  budgetViewMonth,
  onlyUntagged: onlyUntaggedProp,
  searchText,
  listKey = "",
  compact = false,
}) => {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const { createCategory, createTag } = useCategoryTagCreate();
  const confirm = useConfirm();
  const notify = useNotify();
  // State
  const [paging, setPaging] = useEntryState("table.page", { list: listKey, page: 1 });
  const setCurrentPage = (page: number) => setPaging({ list: listKey, page });
  const [rowsPerPage, setRowsPerPage] = useEntryState("table.rowsPerPage", initialRowsPerPage);
  const [sortConfig, setSortConfig] = useEntryState<SortConfig>("table.sort", {
    key: "date",
    direction: "desc",
  });

  // Column visibility
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(
    () => new Set(["date", "account", "description", "category", "amount"])
  );
  const [columnDropdownOpen, setColumnDropdownOpen] = useState(false);
  const columnDropdownRef = useRef<HTMLDivElement>(null);

  // Category icons
  const { data: categoryIcons } = useQuery({
    queryKey: qk.tagging.icons(),
    queryFn: () => taggingApi.getIcons().then((res) => res.data),
  });

  // Close column dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        columnDropdownRef.current &&
        !columnDropdownRef.current.contains(event.target as Node)
      ) {
        setColumnDropdownOpen(false);
      }
    };
    if (columnDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [columnDropdownOpen]);

  const toggleColumn = (column: string) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(column)) {
        next.delete(column);
      } else {
        next.add(column);
      }
      return next;
    });
  };
  const { data: taggingRules } = useTaggingRules({ enabled: showWithoutRuleFilter });
  const {
    filters,
    options: filterOptions,
    activeFilterCount,
    filteredTransactions,
    updateFilters: applyFilters,
    resetFilters: clearFilters,
  } = useTransactionFilters(
    transactions,
    showWithoutRuleFilter ? taggingRules : undefined,
    useEntryState("table.filters", DEFAULT_FILTERS),
  );
  // A changed filter starts at the first page. A background refresh of the
  // rows does not: it used to, and threw the reader off the page they were on.
  const updateFilters = (updates: Partial<TransactionFilterState>) => {
    applyFilters(updates);
    setCurrentPage(1);
  };
  const resetFilters = () => {
    clearFilters();
    setCurrentPage(1);
  };

  // The host's filter and search are applied when they change, not on every
  // mount: a refresh must not undo what the user filtered by since.
  const [applied, setApplied] = useEntryState<{ untagged?: boolean; search: string } | null>(
    "table.applied",
    null,
  );
  const wantedSearch = searchText ?? "";
  if (!applied || applied.untagged !== onlyUntaggedProp || applied.search !== wantedSearch) {
    setApplied({ untagged: onlyUntaggedProp, search: wantedSearch });
    const updates: Partial<TransactionFilterState> = {};
    if (onlyUntaggedProp !== undefined && applied?.untagged !== onlyUntaggedProp) {
      updates.onlyUntagged = onlyUntaggedProp;
    }
    if (wantedSearch && applied?.search !== wantedSearch) updates.filterText = wantedSearch;
    if (Object.keys(updates).length > 0) updateFilters(updates);
  }
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Modal state
  const [splittingTransaction, setSplittingTransaction] =
    useState<Transaction | null>(null);
  const [linkingTransaction, setLinkingTransaction] =
    useState<Transaction | null>(null);
  const [deletingTransaction, setDeletingTransaction] =
    useState<Transaction | null>(null);
  useScrollLock(!!deletingTransaction);
  useBackToClose(!!deletingTransaction, () => setDeletingTransaction(null));
  const [editingTransaction, setEditingTransaction] =
    useState<Transaction | null>(null);
  const [notingTransaction, setNotingTransaction] = useState<Transaction | null>(null);

  // Bulk actions state
  const [bulkEditData, setBulkEditData] = useState<BulkEditData>({
    date: "",
    description: "",
    amount: "",
    account_name: "",
    category: "",
    tag: "",
  });
  const [amountType, setAmountType] = useState<"expense" | "income">("expense");

  const { data: categories } = useCategories({ enabled: showBulkActions });
  const { data: cashBalances = [] } = useCashBalances({ enabled: showBulkActions });

  /**
   * Show a category/tag write everywhere it is cached — the budget months and
   * the transaction lists — before the request goes out.
   */
  const patchRetag = useCallback(
    (edits: RetagEdit[]) => {
      const budget = patchBudgetForRetag(queryClient, edits);
      const restoreLists = patchTransactionLists(queryClient, edits);
      return {
        refresh: budget.refresh,
        restore: () => {
          budget.restore();
          restoreLists();
        },
      };
    },
    [queryClient],
  );

  /** A delete takes its rows off every list now; the refresh brings back any that failed. */
  const deletePlan = useCallback(
    (rows: Transaction[]) => {
      const restoreLists = removeFromTransactionLists(queryClient, rows);
      const budget = patchBudgetForDelete(queryClient, rows);
      return {
        restore: () => {
          restoreLists();
          budget.restore();
        },
        refresh: budgetRefresh(queryClient, budget, UNCHANGED_BY_ROW_WRITE),
      };
    },
    [queryClient],
  );

  // Bulk tag mutation
  const bulkTagMutation = useMutation({
    mutationFn: (data: Parameters<typeof transactionsApi.bulkTag>[0]) => transactionsApi.bulkTag(data),
    // A plain retag moves the row now and returns the refresh plan the
    // mutation cache follows: the touched months first, nothing the write
    // cannot change. A manual row's new date or amount moves it between
    // months or changes its cost, which only the server can place — no
    // patch and no plan, so everything refreshes.
    onMutate: (data) =>
      data.date || data.amount !== undefined
        ? undefined
        : patchRetag(
            data.transaction_ids.map((id) => ({
              source: data.source,
              unique_id: id,
              category: data.category,
              tag: data.tag,
            })),
          ),
    onError: (_error, _data, context) => context?.restore(),
    // No invalidation here: the mutation cache refreshes after the write.
    // Firing it again from here would start every read at once and put the
    // month back in the queue.
    onSuccess: (res, _data, context) => {
      widenForCascade(context?.refresh, res.data.refunds_retagged);
      setSelectedIds(new Set());
      setBulkEditData({ date: "", description: "", amount: "", account_name: "", category: "", tag: "" });
      onTransactionUpdated?.();
    },
  });

  // Pending refund mutation
  // Each of these fires from a row, so their pending state is tracked per
  // row: a write on one transaction must not disable the buttons on the
  // rest of the table. See `usePendingRows`.
  const markingRefund = usePendingRows();
  const cancellingRefund = usePendingRows<number>();
  const unlinkingRefund = usePendingRows<number>();
  const clearingTagging = usePendingRows();

  const markPendingMutation = useMutation({
    mutationFn: (tx: Transaction) =>
      pendingRefundsApi.create({
        source_type: "transaction",
        source_id: tx.unique_id || "",
        source_table: tx.source || "unknown",
        expected_amount: Math.abs(tx.amount),
      }),
    onMutate: (tx) => {
      markingRefund.begin(getTransactionId(tx));
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: markPendingRefund(queryClient, qk.pendingRefunds.all(), tx, Math.abs(tx.amount)),
      };
    },
    onSettled: (_data, _error, tx) => markingRefund.end(getTransactionId(tx)),
    onError: (_error, _tx, context) => context?.restore(),
    onSuccess: () => onTransactionUpdated?.(),
  });

  const cancelPendingMutation = useMutation({
    mutationFn: (pendingId: number) => pendingRefundsApi.cancel(pendingId),
    onMutate: (pendingId) => {
      cancellingRefund.begin(pendingId);
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: cancelPendingRefund(queryClient, qk.pendingRefunds.all(), pendingId),
      };
    },
    onSettled: (_data, _error, pendingId) => cancellingRefund.end(pendingId),
    onError: (_error, _pendingId, context) => context?.restore(),
    onSuccess: () => onTransactionUpdated?.(),
  });

  const unlinkRefundMutation = useMutation({
    mutationFn: (linkId: number) => pendingRefundsApi.unlinkRefund(linkId),
    onMutate: (linkId) => {
      unlinkingRefund.begin(linkId);
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: patchRefundLink(queryClient, qk.pendingRefunds.all(), { unlink: linkId }),
      };
    },
    onSettled: (_data, _error, linkId) => unlinkingRefund.end(linkId),
    onError: (_error, _linkId, context) => context?.restore(),
    onSuccess: () => onTransactionUpdated?.(),
  });

  // Monthly-budget month override mutation. Moves a transaction one month
  // prior/next for budget bucketing only (backend caps movement at +/-1 and
  // removes the override when the target equals the real month).
  // The badge moves at once; see `planMonthMove` for what is refreshed.
  const monthOverrideMutation = useMutation({
    mutationFn: ({ tx, year, month }: MonthMove) =>
      budgetMonthOverridesApi.set({
        source_type: "transaction",
        source_id: tx.unique_id || "",
        source_table: tx.source || "unknown",
        override_year: year,
        override_month: month,
      }),
    onMutate: (move) => planMonthMove(queryClient, qk.budget.monthOverrides(), move),
    onError: (_error, _vars, context) => context?.restore(),
    onSuccess: () => onTransactionUpdated?.(),
  });

  const clearCategoryTagMutation = useMutation({
    mutationFn: ({ uniqueId, source }: { uniqueId: string; source: string }) =>
      transactionsApi.update(uniqueId, { source, category: "", tag: "" }),
    onMutate: ({ uniqueId, source }) => {
      clearingTagging.begin(`${source || "unknown"}_${uniqueId}`);
      return patchRetag([{ source, unique_id: uniqueId, category: "", tag: "" }]);
    },
    onError: (_error, _vars, context) => context?.restore(),
    onSuccess: (res, _vars, context) =>
      widenForCascade(context?.refresh, res.data.refunds_retagged),
    onSettled: (_data, _error, { uniqueId, source }) =>
      clearingTagging.end(`${source || "unknown"}_${uniqueId}`),
    // No per-mutation onSuccess: the global MutationCache.onSuccess in
    // queryClient.ts already runs a debounced invalidateQueries 200ms after
    // success. Per frontend_components.md ("Don't fan out invalidation in
    // mutation hot paths"), do not add another.
  });

  const bulkClearMutation = useMutation({
    mutationFn: async (groupsBySource: Record<string, (string | number)[]>) => {
      // Fire one bulkTag request per source group; let all settle so a
      // single failing source doesn't abort the others.
      const results = await Promise.allSettled(
        Object.entries(groupsBySource).map(([source, ids]) =>
          transactionsApi.bulkTag({
            transaction_ids: ids,
            source,
            category: "",
            tag: "",
          }),
        ),
      );
      const failed = results.filter((r) => r.status === "rejected");
      if (failed.length > 0) {
        throw new Error(`${failed.length} of ${results.length} clear requests failed`);
      }
      return results.reduce(
        (sum, r) => sum + (r.status === "fulfilled" ? (r.value.data.refunds_retagged ?? 0) : 0),
        0,
      );
    },
    onMutate: (groupsBySource) =>
      patchRetag(
        Object.entries(groupsBySource).flatMap(([source, ids]) =>
          ids.map((id): RetagEdit => ({ source, unique_id: id, category: "", tag: "" })),
        ),
      ),
    // Some sources may have landed; the sweep that follows re-reads the truth.
    onError: (_error, _groups, context) => context?.restore(),
    onSuccess: (refundsRetagged, _groups, context) =>
      widenForCascade(context?.refresh, refundsRetagged),
  });

  const deleteMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (tx: Transaction) =>
      transactionsApi.delete(tx.unique_id || "", tx.source || ""),
    onMutate: (tx) => deletePlan([tx]),
    onError: (_error, _tx, context) => context?.restore(),
  });

  const bulkDeleteMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: async (txs: Transaction[]) => {
      // Let all deletes settle so one failure doesn't abort the rest, and
      // resolve (not reject) on partial failure so the global
      // MutationCache.onSuccess invalidator still refreshes the rows that
      // WERE deleted. The caller reads failedCount to surface the error.
      const results = await Promise.allSettled(
        txs.map((tx) =>
          transactionsApi.delete(tx.unique_id || "", tx.source || ""),
        ),
      );
      return {
        failedCount: results.filter((r) => r.status === "rejected").length,
        total: results.length,
      };
    },
    // A row whose delete failed comes back with the refresh that follows.
    onMutate: (txs) => deletePlan(txs),
    onError: (_error, _txs, context) => context?.restore(),
  });

  // Sync selection with parent
  useEffect(() => {
    onSelectionChange?.(selectedIds);
  }, [selectedIds, onSelectionChange]);

  // Reset bulk edit data when selection clears
  useEffect(() => {
    if (selectedIds.size === 0) {
      setBulkEditData({ date: "", description: "", amount: "", account_name: "", category: "", tag: "" });
      setAmountType("expense");
    }
  }, [selectedIds]);

  // Sort transactions
  const sortedTransactions = useMemo(() => {
    if (!sortConfig.key || !sortConfig.direction) return filteredTransactions;

    return [...filteredTransactions].sort((a, b) => {
      let aVal: string | number;
      let bVal: string | number;

      switch (sortConfig.key) {
        case "date":
          aVal = new Date(a.date).getTime();
          bVal = new Date(b.date).getTime();
          break;
        case "account":
        case "account_name":
          aVal = `${a.provider || ""} ${a.account_name || ""}`.toLowerCase();
          bVal = `${b.provider || ""} ${b.account_name || ""}`.toLowerCase();
          break;
        case "desc":
        case "description":
          aVal = getDescription(a).toLowerCase();
          bVal = getDescription(b).toLowerCase();
          break;
        case "category":
          aVal = `${a.category || ""} ${a.tag || ""}`.toLowerCase();
          bVal = `${b.category || ""} ${b.tag || ""}`.toLowerCase();
          break;
        case "amount":
          aVal = Math.abs(a.amount);
          bVal = Math.abs(b.amount);
          break;
        default:
          aVal = ((a as unknown as Record<string, unknown>)[sortConfig.key] ?? "") as string | number;
          bVal = ((b as unknown as Record<string, unknown>)[sortConfig.key] ?? "") as string | number;
      }

      if (aVal === bVal) return 0;
      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      const comparison = aVal < bVal ? -1 : 1;
      return sortConfig.direction === "asc" ? comparison : -comparison;
    });
  }, [filteredTransactions, sortConfig]);

  // Pagination
  const totalPages = Math.ceil(sortedTransactions.length / rowsPerPage);
  // Clamped: deleting the last row of the last page steps back a page.
  const currentPage = Math.min(
    paging.list === listKey ? paging.page : 1,
    Math.max(1, totalPages),
  );
  const paginatedTransactions = useMemo(() => {
    const startIndex = (currentPage - 1) * rowsPerPage;
    return sortedTransactions.slice(startIndex, startIndex + rowsPerPage);
  }, [sortedTransactions, currentPage, rowsPerPage]);

  const startRow = (currentPage - 1) * rowsPerPage + 1;
  const endRow = Math.min(currentPage * rowsPerPage, sortedTransactions.length);

  // Handlers
  const handleSort = (key: string) => {
    let direction: SortDirection = "asc";
    if (sortConfig.key === key) {
      if (sortConfig.direction === "asc") direction = "desc";
      else if (sortConfig.direction === "desc") direction = null;
    }
    setSortConfig({ key, direction });
  };

  const toggleSelection = (id: string) => {
    const newSelection = new Set(selectedIds);
    if (newSelection.has(id)) {
      newSelection.delete(id);
    } else {
      newSelection.add(id);
    }
    setSelectedIds(newSelection);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size > 0) {
      setSelectedIds(new Set());
    } else {
      const allIds = paginatedTransactions.map((tx) => getTransactionId(tx));
      setSelectedIds(new Set(allIds));
    }
  };

  const isAllSelected = useMemo(() => {
    if (paginatedTransactions.length === 0) return false;
    return paginatedTransactions.every((tx) =>
      selectedIds.has(getTransactionId(tx)),
    );
  }, [paginatedTransactions, selectedIds]);

  const allSelectedAreCash = useMemo(() => {
    if (selectedIds.size === 0) return false;
    return transactions
      .filter((tx) => selectedIds.has(getTransactionId(tx)))
      .every((tx) => tx.source?.includes("cash"));
  }, [transactions, selectedIds]);

  const allSelectedAreManual = useMemo(() => {
    if (selectedIds.size === 0) return false;
    return transactions
      .filter((tx) => selectedIds.has(getTransactionId(tx)))
      .every((tx) => tx.source?.includes("cash") || tx.source?.includes("manual_investment"));
  }, [transactions, selectedIds]);

  const selectedTransactions = useMemo(
    () => transactions.filter((tx) => selectedIds.has(getTransactionId(tx))),
    [transactions, selectedIds],
  );

  const handleDelete = (tx: Transaction) => {
    setDeletingTransaction(tx);
  };

  const confirmDelete = async () => {
    if (!deletingTransaction) return;
    try {
      await deleteMutation.mutateAsync(deletingTransaction);
      onTransactionUpdated?.();
    } catch {
      notify.error(t("transactions.failedDelete"));
    } finally {
      setDeletingTransaction(null);
    }
  };

  const handleModalSuccess = () => {
    setSplittingTransaction(null);
    onTransactionUpdated?.();
  };

  // Bulk edit handler
  const handleBulkApply = () => {
    const selectedTxs = transactions.filter((tx) =>
      selectedIds.has(getTransactionId(tx)),
    );
    const bySource = selectedTxs.reduce(
      (acc: Record<string, (string | number)[]>, tx) => {
        const source = tx.source || "unknown";
        if (!acc[source]) acc[source] = [];
        acc[source].push(tx.unique_id || tx.id || 0);
        return acc;
      },
      {},
    );

    Object.entries(bySource).forEach(([source, ids]) => {
      const isManualSource =
        source.includes("cash") || source.includes("manual_investment");
      const payload: Parameters<typeof transactionsApi.bulkTag>[0] = {
        transaction_ids: ids,
        source,
      };
      if (bulkEditData.category) payload.category = bulkEditData.category;
      if (bulkEditData.tag) payload.tag = bulkEditData.tag;
      if (isManualSource) {
        if (bulkEditData.date) payload.date = bulkEditData.date;
        if (bulkEditData.description) payload.description = bulkEditData.description;
        if (bulkEditData.amount) {
          const absAmount = Math.abs(parseFloat(bulkEditData.amount));
          payload.amount = amountType === "expense" ? -absAmount : absAmount;
        }
        if (bulkEditData.account_name) payload.account_name = bulkEditData.account_name;
      }
      bulkTagMutation.mutate(payload);
    });
  };

  const handleBulkDelete = async () => {
    const ok = await confirm({
      title: t("common.deleteTitle"),
      message: t("transactions.bulkDeleteOnlyManual", { count: selectedIds.size }),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (!ok) return;
    const selectedTxs = transactions.filter((tx) =>
      selectedIds.has(getTransactionId(tx)),
    );
    const manualTxs = selectedTxs.filter(
      (tx) =>
        tx.source?.includes("cash") || tx.source?.includes("manual_investment"),
    );

    try {
      const { failedCount } = await bulkDeleteMutation.mutateAsync(manualTxs);
      if (failedCount > 0) {
        notify.error(t("transactions.bulkDeletePartialFailure"));
      }
      setSelectedIds(new Set());
      onTransactionUpdated?.();
    } catch {
      notify.error(t("transactions.bulkDeletePartialFailure"));
    }
  };

  const handleBulkClearCategoryTag = async () => {
    const ok = await confirm({
      title: t("transactions.clearConfirm.title"),
      message: t("transactions.clearConfirm.message", { count: selectedIds.size }),
      confirmLabel: t("transactions.clearConfirm.confirm"),
      isDestructive: true,
    });
    if (!ok) return;
    const selectedTxs = transactions.filter((tx) =>
      selectedIds.has(getTransactionId(tx)),
    );
    const groupsBySource = selectedTxs.reduce(
      (acc: Record<string, (string | number)[]>, tx) => {
        const source = tx.source || "unknown";
        if (!acc[source]) acc[source] = [];
        acc[source].push(tx.unique_id || tx.id || 0);
        return acc;
      },
      {},
    );
    bulkClearMutation.mutate(groupsBySource);
  };

  // Sort icon component
  // Calculate column count for empty state
  const columnCount = visibleColumns.size + (showSelection ? 1 : 0) + (showActions ? 1 : 0);
  // A row's note line starts under the description and runs to the row's end.
  const noteColSpan = columnCount - (showSelection ? 1 : 0) - (visibleColumns.has("date") ? 1 : 0);


  return (
    <>

      {/* Filter Bar */}
      {showFilter && (
        <div className="mb-3 space-y-3">
          {/* Controls row — single line */}
          <div className="flex flex-wrap items-center gap-2 md:gap-3">
            <button
              type="button"
              onClick={() => setFiltersOpen(!filtersOpen)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors shrink-0 ${
                filtersOpen || activeFilterCount > 0
                  ? "bg-[var(--primary)]/10 border-[var(--primary)]/30 text-[var(--primary)]"
                  : "bg-[var(--surface-base)] border-[var(--surface-light)] text-[var(--text-muted)] hover:border-[var(--primary)]/50"
              }`}
            >
              <Filter size={14} />
              {t("transactions.filters.title")}
              {activeFilterCount > 0 && (
                <span className="ms-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[var(--primary)] text-white leading-none">
                  {activeFilterCount}
                </span>
              )}
              {filtersOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
            <div className="relative flex-1 min-w-[120px]">
              <Search
                size={14}
                className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                type="text"
                value={filters.filterText}
                onChange={(e) => updateFilters({ filterText: e.target.value })}
                placeholder={t("transactions.filters.search")}
                aria-label={t("transactions.filters.search")}
                className="w-full ps-8 pe-8 py-1.5 text-sm bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--primary)] focus:border-[var(--primary)] text-[var(--text-default)] placeholder:text-[var(--text-muted)]"
              />
              {filters.filterText && (
                <button
                  onClick={() => updateFilters({ filterText: "" })}
                  aria-label={t("common.close")}
                  className="absolute end-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--text-muted)] hover:text-[var(--text-default)] transition-colors"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="relative" ref={columnDropdownRef}>
              <button
                type="button"
                onClick={() => setColumnDropdownOpen(!columnDropdownOpen)}
                className={`flex items-center gap-1 px-2 py-1.5 text-xs rounded-lg border transition-colors shrink-0 ${
                  columnDropdownOpen
                    ? "bg-[var(--primary)]/10 border-[var(--primary)]/30 text-[var(--primary)]"
                    : "bg-[var(--surface-base)] border-[var(--surface-light)] text-[var(--text-muted)] hover:border-[var(--primary)]/50"
                }`}
                title={t("tooltips.toggleColumns")}
              >
                <Settings2 size={14} />
              </button>
              {columnDropdownOpen && (
                <div className="absolute top-full end-0 mt-1 bg-[var(--surface)] border border-[var(--surface-light)] rounded-lg shadow-xl z-30 py-1 min-w-[160px]">
                  {[
                    { key: "date", label: t("transactions.table.date") },
                    { key: "description", label: t("transactions.table.description") },
                    { key: "category", label: t("transactions.table.category") },
                    { key: "amount", label: t("transactions.table.amount") },
                    { key: "account", label: t("transactions.table.account") },
                  ].map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex items-center gap-2 px-3 py-1.5 text-xs text-[var(--text-default)] hover:bg-[var(--surface-light)] cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={visibleColumns.has(key)}
                        onChange={() => toggleColumn(key)}
                        className="w-3 h-3 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </div>
            {/* The whole pill is the label, so the tap target is the pill
                rather than the 12px checkbox inside it. */}
            <label
              htmlFor="table-untagged-only"
              className="flex items-center gap-2 px-3 py-1.5 bg-[var(--surface-light)]/20 rounded-lg border border-[var(--surface-light)] cursor-pointer select-none"
            >
              <span className="text-xs font-medium text-[var(--text-muted)] whitespace-nowrap">
                {t("transactions.filters.onlyUntagged")}
              </span>
              <input
                id="table-untagged-only"
                type="checkbox"
                checked={filters.onlyUntagged}
                onChange={(e) => updateFilters({ onlyUntagged: e.target.checked })}
                className="w-3 h-3 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
              />
            </label>
            {showWithoutRuleFilter && (
              <label
                htmlFor="table-without-rule"
                title={t("transactions.filters.withoutRuleHint")}
                className={`flex items-center gap-2 px-3 py-1.5 bg-[var(--surface-light)]/20 rounded-lg border border-[var(--surface-light)] select-none ${
                  taggingRules ? "cursor-pointer" : "opacity-40 cursor-not-allowed"
                }`}
              >
                <span className="text-xs font-medium text-[var(--text-muted)] whitespace-nowrap">
                  {t("transactions.filters.withoutRule")}
                </span>
                <input
                  id="table-without-rule"
                  type="checkbox"
                  checked={filters.onlyWithoutRule}
                  disabled={!taggingRules}
                  onChange={(e) => updateFilters({ onlyWithoutRule: e.target.checked })}
                  className="w-3 h-3 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
            )}
            {showSplitParentsFilter && (
              <label
                htmlFor="table-split-parents"
                className="flex items-center gap-2 px-3 py-1.5 bg-[var(--surface-light)]/20 rounded-lg border border-[var(--surface-light)] cursor-pointer select-none"
              >
                <span className="text-xs font-medium text-[var(--text-muted)] whitespace-nowrap">
                  {t("transactions.filters.showSplitParents")}
                </span>
                <input
                  id="table-split-parents"
                  type="checkbox"
                  checked={includeSplitParents}
                  onChange={(e) => onIncludeSplitParentsChange?.(e.target.checked)}
                  className="w-3 h-3 rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
                />
              </label>
            )}
            {onAddTransaction && (
              <button
                onClick={onAddTransaction}
                className="flex items-center gap-2 px-3 py-1.5 bg-[var(--primary)] text-white rounded-lg hover:bg-[var(--primary-hover)] transition-colors text-xs font-medium shrink-0"
              >
                <Plus size={14} />
                <span>{t("transactions.addTransaction")}</span>
              </button>
            )}
            {(filters.filterText || activeFilterCount > 0) && (
              <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">
                {filteredTransactions.length} {t("transactions.pagination.of")} {transactions.length}{" "}
                {t("transactions.title").toLowerCase()}
              </span>
            )}
          </div>
          {filtersOpen && (
            <FilterPanel
              filters={filters}
              options={filterOptions}
              onFilterChange={updateFilters}
              onReset={resetFilters}
              activeFilterCount={activeFilterCount}
              compact={compact}
            />
          )}
        </div>
      )}

      {/* Table — the rounded border lives on the wrapper so it clips the
          scroller's scrollbar; a scroll container cannot round its own. */}
      <div className="rounded-lg border border-[var(--surface-light)] overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[1030px] text-sm text-start table-fixed">
          <thead className="bg-[var(--surface-light)] text-[var(--text-muted)] font-medium">
            <tr>
              {showSelection && (
                <th
                  className={`px-4 ${compact ? "py-2" : "py-3"} text-center hidden md:table-cell`}
                  style={{ width: "50px" }}
                >
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
                  />
                </th>
              )}
              {visibleColumns.has("date") && (
                <SortableHeader compact={compact} sortConfig={sortConfig} onSort={handleSort} label={t("transactions.table.date")} sortKey="date" align="center" width="120px" />
              )}
              {visibleColumns.has("description") && (
                <SortableHeader compact={compact} sortConfig={sortConfig} onSort={handleSort} label={t("transactions.table.description")} sortKey="desc" align="center" width="150px" />
              )}
              {visibleColumns.has("category") && (
                <SortableHeader
                  compact={compact}
                  sortConfig={sortConfig}
                  onSort={handleSort}
                  label={t("transactions.table.category")}
                  sortKey="category"
                  align="center"
                  width="180px"
                />
              )}
              {visibleColumns.has("amount") && (
                <SortableHeader
                  compact={compact}
                  sortConfig={sortConfig}
                  onSort={handleSort}
                  label={t("transactions.table.amount")}
                  sortKey="amount"
                  align="center"
                  width="120px"
                />
              )}
              {visibleColumns.has("account") && (
                <SortableHeader compact={compact} sortConfig={sortConfig} onSort={handleSort} label={t("transactions.table.account")} sortKey="account" align="center" width="180px" />
              )}
              {showActions && (
                // The table is `table-fixed`, so this width IS the column, not
                // a hint — wider content paints past the cell and gets clipped
                // by the scroll container (the 130px this used to be cut the
                // last icon off mid-glyph). Seven actions can coexist on one
                // row: edit, clear and split always, plus up to two
                // refund-state buttons, the budget-page month move, and delete
                // on a manual row. Each is 26px (p-1.5 around a 14px icon —
                // already the minimum touch target, so they must not shrink to
                // fit): 7 × 26 + 6 × 4 gap = 206, + the cell's px-2 = 222.
                // Measure the BUTTONS, not the flex row: it is `justify-center`
                // and so always reports the full cell width, which makes an
                // overflowing cell look like a perfectly full one.
                <th
                  className={`px-2 ${compact ? "py-2" : "py-3"} text-center text-sm font-medium text-[var(--text-muted)]`}
                  style={{ width: "224px" }}
                >
                  {t("common.actions")}
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--surface-light)] bg-[var(--surface-base)]">
            {paginatedTransactions.map((tx, idx) => {
              const id = getTransactionId(tx);
              const isSelected = selectedIds.has(id);
              const isManual =
                tx.source?.includes("cash") ||
                tx.source?.includes("manual_investment");

              return (
                <Fragment key={id || idx}>
                <tr
                  data-testid={`transaction-row-${id || idx}`}
                  className={`peer hover:bg-[var(--surface-light)]/50 transition-colors ${tx.note ? "border-b-0 has-[+tr:hover]:bg-[var(--surface-light)]/50" : ""} ${isSelected ? "bg-[var(--primary)]/5" : ""} ${showSelection ? "cursor-pointer" : ""}`}
                  onClick={(e) => {
                    if (!showSelection) return;
                    const target = e.target as HTMLElement;
                    if (target.closest("input, button, a, select")) return;
                    toggleSelection(id);
                  }}
                >
                  {showSelection && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} text-center hidden md:table-cell`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelection(id)}
                        className="rounded border-slate-700 bg-slate-800 text-blue-500 focus:ring-blue-500 cursor-pointer"
                      />
                    </td>
                  )}
                  {visibleColumns.has("date") && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} whitespace-nowrap text-center text-[var(--text-muted)]`}
                    >
                      {formatDate(tx.date)}
                    </td>
                  )}
                  {visibleColumns.has("description") && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} text-center text-[var(--text-default)] font-medium overflow-hidden`}
                    >
                      <div className="truncate" dir="auto" title={getDescription(tx)}>
                        {getDescription(tx)}
                      </div>
                    </td>
                  )}
                  {visibleColumns.has("category") && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} text-center text-[var(--text-muted)] overflow-hidden`}
                    >
                      <div className="inline-flex items-center gap-1 max-w-full">
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--surface-light)] text-xs whitespace-nowrap max-w-full overflow-hidden"
                          title={`${tx.category || "-"}${tx.tag ? ` / ${tx.tag}` : ""}`}
                        >
                          {categoryIcons?.[tx.category as string] && <span className="shrink-0">{categoryIcons[tx.category as string]}</span>}
                          <span className="truncate" dir="auto">
                            {tx.category || "-"}
                            {tx.tag && <span className="text-[var(--text-muted)]"> / {tx.tag}</span>}
                          </span>
                        </span>
                        {isSplitPart(tx) && <SplitPartBadge transaction={tx} transactions={transactions} />}
                      </div>
                    </td>
                  )}
                  {visibleColumns.has("amount") && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} text-center font-bold whitespace-nowrap ${tx.amount > 0 ? "text-emerald-500" : "text-red-500"}`}
                      dir="ltr"
                    >
                      {formatCurrency(tx.amount, 2)}
                      {tx.net_amount != null && (
                        <div
                          className="text-[10px] font-normal text-[var(--text-muted)]"
                          dir="auto"
                          data-testid="tx-net-amount"
                        >
                          {tx.amount > 0
                            ? t("transactions.table.refundNetted")
                            : t("transactions.table.afterRefunds", {
                                amount: formatCurrency(tx.net_amount, 2),
                              })}
                        </div>
                      )}
                    </td>
                  )}
                  {visibleColumns.has("account") && (
                    <td
                      className={`px-4 ${compact ? "py-2" : "py-3"} overflow-hidden text-center`}
                      title={`${tx.provider ? humanizeProvider(tx.provider) : "Manual"} - ${tx.account_name}${tx.source === "credit_card_transactions" && tx.account_number ? ` (${tx.account_number.slice(-4)})` : ""}`}
                    >
                      <div className="flex flex-col items-center min-w-0">
                        <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-tight leading-none mb-1 truncate" dir="auto">
                          {tx.provider
                            ? humanizeProvider(tx.provider)
                            : tx.source?.includes("cash") ? "Cash" : "Manual"}
                        </span>
                        <span className="truncate font-medium text-[var(--text-default)]" dir="auto">
                          {tx.account_name}
                          {tx.source === "credit_card_transactions" && tx.account_number && (
                            <span className="text-[var(--text-muted)] ms-1">
                              ({tx.account_number.slice(-4)})
                            </span>
                          )}
                        </span>
                      </div>
                    </td>
                  )}
                  {showActions && (
                    <td className={`px-2 ${compact ? "py-2" : "py-3"}`}>
                      <div className="flex items-center justify-center gap-1">
                        <button
                          className="p-1.5 rounded-md hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-colors"
                          title={t("tooltips.editTransaction")}
                          aria-label={t("tooltips.editTransaction")}
                          onClick={() => setEditingTransaction(tx)}
                        >
                          <Pencil size={14} />
                        </button>
                        {/* Pending refund actions */}
                        {tx.amount < 0 &&
                          (() => {
                            const pending = pendingRefundsMap?.get(
                              getTransactionId(tx),
                            );

                            if (pending) {
                              if (pending.status === "resolved") {
                                return (
                                  <button
                                    className="p-1.5 rounded-md bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 transition-colors"
                                    title={t("tooltips.refundResolved")}
                                    onClick={async () => {
                                      const ok = await confirm({
                                        title: t("tooltips.refundResolved"),
                                        message: t("transactions.confirmRemoveResolvedRefund"),
                                        confirmLabel: t("common.remove"),
                                        isDestructive: true,
                                      });
                                      if (ok) cancelPendingMutation.mutate(pending.id);
                                    }}
                                    disabled={cancellingRefund.isPending(pending.id)}
                                  >
                                    <CheckCircle2 size={14} />
                                  </button>
                                );
                              }
                              if (pending.status === "partial") {
                                return (
                                  <button
                                    className="p-1.5 rounded-md bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 transition-colors"
                                    title={`${t("transactions.refunds.partiallyRefunded")} (${formatCurrency(pending.total_refunded || 0)} / ${formatCurrency(pending.expected_amount)}) - ${t("transactions.refunds.clickToCancel")}`}
                                    onClick={async () => {
                                      const ok = await confirm({
                                        title: t("transactions.refunds.partiallyRefunded"),
                                        message: t("transactions.confirmRemovePartialRefund"),
                                        confirmLabel: t("common.remove"),
                                        isDestructive: true,
                                      });
                                      if (ok) cancelPendingMutation.mutate(pending.id);
                                    }}
                                    disabled={cancellingRefund.isPending(pending.id)}
                                  >
                                    <RefreshCw size={14} />
                                  </button>
                                );
                              }
                              return (
                                <button
                                  className="p-1.5 rounded-md bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 transition-colors"
                                  title={t("tooltips.cancelPendingRefund")}
                                  onClick={async () => {
                                    const ok = await confirm({
                                      title: t("tooltips.cancelPendingRefund"),
                                      message: t("transactions.confirmRemoveRefundRequest"),
                                      confirmLabel: t("common.remove"),
                                      isDestructive: true,
                                    });
                                    if (ok) cancelPendingMutation.mutate(pending.id);
                                  }}
                                  disabled={cancellingRefund.isPending(pending.id)}
                                >
                                  <RefreshCw
                                    size={14}
                                    className="animate-pulse"
                                  />
                                </button>
                              );
                            }
                            return (
                              <button
                                className="p-1.5 rounded-md hover:bg-amber-500/10 text-amber-400/70 hover:text-amber-400 transition-colors"
                                title={t("tooltips.markAsRefund")}
                                onClick={() => markPendingMutation.mutate(tx)}
                                disabled={markingRefund.isPending(getTransactionId(tx))}
                              >
                                <RefreshCw size={14} />
                              </button>
                            );
                          })()}
                        {tx.amount > 0 &&
                          (() => {
                            // A refund transaction may fund multiple pending
                            // refunds; show its linked state plus a "link the
                            // remainder" action while money is still available.
                            const links = refundLinksMap?.get(
                              getTransactionId(tx),
                            );

                            if (links && links.length > 0) {
                              const totalLinked = links.reduce(
                                (sum, l) => sum + l.amount,
                                0,
                              );
                              const available = tx.amount - totalLinked;
                              return (
                                <>
                                  <button
                                    className="p-1.5 rounded-md bg-purple-500/20 text-purple-400 hover:bg-purple-500/30 transition-colors"
                                    title={`${t("tooltips.linkedToPending")} (${formatCurrency(totalLinked)})`}
                                    onClick={async () => {
                                      const ok = await confirm({
                                        title: t("transactions.refunds.unlink"),
                                        message:
                                          links.length > 1
                                            ? t("transactions.confirmUnlinkRefundMulti", {
                                                count: links.length,
                                              })
                                            : t("transactions.confirmUnlinkRefund"),
                                        confirmLabel: t("transactions.refunds.unlink"),
                                        isDestructive: true,
                                      });
                                      if (ok) {
                                        links.forEach((l) =>
                                          unlinkRefundMutation.mutate(l.id),
                                        );
                                      }
                                    }}
                                    disabled={links.some((l) => unlinkingRefund.isPending(l.id))}
                                  >
                                    <Link2 size={14} />
                                  </button>
                                  {available > 0.005 && (
                                    <button
                                      className="p-1.5 rounded-md hover:bg-emerald-500/10 text-emerald-400/70 hover:text-emerald-400 transition-colors"
                                      title={`${t("tooltips.linkAsRefund")} (${formatCurrency(available)})`}
                                      onClick={() => setLinkingTransaction(tx)}
                                    >
                                      <Link2 size={14} />
                                    </button>
                                  )}
                                </>
                              );
                            }

                            return (
                              <button
                                className="p-1.5 rounded-md hover:bg-emerald-500/10 text-emerald-400/70 hover:text-emerald-400 transition-colors"
                                title={t("tooltips.linkAsRefund")}
                                onClick={() => setLinkingTransaction(tx)}
                              >
                                <Link2 size={14} />
                              </button>
                            );
                          })()}
                        {/* Monthly-budget month move (budget page only) */}
                        {budgetViewYear != null &&
                          budgetViewMonth != null &&
                          (() => {
                            const d = new Date(tx.date);
                            const origIdx =
                              d.getFullYear() * 12 + d.getMonth();
                            const override = budgetMonthOverridesMap?.get(
                              getTransactionId(tx),
                            );
                            const curIdx = override
                              ? override.override_year * 12 +
                                (override.override_month - 1)
                              : origIdx;
                            const canPrior = curIdx >= origIdx;
                            const canNext = curIdx <= origIdx;
                            const monthLabel = (idx: number) =>
                              new Date(
                                Math.floor(idx / 12),
                                idx % 12,
                              ).toLocaleString(
                                i18n.language === "he" ? "he-IL" : "en-US",
                                { month: "long", year: "numeric" },
                              );
                            const moveTo = (idx: number) =>
                              monthOverrideMutation.mutate({
                                tx,
                                fromYear: Math.floor(curIdx / 12),
                                fromMonth: (curIdx % 12) + 1,
                                year: Math.floor(idx / 12),
                                month: (idx % 12) + 1,
                              });
                            return (
                              <>
                                {override && (
                                  <span
                                    className="p-1.5 text-amber-400"
                                    title={t("budget.monthMove.movedBadge", {
                                      from: monthLabel(origIdx),
                                      to: monthLabel(curIdx),
                                    })}
                                  >
                                    <CalendarClock size={14} />
                                  </span>
                                )}
                                <button
                                  className="p-1.5 rounded-md hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-colors disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)] disabled:cursor-not-allowed"
                                  title={t("budget.monthMove.toPrevMonth")}
                                  aria-label={t("budget.monthMove.toPrevMonth")}
                                  disabled={
                                    !canPrior || monthOverrideMutation.isPending
                                  }
                                  onClick={() => moveTo(curIdx - 1)}
                                >
                                  <CalendarMinus size={14} />
                                </button>
                                <button
                                  className="p-1.5 rounded-md hover:bg-[var(--surface-light)] text-[var(--text-muted)] hover:text-white transition-colors disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)] disabled:cursor-not-allowed"
                                  title={t("budget.monthMove.toNextMonth")}
                                  aria-label={t("budget.monthMove.toNextMonth")}
                                  disabled={
                                    !canNext || monthOverrideMutation.isPending
                                  }
                                  onClick={() => moveTo(curIdx + 1)}
                                >
                                  <CalendarPlus size={14} />
                                </button>
                              </>
                            );
                          })()}
                        <RowActionsMenu>
                          {(close) => (
                            <>
                              <button
                                type="button"
                                role="menuitem"
                                className={ROW_MENU_ITEM}
                                disabled={
                                  clearingTagging.isPending(getTransactionId(tx)) ||
                                  !(tx.category || tx.tag)
                                }
                                onClick={() => {
                                  close();
                                  clearCategoryTagMutation.mutate({
                                    uniqueId: String(tx.unique_id ?? tx.id),
                                    source: tx.source || "",
                                  });
                                }}
                              >
                                <Eraser size={15} className="shrink-0 text-[var(--text-muted)]" />
                                {t("transactions.bulk.clearCategoryTag")}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className={ROW_MENU_ITEM}
                                onClick={() => {
                                  close();
                                  setSplittingTransaction(tx);
                                }}
                              >
                                <Split size={15} className="shrink-0 text-[var(--text-muted)]" />
                                {t("tooltips.splitTransaction")}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className={ROW_MENU_ITEM}
                                onClick={() => {
                                  close();
                                  setNotingTransaction(tx);
                                }}
                              >
                                <StickyNote size={15} className="shrink-0 text-[var(--text-muted)]" />
                                {tx.note ? t("transactions.note.edit") : t("transactions.note.add")}
                              </button>
                              <GoalLinkAction transaction={tx} variant="menu" />
                              {showDelete && isManual && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={`${ROW_MENU_ITEM} text-red-400`}
                                  onClick={() => {
                                    close();
                                    handleDelete(tx);
                                  }}
                                >
                                  <Trash2 size={15} className="shrink-0" />
                                  {t("tooltips.delete")}
                                </button>
                              )}
                            </>
                          )}
                        </RowActionsMenu>
                      </div>
                    </td>
                  )}
                </tr>
                {/* The note gets a line of its own under the description,
                    which is too narrow to show one in full: a short note sits
                    centred under it like the cell above, a long one runs on
                    across the (empty) cells after it. */}
                {!!tx.note && (
                  <tr
                    data-testid="transaction-note-row"
                    className={`transition-colors hover:bg-[var(--surface-light)]/50 peer-hover:bg-[var(--surface-light)]/50 ${isSelected ? "bg-[var(--primary)]/5" : ""}`}
                  >
                    {showSelection && <td className="hidden md:table-cell" />}
                    {visibleColumns.has("date") && <td />}
                    <td
                      colSpan={visibleColumns.has("description") ? 1 : noteColSpan}
                      className="whitespace-nowrap px-4 pb-2 pt-0 text-center text-xs leading-4"
                    >
                      <button
                        type="button"
                        data-testid="tx-note-button"
                        onClick={() => setNotingTransaction(tx)}
                        aria-label={t("transactions.note.editNamed", { note: tx.note })}
                        className="-mt-1.5 inline-flex max-w-[52rem] rounded align-top text-start transition-colors hover:text-[var(--text-default)]"
                      >
                        <NoteLine note={tx.note} className="text-xs" />
                      </button>
                    </td>
                    {visibleColumns.has("description") && noteColSpan > 1 && (
                      <td colSpan={noteColSpan - 1} />
                    )}
                  </tr>
                )}
                </Fragment>
              );
            })}
            {sortedTransactions.length === 0 && (
              <tr>
                <td
                  colSpan={columnCount}
                  className={`px-4 ${compact ? "py-4" : "py-8"} text-center text-[var(--text-muted)]`}
                >
                  {filters.filterText || activeFilterCount > 0
                    ? t("transactions.noMatchingTransactions")
                    : t("transactions.noTransactionsFound")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {/* Pagination */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        totalItems={sortedTransactions.length}
        startRow={startRow}
        endRow={endRow}
        rowsPerPage={rowsPerPage}
        rowsPerPageOptions={rowsPerPageOptions}
        onPageChange={setCurrentPage}
        onRowsPerPageChange={setRowsPerPage}
        compact={compact}
      />

      {/* Spacer to keep the floating bulk-actions bar from overlapping the
          last row / pagination control. Height roughly matches the bar's
          height plus its bottom offset on each breakpoint. */}
      {showBulkActions && selectedIds.size > 0 && (
        <div aria-hidden="true" className="h-40 md:h-32" />
      )}

      {/* Bulk Action Floating Bar */}
      {showBulkActions && selectedIds.size > 0 && (
        <BulkActionsBar
          selectedCount={selectedIds.size}
          bulkEditData={bulkEditData}
          onBulkEditDataChange={setBulkEditData}
          amountType={amountType}
          onAmountTypeChange={setAmountType}
          allSelectedAreManual={allSelectedAreManual}
          allSelectedAreCash={allSelectedAreCash}
          categories={categories}
          cashBalances={cashBalances}
          selectedTransactions={selectedTransactions}
          onApply={handleBulkApply}
          onBulkDelete={handleBulkDelete}
          onClearCategoryTag={handleBulkClearCategoryTag}
          onClearSelection={() => setSelectedIds(new Set())}
          onCreateCategory={createCategory}
          onCreateTag={createTag}
          isApplying={bulkTagMutation.isPending}
          showDelete={showDelete}
        />
      )}

      {/* Modals */}
      {splittingTransaction && (
        <SplitTransactionModal
          transaction={splittingTransaction}
          onClose={() => setSplittingTransaction(null)}
          onSuccess={handleModalSuccess}
        />
      )}
      {linkingTransaction && (
        <LinkRefundModal
          isOpen={!!linkingTransaction}
          onClose={() => setLinkingTransaction(null)}
          refundTransaction={{
            id: linkingTransaction.unique_id || linkingTransaction.id || 0,
            source: linkingTransaction.source || "unknown",
            amount: linkingTransaction.amount,
            description:
              linkingTransaction.description || linkingTransaction.desc || "",
            category: linkingTransaction.category ?? null,
            tag: linkingTransaction.tag ?? null,
            splitId: linkingTransaction.split_id ?? null,
          }}
        />
      )}
      {notingTransaction && (
        <TransactionNoteModal
          transaction={notingTransaction}
          onClose={() => setNotingTransaction(null)}
        />
      )}

      {editingTransaction && (
        <TransactionEditorModal
          transaction={{
            unique_id: String(
              editingTransaction.unique_id ?? editingTransaction.id ?? "",
            ),
            source: editingTransaction.source,
            description:
              editingTransaction.description ?? editingTransaction.desc ?? "",
            amount: editingTransaction.amount,
            date: editingTransaction.date,
            category: editingTransaction.category,
            tag: editingTransaction.tag,
            account_name: editingTransaction.account_name,
            provider: editingTransaction.provider,
            note: editingTransaction.note,
          }}
          onClose={() => setEditingTransaction(null)}
          onSuccess={() => {
            setEditingTransaction(null);
            onTransactionUpdated?.();
          }}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deletingTransaction && (
        <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setDeletingTransaction(null)}
          />
          <div className="relative bg-[var(--surface)] border border-[var(--surface-light)] rounded-xl shadow-2xl max-w-md w-full mx-4 max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="min-h-0 overflow-y-auto overscroll-contain p-6 pb-0">
              <h3 className="text-lg font-semibold text-white mb-2">
                {t("transactions.deleteTransaction")}
              </h3>
              <p className="text-[var(--text-muted)] mb-6">
                {t("transactions.deleteConfirmation")}
                <br />
                <span className="text-[var(--text-default)] font-medium">
                  {getDescription(deletingTransaction) || t("transactions.noDescription")}
                </span>
              </p>
            </div>
            <div className="shrink-0 flex gap-3 justify-end p-6 pt-0">
              <button
                onClick={() => setDeletingTransaction(null)}
                className="px-4 py-2 rounded-lg bg-[var(--surface-light)] hover:bg-[var(--surface-base)] text-[var(--text-default)] text-sm font-medium transition-colors"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={confirmDelete}
                className="px-4 py-2 rounded-lg bg-red-500 hover:bg-red-600 text-white text-sm font-medium transition-colors"
              >
                {t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

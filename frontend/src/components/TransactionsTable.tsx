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
  RefreshCw,
  Link2,
  Plus,
  Filter,
  ChevronUp,
  ChevronDown,
  Settings2,
  Pencil,
  Eraser,
  StickyNote,
  Undo2,
} from "lucide-react";
import { SplitTransactionModal } from "./modals/SplitTransactionModal";
import { LinkRefundModal } from "./modals/LinkRefundModal";
import { TransactionEditorModal } from "./modals/TransactionEditorModal";
import { tagRow, taggingApi, transactionsApi } from "../services/api";
import { formatDate } from "../utils/dateFormatting";
import { humanizeProvider, humanizeService } from "../utils/textFormatting";
import { RowActionsMenu, ROW_MENU_ITEM } from "./transactions/RowActionsMenu";
import {
  DEFAULT_FILTERS,
  useTransactionFilters,
  type TransactionFilterState,
} from "../hooks/useTransactionFilters";
import { usePendingRows } from "../hooks/usePendingRows";
import { useRowRefunds } from "../hooks/useRowRefunds";
import { useUndoSplit } from "../hooks/useUndoSplit";
import { useScrollLock } from "../hooks/useScrollLock";
import { useBackToClose } from "../hooks/useBackToClose";
import { FilterPanel } from "./transactions/FilterPanel";
import { Pagination } from "./transactions/Pagination";
import { BulkActionsBar, type BulkEditData } from "./transactions/BulkActionsBar";
import { GoalLinkAction } from "./transactions/GoalLinkAction";
import { SplitPartBadge } from "./transactions/SplitPartBadge";
import { RefundLinkButton, RefundStateButton } from "./transactions/refunds/RefundState";
import { NoteLine } from "./transactions/TransactionNote";
import { TransactionNoteModal } from "./modals/TransactionNoteModal";
import { isSplitPart } from "../utils/splitParts";
import { bulkBatches, isManualEntry, isOfSplit, rowKey } from "../utils/rowAddress";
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
  UNCHANGED_BY_ROW_WRITE,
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

  onAddTransaction?: () => void;

  // External filter control
  onlyUntagged?: boolean;
  /** Told when the user turns that filter on or off here, so the host can ask for it again. */
  onOnlyUntaggedChange?: (value: boolean) => void;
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

const getDescription = (tx: Transaction): string => {
  return tx.description || tx.desc || "";
};

type BulkTagData = Parameters<typeof transactionsApi.bulkTag>[0];

const EMPTY_BULK_EDIT: BulkEditData = {
  date: "",
  description: "",
  amount: "",
  account_name: "",
  category: "",
  tag: "",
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
  const direction = sortConfig.key === sortKey ? sortConfig.direction : null;
  return (
    <th
      style={{ width }}
      aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}
      className="p-0 text-sm font-medium text-[var(--text-muted)]"
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`group flex w-full items-center px-4 ${compact ? "py-2" : "py-3"} transition-colors hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--primary)] ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : "justify-start"}`}
      >
        <span className="truncate">{label}</span>
        <SortIcon columnKey={sortKey} sortConfig={sortConfig} />
      </button>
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
  onAddTransaction,
  onlyUntagged: onlyUntaggedProp,
  onOnlyUntaggedChange,
  searchText,
  listKey = "",
  compact = false,
}) => {
  const { t } = useTranslation();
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
  const [bulkEditData, setBulkEditData] = useState<BulkEditData>(EMPTY_BULK_EDIT);
  const [amountType, setAmountType] = useState<"expense" | "income">("expense");

  /** Drop the selection, and with it whatever was typed into its bar. */
  const clearSelection = () => {
    setSelectedIds(new Set());
    setBulkEditData(EMPTY_BULK_EDIT);
    setAmountType("expense");
  };
  // Another list (a service picked on the page) starts with nothing selected:
  // the rows ticked on the last one are not on screen to be acted on.
  const [selectedOn, setSelectedOn] = useState(listKey);
  if (selectedOn !== listKey) {
    setSelectedOn(listKey);
    clearSelection();
  }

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

  const bulkTagMutation = useMutation({
    mutationFn: ({ data }: { data: BulkTagData; rows: Transaction[] }) =>
      transactionsApi.bulkTag(data),
    // A plain retag moves the row now and returns the refresh plan the
    // mutation cache follows: the touched months first, nothing the write
    // cannot change. A manual row's new date or amount moves it between
    // months or changes its cost, which only the server can place — no
    // patch and no plan, so everything refreshes.
    onMutate: ({ data, rows }) =>
      data.date || data.amount !== undefined
        ? undefined
        : patchRetag(rows.map((row) => ({ ...row, category: data.category, tag: data.tag }))),
    onError: (_error, _write, context) => context?.restore(),
    onSuccess: (res, _write, context) => {
      widenForCascade(context?.refresh, res.data.refunds_retagged);
      clearSelection();
    },
  });

  const refunds = useRowRefunds();
  const undoSplit = useUndoSplit();

  // Tracked per row: a write on one transaction must not disable the button
  // on the rest of the table. See `usePendingRows`.
  const clearingTagging = usePendingRows();

  const clearCategoryTagMutation = useMutation({
    mutationFn: (tx: Transaction) => tagRow(tx, "", ""),
    onMutate: (tx) => {
      clearingTagging.begin(rowKey(tx));
      return patchRetag([{ ...tx, category: "", tag: "" }]);
    },
    onError: (_error, _tx, context) => context?.restore(),
    onSuccess: (res, _tx, context) =>
      widenForCascade(context?.refresh, res.data.refunds_retagged),
    onSettled: (_data, _error, tx) => clearingTagging.end(rowKey(tx)),
  });

  const bulkClearMutation = useMutation({
    mutationFn: async (rows: Transaction[]) => {
      // One request per table; let all settle so a single failing one
      // doesn't abort the others.
      const results = await Promise.allSettled(
        bulkBatches(rows).map((batch) =>
          transactionsApi.bulkTag({ ...batch, category: "", tag: "" }),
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
    onMutate: (rows) => patchRetag(rows.map((row) => ({ ...row, category: "", tag: "" }))),
    // Some sources may have landed; the sweep that follows re-reads the truth.
    onError: (_error, _rows, context) => context?.restore(),
    onSuccess: (refundsRetagged, _rows, context) => {
      widenForCascade(context?.refresh, refundsRetagged);
      clearSelection();
    },
  });

  const deleteMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (tx: Transaction) =>
      transactionsApi.delete(tx.unique_id || "", tx.source || ""),
    onMutate: (tx) => deletePlan([tx]),
    onError: (_error, _tx, context) => {
      context?.restore();
      notify.error(t("transactions.failedDelete"));
    },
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
    if (newSelection.size === 0) clearSelection();
    else setSelectedIds(newSelection);
  };

  // A selection is what the user can see: rows a filter has since hidden stay
  // ticked for when it is lifted, but no bulk action reaches them.
  const selectedTransactions = useMemo(
    () => sortedTransactions.filter((tx) => selectedIds.has(rowKey(tx))),
    [sortedTransactions, selectedIds],
  );

  const toggleSelectAll = () => {
    if (selectedTransactions.length > 0) {
      clearSelection();
    } else {
      setSelectedIds(new Set(paginatedTransactions.map(rowKey)));
    }
  };

  const isAllSelected =
    paginatedTransactions.length > 0 &&
    paginatedTransactions.every((tx) => selectedIds.has(rowKey(tx)));

  // The parts of a split add up to it, so its details are not edited in bulk.
  const allSelectedAreManual = selectedTransactions.every(
    (tx) => isManualEntry(tx) && !isOfSplit(tx),
  );
  const allSelectedAreCash =
    allSelectedAreManual && selectedTransactions.every((tx) => tx.source?.includes("cash"));

  const confirmDelete = () => {
    if (!deletingTransaction) return;
    // The row leaves the list on this click, so the dialog leaves with it —
    // a second click has nothing left to delete twice.
    deleteMutation.mutate(deletingTransaction);
    setDeletingTransaction(null);
  };

  const handleBulkApply = () => {
    const changes: Partial<BulkTagData> = {};
    if (bulkEditData.category) {
      changes.category = bulkEditData.category;
      // A tag belongs to its category: moving rows to another one without
      // picking a tag must not leave them the old category's.
      changes.tag = bulkEditData.tag;
    }
    if (allSelectedAreManual) {
      if (bulkEditData.date) changes.date = bulkEditData.date;
      if (bulkEditData.description) changes.description = bulkEditData.description;
      if (bulkEditData.amount) {
        const absAmount = Math.abs(parseFloat(bulkEditData.amount));
        changes.amount = amountType === "expense" ? -absAmount : absAmount;
      }
      if (bulkEditData.account_name) changes.account_name = bulkEditData.account_name;
    }
    for (const batch of bulkBatches(selectedTransactions)) {
      bulkTagMutation.mutate({
        data: { ...batch, ...changes },
        rows: selectedTransactions.filter((tx) => (tx.source || "unknown") === batch.source),
      });
    }
  };

  const handleBulkDelete = async () => {
    const ok = await confirm({
      title: t("common.deleteTitle"),
      message: t("transactions.bulkDeleteOnlyManual", { count: selectedTransactions.length }),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (!ok) return;
    try {
      const { failedCount } = await bulkDeleteMutation.mutateAsync(
        selectedTransactions.filter(isManualEntry),
      );
      if (failedCount > 0) {
        notify.error(t("transactions.bulkDeletePartialFailure"));
      }
      clearSelection();
    } catch {
      notify.error(t("transactions.bulkDeletePartialFailure"));
    }
  };

  const handleBulkClearCategoryTag = async () => {
    const ok = await confirm({
      title: t("transactions.clearConfirm.title"),
      message: t("transactions.clearConfirm.message", { count: selectedTransactions.length }),
      confirmLabel: t("transactions.clearConfirm.confirm"),
      isDestructive: true,
    });
    if (ok) bulkClearMutation.mutate(selectedTransactions);
  };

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
                onChange={(e) => {
                  updateFilters({ onlyUntagged: e.target.checked });
                  onOnlyUntaggedChange?.(e.target.checked);
                }}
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
              onReset={() => {
                resetFilters();
                onOnlyUntaggedChange?.(false);
              }}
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
        <table className="w-full min-w-[950px] text-sm text-start table-fixed">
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
                    aria-label={t("transactions.selectPage")}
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
                // by the scroll container. At most four controls share a row
                // (edit, two refund-state buttons, the menu), each 26px
                // (p-1.5 around a 14px icon): 4 × 26 + 3 × 4 gap = 116, + the
                // cell's px-2 = 132. Measure the BUTTONS, not the flex row: it
                // is `justify-center` and so always reports the full cell
                // width, which makes an overflowing cell look perfectly full.
                <th
                  className={`px-2 ${compact ? "py-2" : "py-3"} text-center text-sm font-medium text-[var(--text-muted)]`}
                  style={{ width: "144px" }}
                >
                  {t("common.actions")}
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--surface-light)] bg-[var(--surface-base)]">
            {paginatedTransactions.map((tx, idx) => {
              const id = rowKey(tx);
              const isSelected = selectedIds.has(id);
              const refund = refunds.refundOf(tx);
              const refundLinks = refunds.linksOf(tx);
              const undoableLinks = refunds.undoableLinks(refundLinks);
              const unlinkedAmount =
                tx.amount - refundLinks.reduce((sum, link) => sum + link.amount, 0);
              const accountOwner = tx.provider
                ? humanizeProvider(tx.provider)
                : humanizeService(tx.source ?? "");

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
                        aria-label={t("transactions.selectRow", {
                          name: getDescription(tx) || t("transactions.noDescription"),
                        })}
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
                      title={`${accountOwner} - ${tx.account_name}${tx.source === "credit_card_transactions" && tx.account_number ? ` (${tx.account_number.slice(-4)})` : ""}`}
                    >
                      <div className="flex flex-col items-center min-w-0">
                        <span className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-tight leading-none mb-1 truncate" dir="auto">
                          {accountOwner}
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
                        {tx.amount < 0 &&
                          (refund ? (
                            <RefundStateButton
                              refund={refund}
                              className="p-1.5 rounded-md"
                              iconSize={14}
                              onRemove={() => void refunds.remove(refund)}
                              disabled={refunds.isRemoving(refund)}
                            />
                          ) : (
                            <button
                              type="button"
                              className="p-1.5 rounded-md hover:bg-amber-500/10 text-amber-400/70 hover:text-amber-400 transition-colors"
                              title={t("tooltips.markAsRefund")}
                              onClick={() => refunds.mark(tx)}
                              disabled={refunds.isMarking(tx)}
                            >
                              <RefreshCw size={14} />
                            </button>
                          ))}
                        {refundLinks.length > 0 && (
                          <RefundLinkButton
                            links={refundLinks}
                            className="p-1.5 rounded-md"
                            iconSize={14}
                            onUnlink={
                              undoableLinks.length > 0
                                ? () => void refunds.unlink(undoableLinks)
                                : null
                            }
                            disabled={refunds.isUnlinking(refundLinks)}
                          />
                        )}
                        {/* One refund can pay back several purchases, so what
                            is left of it can still be linked. */}
                        {tx.amount > 0 && unlinkedAmount > 0.005 && (
                          <button
                            type="button"
                            className="p-1.5 rounded-md hover:bg-emerald-500/10 text-emerald-400/70 hover:text-emerald-400 transition-colors"
                            title={
                              refundLinks.length > 0
                                ? `${t("tooltips.linkAsRefund")} (${formatCurrency(unlinkedAmount)})`
                                : t("tooltips.linkAsRefund")
                            }
                            onClick={() => setLinkingTransaction(tx)}
                          >
                            <Link2 size={14} />
                          </button>
                        )}
                        <RowActionsMenu>
                          {(close) => (
                            <>
                              <button
                                type="button"
                                role="menuitem"
                                className={ROW_MENU_ITEM}
                                disabled={
                                  clearingTagging.isPending(id) ||
                                  !(tx.category || tx.tag)
                                }
                                onClick={() => {
                                  close();
                                  clearCategoryTagMutation.mutate(tx);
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
                                {isOfSplit(tx)
                                  ? t("transactions.splitPart.edit")
                                  : t("tooltips.splitTransaction")}
                              </button>
                              {isOfSplit(tx) && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={ROW_MENU_ITEM}
                                  onClick={() => {
                                    close();
                                    void undoSplit(tx);
                                  }}
                                >
                                  <Undo2 size={15} className="shrink-0 text-[var(--text-muted)]" />
                                  {t("transactions.splitPart.undo")}
                                </button>
                              )}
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
                              {showDelete && isManualEntry(tx) && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={`${ROW_MENU_ITEM} text-red-400`}
                                  onClick={() => {
                                    close();
                                    setDeletingTransaction(tx);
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
      {showBulkActions && selectedTransactions.length > 0 && (
        <div aria-hidden="true" className="h-40 md:h-32" />
      )}

      {/* Bulk Action Floating Bar */}
      {showBulkActions && selectedTransactions.length > 0 && (
        <BulkActionsBar
          selectedCount={selectedTransactions.length}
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
          onClearSelection={clearSelection}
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
        />
      )}
      {linkingTransaction && (
        <LinkRefundModal
          isOpen={!!linkingTransaction}
          onClose={() => setLinkingTransaction(null)}
          refundTransaction={linkingTransaction}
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
          transaction={editingTransaction}
          onClose={() => setEditingTransaction(null)}
          onSuccess={() => setEditingTransaction(null)}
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

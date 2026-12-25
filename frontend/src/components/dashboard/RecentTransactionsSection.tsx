import { Fragment, useState, useMemo, useRef, useCallback, useEffect, useId } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import {
  Split,
  RefreshCw,
  Tag,
  Undo2,
  Link2,
  MoreHorizontal,
  Pencil,
  Eraser,
  Info,
  Trash2,
  Filter,
  Wand2,
  CreditCard,
  Landmark,
  Wallet,
  TrendingUp,
  Shield,
  Layers,
  CalendarMinus,
  CalendarPlus,
  CalendarClock,
  StickyNote,
} from "lucide-react";
import { budgetMonthOverridesApi, tagRow, transactionsApi } from "../../services/api";
import { SplitTransactionModal } from "../modals/SplitTransactionModal";
import { LinkRefundModal } from "../modals/LinkRefundModal";
import { TransactionEditorModal } from "../modals/TransactionEditorModal";
import { SelectDropdown } from "../common/SelectDropdown";
import { RuleQuickAction } from "../transactions/RuleQuickAction";
import { compareFeedRows } from "./feedOrder";
import { FeedSearchBox } from "./FeedSearchBox";
import { GoalLinkAction } from "../transactions/GoalLinkAction";
import { RecentTransactionDetails } from "./RecentTransactionDetails";
import { NoteLine, TransactionNote } from "../transactions/TransactionNote";
import {
  RefundLinkButton,
  RefundStateButton,
  RefundStateMark,
} from "../transactions/refunds/RefundState";
import { useCategoryTagCreate } from "../../hooks/useCategoryTagCreate";
import { useCategories } from "../../hooks/useCategories";
import { useTaggingRules } from "../../hooks/useTaggingRules";
import { isWithoutRule as matchesNoRule } from "../../utils/taggingRuleEval";
import { matchesSearch } from "../../utils/transactionSearch";
import { matchesSource, sourceOptions } from "../../utils/transactionSources";
import { useEntryState } from "../../hooks/useEntryState";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useRowRefunds } from "../../hooks/useRowRefunds";
import { useUndoSplit } from "../../hooks/useUndoSplit";
import {
  budgetRefresh,
  patchBudgetForDelete,
  patchBudgetForRetag,
  widenForCascade,
} from "../budget/budgetOptimistic";
import {
  UNCHANGED_BY_ROW_WRITE,
  patchTransactionLists,
  planMonthMove,
  removeFromTransactionLists,
  type MonthMove,
} from "../../writePlans";
import type { Transaction } from "../../types/transaction";
import { noteTarget } from "../../utils/transactionNote";
import {
  isManualEntry,
  isOfSplit,
  rowKey,
  sourceAddress,
  sourceRowKey,
  wholeRowKey,
  writableAddress,
} from "../../utils/rowAddress";
import { isUncategorized } from "../../utils/uncategorized";
import { Skeleton } from "../common/Skeleton";
import { useTranslation } from "react-i18next";
import { formatRecentDate } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { isToday } from "date-fns/isToday";
import { isYesterday } from "date-fns/isYesterday";
import i18n from "../../i18n";
import { usePendingRows } from "../../hooks/usePendingRows";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { useScrollCap } from "../../hooks/useScrollCap";
import { PageScrollEdges } from "../common/PageScrollEdges";
import { ScrollToTopButton } from "../common/ScrollToTopButton";
import { ForwardArrow } from "../common/ForwardArrow";
import { ActionDivider } from "../common/ActionDivider";

function formatTransactionDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (isToday(d)) return i18n.t("common.today");
  if (isYesterday(d)) return i18n.t("common.yesterday");
  return formatRecentDate(d);
}

const TRANSACTIONS_PAGE_SIZE = 20;
/** The source picker opens across the card, but no wider than this (px). */
const SOURCE_PANEL_MAX_WIDTH = 448;

const SOURCE_ICONS: Record<string, typeof CreditCard> = {
  credit_card_transactions: CreditCard,
  bank_transactions: Landmark,
  cash_transactions: Wallet,
  manual_investment_transactions: TrendingUp,
  insurance_transactions: Shield,
};

const monthIndexLabel = (idx: number) =>
  new Date(Math.floor(idx / 12), idx % 12).toLocaleString(
    i18n.language === "he" ? "he-IL" : "en-US",
    { month: "long", year: "numeric" },
  );

const ACTION_BUTTON_CLASS =
  "flex items-center gap-1 px-1.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap";

interface RecentTransactionsFeedProps {
  transactions: Transaction[] | undefined;
  categoryIcons: Record<string, string> | undefined;
  isLoading: boolean;
  /**
   * Render only the filters and the list, without the dashboard card around
   * them — for lists that live inside another card (the budget rules).
   */
  embedded?: boolean;
  /** Offer moving a row to the budget month before or after its own (the monthly budget). */
  monthMoves?: boolean;
  /** Extra controls for the filters row. */
  filterExtras?: ReactNode;
  /**
   * The list is the page (the phone's Transactions page): it never caps its
   * height, rows load as the page itself scrolls, and date headers scroll
   * with their rows.
   */
  fullPage?: boolean;
  /** Whether the host wants only the untagged rows, at first and whenever it changes. */
  initialOnlyUntagged?: boolean;
  /** Told when the user turns that filter on or off here. */
  onOnlyUntaggedChange?: (value: boolean) => void;
}

export function RecentTransactionsFeed({
  transactions,
  categoryIcons,
  isLoading,
  embedded = false,
  monthMoves = false,
  filterExtras,
  fullPage = false,
  initialOnlyUntagged = false,
  onOnlyUntaggedChange,
}: RecentTransactionsFeedProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const confirm = useConfirm();
  const notify = useNotify();
  const { createCategory, createTag } = useCategoryTagCreate();
  // Only the full-page feed is the page; the embedded ones can be on screen
  // several at a time. Each preset is its own feed (the host remounts it).
  const entryName = (field: string) =>
    fullPage ? `feed.${initialOnlyUntagged ? "untagged" : "all"}.${field}` : null;
  const [visibleCount, setVisibleCount] = useEntryState(
    entryName("visible"),
    TRANSACTIONS_PAGE_SIZE,
  );
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [onlyUntagged, setOnlyUntagged] = useEntryState(
    entryName("onlyUntagged"),
    initialOnlyUntagged,
  );
  const [onlyWithoutRule, setOnlyWithoutRule] = useEntryState(
    entryName("onlyWithoutRule"),
    false,
  );
  const [sourceFilter, setSourceFilter] = useEntryState(entryName("source"), "");
  const [searchText, setSearchText] = useEntryState(entryName("search"), "");
  const headerRef = useRef<HTMLDivElement>(null);
  const [editingTxKey, setEditingTxKey] = useState<string | null>(null);
  const [stagedCategory, setStagedCategory] = useState<string>("");
  const [stagedTag, setStagedTag] = useState<string>("");
  const [actionsTxKey, setActionsTxKey] = useState<string | null>(null);
  const [detailsTxKey, setDetailsTxKey] = useState<string | null>(null);
  const [noteTxKey, setNoteTxKey] = useState<string | null>(null);
  const [splittingTransaction, setSplittingTransaction] = useState<Transaction | null>(null);
  const [linkingTransaction, setLinkingTransaction] = useState<Transaction | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);

  // The host can ask for the untagged rows again after they were turned off here.
  const [seededUntagged, setSeededUntagged] = useState(initialOnlyUntagged);
  if (seededUntagged !== initialOnlyUntagged) {
    setSeededUntagged(initialOnlyUntagged);
    setOnlyUntagged(initialOnlyUntagged);
    setVisibleCount(TRANSACTIONS_PAGE_SIZE);
  }

  const refunds = useRowRefunds();
  const undoSplit = useUndoSplit();

  const { data: monthOverrides } = useQuery({
    queryKey: qk.budget.monthOverrides(),
    queryFn: () => budgetMonthOverridesApi.getAll().then((res) => res.data),
    enabled: monthMoves,
  });
  const overrideByRow = useMemo(
    () => new Map((monthOverrides ?? []).map((override) => [sourceRowKey(override), override])),
    [monthOverrides],
  );

  const openEditor = (tx: Transaction) => {
    setStagedCategory(tx.category || "");
    setStagedTag(tx.tag || "");
    setEditingTxKey(rowKey(tx));
  };

  const closeEditor = () => {
    setEditingTxKey(null);
    setStagedCategory("");
    setStagedTag("");
  };

  // Collapsing a row's action bar must take the panels it opened with it —
  // the category/tag editor and the details sheet are separate state, so
  // without this they stayed on screen under a row with no actions bar.
  const collapseRow = (txKey: string) => {
    setActionsTxKey((current) => (current === txKey ? null : current));
    setDetailsTxKey((current) => (current === txKey ? null : current));
    setNoteTxKey((current) => (current === txKey ? null : current));
    if (editingTxKey === txKey) closeEditor();
  };

  const toggleActions = (tx: Transaction) => {
    const txKey = rowKey(tx);
    if (actionsTxKey === txKey) {
      collapseRow(txKey);
      return;
    }
    // The details sheet is only reachable from a row's action bar, so it
    // follows whichever bar is open rather than lingering under a closed one.
    setActionsTxKey(txKey);
    setDetailsTxKey(null);
    setNoteTxKey(null);
  };

  const commitEdit = (tx: Transaction) => {
    const currentTag = tx.tag || "";
    const changed =
      stagedCategory !== (tx.category || "") || stagedTag !== currentTag;
    if (changed) {
      tagMutation.mutate({ tx, category: stagedCategory, tag: stagedTag });
    }
    closeEditor();
  };

  // Categories for inline tag editing
  const { data: categories } = useCategories({ enabled: !!editingTxKey });

  // Every write below goes through the app's mutation cache, which refreshes
  // after it following the plan its `onMutate` returns — none of them
  // invalidates anything itself.

  /**
   * Show a category/tag write on the row and in every cached budget month
   * before the request goes out: this feed is the budget pools' tagging path
   * as well as the dashboard's. The retag plan refreshes the touched months
   * first and nothing a retag cannot change.
   */
  const patchRetag = useCallback(
    (tx: Transaction, category: string, tag: string) => {
      const edit = { ...tx, category, tag };
      const budget = patchBudgetForRetag(queryClient, [edit]);
      const restoreLists = patchTransactionLists(queryClient, [edit]);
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

  const tagMutation = useMutation({
    mutationFn: ({ tx, category, tag }: { tx: Transaction; category: string; tag: string }) =>
      tagRow(tx, category, tag),
    onMutate: ({ tx, category, tag }) => patchRetag(tx, category, tag),
    onError: (_error, _vars, context) => context?.restore(),
    onSuccess: (res, _vars, context) =>
      widenForCascade(context?.refresh, res.data.refunds_retagged),
  });

  // Per row: clearing one transaction must not disable the button on every
  // other row while the write is out. See `usePendingRows`.
  const clearingTagging = usePendingRows();

  const clearTaggingMutation = useMutation({
    mutationFn: (tx: Transaction) => tagRow(tx, "", ""),
    onMutate: (tx) => {
      clearingTagging.begin(rowKey(tx));
      return patchRetag(tx, "", "");
    },
    onSettled: (_data, _error, tx) => clearingTagging.end(rowKey(tx)),
    onError: (_error, _tx, context) => context?.restore(),
    onSuccess: (res, _tx, context) =>
      widenForCascade(context?.refresh, res.data.refunds_retagged),
  });

  const deleteMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (tx: Transaction) =>
      transactionsApi.delete(String(tx.unique_id ?? tx.id), tx.source || ""),
    onMutate: (tx) => {
      const restoreLists = removeFromTransactionLists(queryClient, [tx]);
      const budget = patchBudgetForDelete(queryClient, [tx]);
      return {
        restore: () => {
          restoreLists();
          budget.restore();
        },
        refresh: budgetRefresh(queryClient, budget, UNCHANGED_BY_ROW_WRITE),
      };
    },
    onError: (_error, _tx, context) => {
      context?.restore();
      notify.error(t("transactions.failedDelete"));
    },
  });

  const requestDelete = async (tx: Transaction) => {
    const ok = await confirm({
      title: t("transactions.deleteTransaction"),
      message: t("transactions.deleteConfirmation"),
      confirmLabel: t("common.delete"),
      isDestructive: true,
    });
    if (ok) deleteMutation.mutate(tx);
  };

  // Moves a row one month prior/next for monthly-budget bucketing only (the
  // backend caps the move at ±1 and drops the override at the real month).
  // The badge moves at once; see `planMonthMove` for what is refreshed.
  const monthOverrideMutation = useMutation({
    mutationFn: async ({ tx, year, month }: MonthMove) =>
      budgetMonthOverridesApi.set({
        ...sourceAddress(writableAddress(tx)),
        override_year: year,
        override_month: month,
      }),
    onMutate: (move) => planMonthMove(queryClient, qk.budget.monthOverrides(), move),
    onError: (_error, _move, context) => context?.restore(),
  });

  const sorted = useMemo(() => {
    if (!transactions) return [];
    return [...transactions].sort(compareFeedRows);
  }, [transactions]);

  // Undefined until the rules load: treating an empty list as "no rules"
  // would briefly flag every row.
  const { data: taggingRules } = useTaggingRules();
  const isWithoutRule = useMemo(
    () =>
      taggingRules
        ? (tx: Transaction) => matchesNoRule(taggingRules, tx)
        : undefined,
    [taggingRules],
  );

  const sources = useMemo(
    () =>
      sourceOptions(sorted).map((option) => {
        const Icon = option.source ? SOURCE_ICONS[option.source] ?? Layers : Layers;
        return { ...option, icon: <Icon size={13} /> };
      }),
    [sorted],
  );
  // A selection whose last transaction left the feed falls back to every source.
  const activeSource = sources.some((option) => option.value === sourceFilter)
    ? sourceFilter
    : "";
  // What the two chips filter, and count.
  const inScope = useMemo(
    () =>
      sorted.filter(
        (tx) =>
          (!activeSource || matchesSource(tx, activeSource)) && matchesSearch(tx, searchText),
      ),
    [sorted, activeSource, searchText],
  );

  const filtered = useMemo(
    () =>
      inScope.filter(
        (tx) =>
          (!onlyUntagged || isUncategorized(tx)) &&
          (!onlyWithoutRule || !isWithoutRule || isWithoutRule(tx)),
      ),
    [inScope, onlyUntagged, onlyWithoutRule, isWithoutRule],
  );
  const untaggedCount = useMemo(() => inScope.filter(isUncategorized).length, [inScope]);
  const withoutRuleCount = useMemo(
    () => (isWithoutRule ? inScope.filter(isWithoutRule).length : undefined),
    [inScope, isWithoutRule],
  );

  const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const hasMore = visibleCount < filtered.length;
  // The feed caps itself only once the cap hides a row (see `useScrollCap`):
  // a couple of transactions must not turn the card into a scroll region that
  // swallows the drag meant for the page.
  const [feedRef, capReached] = useScrollCap(500, visible.length);
  const feedCapped = capReached && !fullPage;

  // IntersectionObserver to auto-load more when sentinel enters viewport
  const handleObserver = useCallback(
    (entries: IntersectionObserverEntry[]) => {
      const [entry] = entries;
      if (entry.isIntersecting && hasMore) {
        setVisibleCount((prev) => Math.min(prev + TRANSACTIONS_PAGE_SIZE, filtered.length));
      }
    },
    [hasMore, filtered.length, setVisibleCount],
  );

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(handleObserver, {
      root: node.closest("[data-scroll-root]"),
      rootMargin: "200px",
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [handleObserver]);

  // Reset the page size only when the feed is actually showing a different
  // dataset (demo-mode toggle, a new scrape, a split). Tagging a row rewrites
  // the cached array in place, and resetting on every new array identity threw
  // the reader back to the first 20 rows — losing the scroll position right
  // after the edit they had scrolled down to make.
  const datasetKey =
    sorted.length === 0
      ? "empty"
      : `${sorted.length}|${rowKey(sorted[0])}|${rowKey(sorted[sorted.length - 1])}`;
  const [lastDatasetKey, setLastDatasetKey] = useState(datasetKey);
  if (lastDatasetKey !== datasetKey) {
    // Adjusting state during render is React's documented way to reset derived
    // state on a prop change — an effect would render the stale page size first.
    setLastDatasetKey(datasetKey);
    setVisibleCount(TRANSACTIONS_PAGE_SIZE);
  }

  const resetFeedPosition = () => {
    setVisibleCount(TRANSACTIONS_PAGE_SIZE);
    feedRef.current?.scrollTo({ top: 0 });
  };

  const toggleOnlyUntagged = () => {
    setOnlyUntagged(!onlyUntagged);
    onOnlyUntaggedChange?.(!onlyUntagged);
    resetFeedPosition();
  };

  const toggleOnlyWithoutRule = () => {
    setOnlyWithoutRule((prev) => !prev);
    resetFeedPosition();
  };

  const changeSource = (next: string) => {
    setSourceFilter(next);
    resetFeedPosition();
  };

  const changeSearch = (next: string) => {
    setSearchText(next);
    resetFeedPosition();
  };

  const clearFeedFilters = () => {
    setSourceFilter("");
    setSearchText("");
    setOnlyWithoutRule(false);
    if (onlyUntagged) {
      setOnlyUntagged(false);
      onOnlyUntaggedChange?.(false);
    }
    resetFeedPosition();
  };

  const emptyFilterMessage =
    activeSource || searchText.trim() || (onlyUntagged && onlyWithoutRule)
      ? t("dashboard.noFilteredTransactions")
      : onlyWithoutRule
        ? t("dashboard.noTransactionsWithoutRule")
        : t("dashboard.noUntaggedTransactions");

  // The dashboard card's filters stay on one line, search box included, so a
  // narrow card drops the chips' words; its width is the grid's, not the
  // viewport's.
  const filterLabelClass = embedded ? "hidden sm:inline" : "hidden @lg:inline";

  const filterButtonClass = (active: boolean) =>
    `flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1 rounded-lg text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
      active
        ? "bg-[var(--primary)]/20 text-[var(--primary-text)]"
        : "text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]"
    }`;

  // Group by calendar day: "20 Dec" alone would run two years together.
  const grouped = useMemo(() => {
    const groups: { day: string; label: string; items: Transaction[] }[] = [];
    for (const tx of visible) {
      const day = tx.date.slice(0, 10);
      if (groups[groups.length - 1]?.day !== day) {
        groups.push({ day, label: formatTransactionDate(tx.date), items: [] });
      }
      groups[groups.length - 1].items.push(tx);
    }
    return groups;
  }, [visible]);


  if (isLoading) {
    return (
      <div className={embedded ? "" : "bg-[var(--surface)] rounded-2xl p-6 border border-[var(--surface-light)]"}>
        <Skeleton variant="text" lines={1} className="mb-4" />
        <Skeleton variant="text" lines={5} />
      </div>
    );
  }

  if (sorted.length === 0) {
    if (!embedded) return null;
    return (
      <p className="py-4 text-center text-sm text-[var(--text-muted)]">
        {t("transactions.noTransactionsFound")}
      </p>
    );
  }

  return (
    <div className={embedded ? "" : "bg-[var(--surface)] rounded-2xl p-4 md:p-6 border border-[var(--surface-light)]"}>
      {/* Title and "View All" share the top row; the filters get a row of
          their own beneath, starting from the reading edge. The card's width
          follows the dashboard grid, not the viewport, so a desktop column is
          too narrow for all three controls beside the title. */}
      <div ref={headerRef} className={embedded ? "mb-3" : "@container mb-4 space-y-1"}>
        {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <p className="type-card-title">
            {t("dashboard.recentTransactions")}
          </p>
          <Link
            to="/transactions"
            className="text-sm font-medium text-[var(--primary-text)] hover:underline whitespace-nowrap shrink-0"
          >
            {t("dashboard.viewAll")} <ForwardArrow />
          </Link>
        </div>
        )}
        {/* -ms-2 cancels the chips' px-2, so an inactive chip's icon lines up
            with the title above it. */}
        <div
          data-testid="recent-tx-filters"
          className={`relative flex items-center gap-2 -ms-2 ${embedded ? "flex-wrap" : ""}`}
        >
          <button
            type="button"
            onClick={toggleOnlyUntagged}
            aria-pressed={onlyUntagged}
            aria-label={t("transactions.filters.onlyUntagged")}
            title={t("transactions.filters.onlyUntagged")}
            className={filterButtonClass(onlyUntagged)}
          >
            <Filter size={13} className="shrink-0" />
            <span className={filterLabelClass}>{t("transactions.filters.onlyUntagged")}</span>
            <span className="tabular-nums" dir="ltr">
              ({untaggedCount})
            </span>
          </button>
          <button
            type="button"
            onClick={toggleOnlyWithoutRule}
            disabled={!isWithoutRule}
            aria-pressed={onlyWithoutRule}
            aria-label={t("transactions.filters.withoutRule")}
            title={t("transactions.filters.withoutRuleHint")}
            className={filterButtonClass(onlyWithoutRule)}
          >
            <Wand2 size={13} className="shrink-0" />
            <span className={filterLabelClass}>{t("transactions.filters.withoutRule")}</span>
            {withoutRuleCount !== undefined && (
              <span className="tabular-nums" dir="ltr">
                ({withoutRuleCount})
              </span>
            )}
          </button>
          {sources.length > 2 && (
            <div data-testid="recent-tx-source" className="min-w-0 max-w-[14rem]">
              <SelectDropdown
                size="sm"
                value={activeSource}
                onChange={changeSource}
                options={sources}
                panelAlignTo={headerRef}
                panelMaxWidth={SOURCE_PANEL_MAX_WIDTH}
                triggerClassName={`whitespace-nowrap !text-xs font-medium ${
                  activeSource ? "!border-[var(--primary)] text-[var(--primary-text)]" : ""
                }`}
              />
            </div>
          )}
          {filterExtras}
          {/* Embedded hosts bring their own search or list only a few rows. */}
          {!embedded && <FeedSearchBox value={searchText} onChange={changeSearch} />}
        </div>
      </div>

      <div className="relative isolate">
      <div
        ref={feedRef}
        {...(fullPage ? {} : { "data-scroll-root": "" })}
        className={`scrollbar-auto-hide ${
          feedCapped ? "max-h-[500px] overflow-y-auto" : ""
        }`}
      >
        {filtered.length === 0 && (
          <div className="py-6 text-center">
            <p className="text-sm text-[var(--text-muted)]">{emptyFilterMessage}</p>
            <button
              type="button"
              onClick={clearFeedFilters}
              className="mt-2 rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/10"
            >
              {t("transactions.filters.clearAll")}
            </button>
          </div>
        )}
        {/* Date headers are direct children of the scroll root, not of a
            per-group wrapper. A sticky element only stays pinned while its
            containing block is on screen: wrapped, each header unpinned the
            moment its own group ended and the next had not reached the top
            yet, leaving a sliver of the outgoing group's last row above the
            pinned date. Sharing the scroll root keeps a date pinned at all
            times — but they then all pin at 0 and stack, so the incoming one
            slides up *over* the outgoing one instead of pushing it, and for
            the ~30px that takes, a clipped band of the previous date showed
            above the current one. Same thin line, made of a date.

            The upward box-shadow closes that. Three numbers are equal on
            purpose: the header is 28px tall (pt-1 + a 16px line + pb-2), the
            shadow reaches 28px above it (26px offset + 2px spread), and the
            gap between groups is 28px (mt-7). Pinned, the shadow is clipped by
            the scroll port and hides the outgoing header for the whole
            overlap, so the date swaps in one frame; unpinned, it fills exactly
            the gap and stops at the previous row's edge, surface over surface.
            The offset/spread split is what makes the shadow *overlap* the
            header's own background rather than abut it — abutting edges snap
            to device pixels independently and left a one-pixel seam of the
            covered date showing through. `stickyDateHeader.test.ts` pins all
            three numbers together. */}
        {grouped.map((group, groupIndex) => (
          <Fragment key={group.day}>
            <p
              data-testid="recent-tx-date"
              className={`text-xs font-semibold text-[var(--text-muted)] pt-1 pb-2 ${
                fullPage ? "" : "sticky top-0 z-10 bg-[var(--surface)] shadow-[0_-26px_0_2px_var(--surface)]"
              } ${
                groupIndex > 0 ? "mt-7" : ""
              }`}
            >
              {group.label}
            </p>
            <div className="space-y-1">
              {group.items.map((tx) => {
                const icon = tx.category ? categoryIcons?.[tx.category] ?? "" : "";
                const isPositive = tx.amount >= 0;
                const txKey = rowKey(tx);
                const isEditing = editingTxKey === txKey;
                const actionsOpen = actionsTxKey === txKey;
                const detailsOpen = detailsTxKey === txKey;
                const noteOpen = noteTxKey === txKey;
                const hasTagging = !!(tx.category || tx.tag);
                const ofSplit = isOfSplit(tx);
                const splitLabel = ofSplit ? t("transactions.splitPart.edit") : t("tooltips.splitTransaction");
                const refund = refunds.refundOf(tx);
                const links = refunds.linksOf(tx);
                const undoableLinks = refunds.undoableLinks(links);
                const onUnlink = undoableLinks.length > 0 ? () => void refunds.unlink(undoableLinks) : null;
                const unlinkedAmount = tx.amount - links.reduce((sum, link) => sum + link.amount, 0);
                let monthMove: { origIdx: number; curIdx: number } | null = null;
                if (monthMoves) {
                  const d = new Date(tx.date);
                  const origIdx = d.getFullYear() * 12 + d.getMonth();
                  // A part without a move of its own is counted where its
                  // whole transaction was moved to.
                  const override = overrideByRow.get(txKey) ?? overrideByRow.get(wholeRowKey(tx));
                  const curIdx = override
                    ? override.override_year * 12 + (override.override_month - 1)
                    : origIdx;
                  monthMove = { origIdx, curIdx };
                }
                const moveTo = (idx: number) =>
                  monthOverrideMutation.mutate({
                    tx,
                    fromYear: Math.floor((monthMove?.curIdx ?? idx) / 12),
                    fromMonth: ((monthMove?.curIdx ?? idx) % 12) + 1,
                    year: Math.floor(idx / 12),
                    month: (idx % 12) + 1,
                  });

                return (
                  <div key={txKey} data-tx-key={txKey}>
                    <div
                      data-testid="recent-tx-row"
                      className={`flex items-center gap-2 py-1 px-2 rounded-lg hover:bg-[var(--surface-light)]/40 transition-colors sm:cursor-default cursor-pointer ${actionsOpen ? "bg-[var(--surface-light)]/30" : ""}`}
                      onClick={() => {
                        // On mobile (< sm), tapping the row stands in for the
                        // "more actions" button the row has no space for.
                        if (window.innerWidth < 640) toggleActions(tx);
                      }}
                    >
                      <span className="text-lg flex-shrink-0 w-7 text-center">{icon || "?"}</span>
                      {/* Description and category/tag stack instead of
                          sharing one line. Side by side, the label was
                          `flex-shrink-0`, so a long "Category / Tag" pair
                          squeezed the description down to its ellipsis — and
                          even letting both shrink only split a column barely
                          wider than the label itself. */}
                      <div className="flex-1 min-w-0">
                        {!!tx.description && (
                          <p
                            className="text-sm truncate leading-tight"
                            title={tx.description}
                            dir="auto"
                          >
                            {tx.description}
                          </p>
                        )}
                        {!!tx.category && (
                          <p
                            data-testid="recent-tx-meta"
                            className="text-2xs text-[var(--text-muted)] truncate leading-tight"
                            title={`${tx.category}${tx.tag ? ` / ${tx.tag}` : ""}`}
                            dir="auto"
                          >
                            {tx.category}{tx.tag ? ` / ${tx.tag}` : ""}
                          </p>
                        )}
                        {/* One line at rest; the open row shows it in full. */}
                        {!!tx.note && !actionsOpen && <NoteLine note={tx.note} className="mt-0.5 text-2xs" />}
                      </div>
                      {/* Quick actions — hidden on small mobile, visible on sm+.
                          Everything else lives behind the "more" toggle. */}
                      <div className="hidden sm:grid grid-cols-4 flex-shrink-0 w-[128px]">
                        <button
                          className={`w-[32px] h-[32px] flex items-center justify-center rounded-md transition-colors ${isEditing ? "bg-[var(--primary)]/20 text-[var(--primary-text)]" : "text-[var(--text-muted)]/40 hover:text-white hover:bg-[var(--surface-light)]"}`}
                          title={t("tooltips.editCategoryTag")}
                          onClick={(e) => { e.stopPropagation(); if (isEditing) closeEditor(); else openEditor(tx); }}
                        >
                          <Tag size={13} />
                        </button>
                        <button
                          className="w-[32px] h-[32px] flex items-center justify-center rounded-md text-[var(--text-muted)]/40 hover:text-white hover:bg-[var(--surface-light)] transition-colors"
                          title={splitLabel}
                          onClick={(e) => { e.stopPropagation(); setSplittingTransaction(tx); }}
                        >
                          <Split size={13} />
                        </button>
                        {tx.amount < 0 ? (
                          refund ? (
                            <RefundStateMark
                              refund={refund}
                              className="w-[32px] h-[32px] flex items-center justify-center"
                            />
                          ) : (
                            <button
                              className="w-[32px] h-[32px] flex items-center justify-center rounded-md text-amber-400/40 hover:text-amber-400 hover:bg-amber-500/20 transition-colors"
                              title={t("tooltips.markPendingRefund")}
                              onClick={(e) => { e.stopPropagation(); refunds.mark(tx); }}
                              disabled={refunds.isMarking(tx)}
                            >
                              <RefreshCw size={13} />
                            </button>
                          )
                        ) : links.length > 0 ? (
                          <RefundLinkButton
                            links={links}
                            className="w-[32px] h-[32px] flex items-center justify-center rounded-md"
                            iconSize={13}
                            onUnlink={onUnlink}
                            disabled={refunds.isUnlinking(links)}
                          />
                        ) : (
                          <button
                            className="w-[32px] h-[32px] flex items-center justify-center rounded-md text-emerald-400/40 hover:text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                            title={t("tooltips.linkAsRefund")}
                            onClick={(e) => { e.stopPropagation(); setLinkingTransaction(tx); }}
                          >
                            <Link2 size={13} />
                          </button>
                        )}
                        <button
                          className={`w-[32px] h-[32px] flex items-center justify-center rounded-md transition-colors ${actionsOpen ? "bg-[var(--surface-light)] text-white" : "text-[var(--text-muted)]/40 hover:text-white hover:bg-[var(--surface-light)]"}`}
                          title={t("tooltips.moreActions")}
                          aria-label={t("tooltips.moreActions")}
                          aria-expanded={actionsOpen}
                          onClick={(e) => { e.stopPropagation(); toggleActions(tx); }}
                        >
                          <MoreHorizontal size={13} />
                        </button>
                      </div>
                      {/* Every row of a monthly-budget list keeps this slot,
                          moved or not, so the badge never shifts one row's
                          action and amount columns out of line. */}
                      {monthMove && (
                        <span
                          data-testid="recent-tx-month-slot"
                          className="flex-shrink-0 w-[14px] text-amber-400"
                        >
                          {monthMove.curIdx !== monthMove.origIdx && (
                            <span
                              data-testid="recent-tx-month-moved"
                              title={t("budget.monthMove.movedBadge", {
                                from: monthIndexLabel(monthMove.origIdx),
                                to: monthIndexLabel(monthMove.curIdx),
                              })}
                            >
                              <CalendarClock size={13} />
                            </span>
                          )}
                        </span>
                      )}
                      <div className="flex-shrink-0 w-[80px] text-end">
                        <span
                          className={`block text-sm font-semibold tabular-nums ${
                            isPositive ? "text-emerald-400" : "text-rose-400"
                          }`}
                          dir="ltr"
                        >
                          {isPositive ? "+" : ""}
                          {formatCurrency(tx.amount)}
                        </span>
                        {/* A pool counts a refunded purchase net of its
                            refund but lists it gross; say what it counts for. */}
                        {tx.net_amount != null && (
                          <span
                            data-testid="tx-net-amount"
                            className="block text-2xs leading-tight text-[var(--text-muted)]"
                            dir="auto"
                          >
                            {tx.amount > 0
                              ? t("transactions.table.refundNetted")
                              : t("transactions.table.afterRefunds", {
                                  amount: formatCurrency(tx.net_amount),
                                })}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Full action bar — the same set the transactions table
                        offers per row, opened by the "more" button (or by
                        tapping the row on mobile). */}
                    {actionsOpen && (
                      <div
                        data-testid="recent-tx-actions"
                        className="flex flex-wrap items-center gap-1 mx-2 mb-1 p-1.5 rounded-lg bg-[var(--surface-light)]/40 border border-[var(--surface-light)] animate-in fade-in slide-in-from-top-1 duration-150"
                      >
                        {/* The note is the panel's first line, edge to edge
                            with the actions under it; without one, "Note" is
                            one of those actions. */}
                        {(!!tx.note || noteOpen) && (
                          <div
                            data-testid="recent-tx-note"
                            className="basis-full border-b border-[var(--surface-light)] pb-1"
                          >
                            <TransactionNote
                              transaction={tx}
                              variant="panel"
                              startEditing={noteOpen}
                              onDone={() => setNoteTxKey(null)}
                            />
                          </div>
                        )}
                        <button
                          className={`${ACTION_BUTTON_CLASS} ${isEditing ? "bg-[var(--primary)]/20 text-[var(--primary-text)]" : "text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]"}`}
                          onClick={(e) => { e.stopPropagation(); if (isEditing) closeEditor(); else openEditor(tx); }}
                        >
                          <Tag size={13} className="shrink-0" />
                          {t("common.tag")}
                        </button>
                        <button
                          className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)] disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)] disabled:cursor-not-allowed`}
                          title={t("transactions.bulk.clearCategoryTag")}
                          aria-label={t("transactions.bulk.clearCategoryTag")}
                          disabled={!hasTagging || clearingTagging.isPending(txKey)}
                          onClick={(e) => { e.stopPropagation(); clearTaggingMutation.mutate(tx); }}
                        >
                          <Eraser size={13} className="shrink-0" />
                          {t("common.clear")}
                        </button>
                        <RuleQuickAction
                          transactions={[tx]}
                          stagedCategory={isEditing ? stagedCategory : tx.category}
                          stagedTag={isEditing ? stagedTag : tx.tag}
                          variant="compact"
                        />
                        <button
                          className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]`}
                          onClick={(e) => { e.stopPropagation(); setSplittingTransaction(tx); }}
                        >
                          <Split size={13} className="shrink-0" />
                          {ofSplit ? t("transactions.splitPart.edit") : t("common.split")}
                        </button>
                        {ofSplit && (
                          <button
                            className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]`}
                            onClick={(e) => { e.stopPropagation(); void undoSplit(tx); }}
                          >
                            <Undo2 size={13} className="shrink-0" />
                            {t("transactions.splitPart.undo")}
                          </button>
                        )}
                        <GoalLinkAction transaction={tx} variant="compact" />
                        {tx.amount < 0 ? (
                          refund ? (
                            <RefundStateButton
                              refund={refund}
                              className={ACTION_BUTTON_CLASS}
                              iconSize={13}
                              labelled
                              onRemove={() => void refunds.remove(refund)}
                              disabled={refunds.isRemoving(refund)}
                            />
                          ) : (
                            <button
                              className={`${ACTION_BUTTON_CLASS} text-amber-400/70 hover:text-amber-400 hover:bg-amber-500/20`}
                              onClick={(e) => { e.stopPropagation(); refunds.mark(tx); }}
                              disabled={refunds.isMarking(tx)}
                            >
                              <RefreshCw size={13} className="shrink-0" />
                              {t("common.refund")}
                            </button>
                          )
                        ) : (
                          <>
                            {links.length > 0 && (
                              <RefundLinkButton
                                links={links}
                                className={ACTION_BUTTON_CLASS}
                                iconSize={13}
                                labelled
                                onUnlink={onUnlink}
                                disabled={refunds.isUnlinking(links)}
                              />
                            )}
                            {(links.length === 0 || unlinkedAmount > 0.005) && (
                              <button
                                className={`${ACTION_BUTTON_CLASS} text-emerald-400/70 hover:text-emerald-400 hover:bg-emerald-500/20`}
                                title={
                                  links.length > 0
                                    ? `${t("tooltips.linkAsRefund")} (${formatCurrency(unlinkedAmount)})`
                                    : undefined
                                }
                                onClick={(e) => { e.stopPropagation(); setLinkingTransaction(tx); }}
                              >
                                <Link2 size={13} className="shrink-0" />
                                {t("common.link")}
                              </button>
                            )}
                          </>
                        )}
                        {monthMove && (
                          <>
                            <button
                              className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)] disabled:opacity-40 disabled:cursor-not-allowed`}
                              title={t("budget.monthMove.toPrevMonth")}
                              disabled={monthMove.curIdx < monthMove.origIdx || monthOverrideMutation.isPending}
                              onClick={(e) => { e.stopPropagation(); moveTo(monthMove.curIdx - 1); }}
                            >
                              <CalendarMinus size={13} className="shrink-0" />
                              {t("budget.monthMove.prevShort")}
                            </button>
                            <button
                              className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)] disabled:opacity-40 disabled:cursor-not-allowed`}
                              title={t("budget.monthMove.toNextMonth")}
                              disabled={monthMove.curIdx > monthMove.origIdx || monthOverrideMutation.isPending}
                              onClick={(e) => { e.stopPropagation(); moveTo(monthMove.curIdx + 1); }}
                            >
                              <CalendarPlus size={13} className="shrink-0" />
                              {t("budget.monthMove.nextShort")}
                            </button>
                          </>
                        )}
                        <button
                          className={`${ACTION_BUTTON_CLASS} ${detailsOpen ? "bg-[var(--primary)]/20 text-[var(--primary-text)]" : "text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]"}`}
                          aria-expanded={detailsOpen}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailsTxKey(detailsOpen ? null : txKey);
                          }}
                        >
                          <Info size={13} className="shrink-0" />
                          {t("common.details")}
                        </button>
                        {!tx.note && !noteOpen && !!noteTarget(tx) && (
                          <button
                            className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]`}
                            title={t("transactions.note.add")}
                            aria-label={t("transactions.note.add")}
                            onClick={(e) => {
                              e.stopPropagation();
                              setNoteTxKey(txKey);
                            }}
                          >
                            <StickyNote size={13} className="shrink-0" />
                            {t("transactions.note.label")}
                          </button>
                        )}
                        {isManualEntry(tx) && (
                          <>
                            <button
                              className={`${ACTION_BUTTON_CLASS} text-[var(--text-muted)] hover:text-white hover:bg-[var(--surface-light)]`}
                              title={t("tooltips.editTransaction")}
                              onClick={(e) => { e.stopPropagation(); setEditingTransaction(tx); }}
                            >
                              <Pencil size={13} className="shrink-0" />
                              {t("common.edit")}
                            </button>
                            <ActionDivider />
                            <button
                              className={`${ACTION_BUTTON_CLASS} text-rose-400/70 hover:text-rose-400 hover:bg-rose-500/20`}
                              title={t("tooltips.delete")}
                              disabled={deleteMutation.isPending}
                              onClick={(e) => { e.stopPropagation(); void requestDelete(tx); }}
                            >
                              <Trash2 size={13} className="shrink-0" />
                              {t("common.delete")}
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {detailsOpen && (
                      <div className="mx-2 mb-2 rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/20 overflow-hidden">
                        <RecentTransactionDetails tx={tx} />
                      </div>
                    )}

                    {/* Inline tag editing panel — selections are staged in
                        local state and only committed when the user taps Done.
                        This keeps the row's icon/label stable during editing
                        and avoids firing a mutation per dropdown change. */}
                    {isEditing && categories && (
                      <div
                        data-testid="recent-tx-editor"
                        className="mx-2 mb-2 ms-11 rounded-lg border border-[var(--surface-light)] bg-[var(--surface-light)]/20 overflow-hidden"
                      >
                        <div className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-end sm:gap-3">
                          <div className="min-w-0 sm:flex-1">
                            <label id={`${fieldId}-category-label`} htmlFor={`${fieldId}-category`} className="type-label text-[var(--text-muted)] mb-1 block">{t("common.category")}</label>
                            <SelectDropdown
                              id={`${fieldId}-category`}
                              options={Object.keys(categories).map((c) => ({ label: c, value: c }))}
                              value={stagedCategory}
                              onChange={(cat) => {
                                setStagedCategory(cat);
                                if (stagedTag && !(categories[cat] || []).includes(stagedTag)) {
                                  setStagedTag("");
                                }
                              }}
                              placeholder={t("common.select")}
                              size="sm"
                              onCreateNew={async (name) => {
                                const formatted = await createCategory(name);
                                setStagedCategory(formatted);
                                setStagedTag("");
                              }}
                            />
                          </div>
                          <div className="min-w-0 sm:flex-1">
                            <label id={`${fieldId}-tag-label`} htmlFor={`${fieldId}-tag`} className="type-label text-[var(--text-muted)] mb-1 block">{t("common.tag")}</label>
                            <SelectDropdown
                              id={`${fieldId}-tag`}
                              options={
                                stagedCategory && categories[stagedCategory]
                                  ? categories[stagedCategory].map((tagName: string) => ({ label: tagName, value: tagName }))
                                  : []
                              }
                              value={stagedTag}
                              onChange={setStagedTag}
                              placeholder={t("common.select")}
                              size="sm"
                              onCreateNew={
                                stagedCategory
                                  ? async (name) => {
                                      const formatted = await createTag(stagedCategory, name);
                                      setStagedTag(formatted);
                                    }
                                  : undefined
                              }
                            />
                          </div>
                          <button
                            className="self-end shrink-0 px-2.5 py-1 text-2xs font-medium rounded-md bg-[var(--primary-solid)] text-white hover:bg-[var(--primary-solid-hover)] transition-colors sm:mb-0.5"
                            onClick={() => commitEdit(tx)}
                          >
                            {t("dashboard.done")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Fragment>
        ))}

        {/* Sentinel element for infinite scroll */}
        <div ref={sentinelRef} className="h-1" />

        {hasMore && (
          <div className="flex justify-center py-2">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <div className="w-4 h-4 border-2 border-[var(--primary)]/30 border-t-[var(--primary)] rounded-full animate-spin" />
              {t("common.loading")}
            </div>
          </div>
        )}
        {feedCapped && <ScrollToTopButton scrollerRef={feedRef} />}
      </div>
      {feedCapped && <PageScrollEdges />}
      </div>

      {/* Split Transaction Modal */}
      {splittingTransaction && (
        <SplitTransactionModal
          transaction={splittingTransaction}
          onClose={() => setSplittingTransaction(null)}
        />
      )}

      {/* Manual transaction editor */}
      {editingTransaction && (
        <TransactionEditorModal
          transaction={editingTransaction}
          onClose={() => setEditingTransaction(null)}
          onSuccess={() => setEditingTransaction(null)}
        />
      )}

      {/* Link Refund Modal (for positive/income transactions) */}
      {linkingTransaction && (
        <LinkRefundModal
          isOpen={!!linkingTransaction}
          onClose={() => setLinkingTransaction(null)}
          refundTransaction={linkingTransaction}
        />
      )}
    </div>
  );
}

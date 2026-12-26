import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { ArrowLeftRight, PartyPopper, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatCurrency } from "../../utils/numberFormatting";
import {
  pendingRefundsApi,
  transactionsApi,
  type PendingRefund,
  type RefundLink,
  type RefundSource,
} from "../../services/api";
import type { Transaction } from "../../types/transaction";
import { LinkRefundModal } from "../modals/LinkRefundModal";
import { EditRefundAmountModal } from "./refunds/EditRefundAmountModal";
import { RefundTagMismatchNotice } from "./RefundTagMismatchNotice";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { useEntryState } from "../../hooks/useEntryState";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useLinkRefund } from "../../hooks/useLinkRefund";
import { useTransactionNote } from "../../hooks/useTransactionNote";
import type { TransactionsLinkState } from "../../hooks/useTransactionsService";
import { qkPrefix } from "../../services/queryKeys";
import {
  REFUND_WRITE_PLAN,
  cancelPendingRefund,
  closePendingRefund,
  patchRefundLink,
  reopenPendingRefund,
} from "../../writePlans";
import { LoadingSpinner } from "../common/LoadingSpinner";
import { LeftoverMoney } from "./refunds/LeftoverMoney";
import { RefundCard } from "./refunds/RefundCard";
import {
  EPS,
  isOpenRefund,
  remainingOf,
  sourceKey,
  suggestMatches,
  suggestionKey,
  type RefundMatch,
} from "./refunds/refundMatching";
import { useDismissedSuggestions } from "./refunds/useDismissedSuggestions";

type Tab = "waiting" | "history";

const onlyIncoming = (rows: Transaction[]) => rows.filter((row) => row.amount > 0);

const matchesQuery = (refund: PendingRefund, query: string) =>
  [
    refund.description,
    refund.notes,
    refund.account_name,
    refund.provider,
    refund.category,
    refund.tag,
    ...(refund.links?.map((link) => link.description) ?? []),
  ].some((field) => field?.toLowerCase().includes(query));

/**
 * The Refunds view: a to-do list of the money still owed back.
 *
 * It opens on what is waiting, most actionable first — a refund whose money
 * looks like it has already arrived carries that transaction on its card,
 * linked in one click — and keeps everything finished in History. Each card
 * shows what is owed, what came back and how long it has been, so nothing
 * needs expanding or hovering to be read.
 */
const RefundsView: React.FC = () => {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const confirm = useConfirm();
  const notify = useNotify();
  const navigate = useNavigate();
  const [linkingRefund, setLinkingRefund] = useState<PendingRefund | null>(null);
  const [editingRefund, setEditingRefund] = useState<PendingRefund | null>(null);
  const [linkingSource, setLinkingSource] = useState<RefundSource | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [tab, setTab] = useEntryState<Tab>("refunds.tab", "waiting");
  const dismissed = useDismissedSuggestions();

  const { data: refunds, isPending } = useQuery({
    queryKey: qk.pendingRefunds.all(),
    queryFn: () => pendingRefundsApi.getAll().then((res) => res.data),
  });

  const { data: refundSources } = useQuery({
    queryKey: qk.pendingRefunds.sources(),
    queryFn: () => pendingRefundsApi.getRefundSources().then((res) => res.data),
  });

  // The merged list the Transactions page reads too: suggestions come off it.
  const { data: incoming } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: () => transactionsApi.getAll().then((res) => res.data as Transaction[]),
    select: onlyIncoming,
  });

  const nameOf = (refund: PendingRefund) =>
    refund.description || t("transactions.refunds.unknownExpense");

  // Each answers on click; the mutation cache refreshes after it, following
  // the refund plan.
  const refundWrite = (restore: () => void) => ({ refresh: REFUND_WRITE_PLAN, restore });
  const closeMutation = useMutation({
    mutationFn: (id: number) => pendingRefundsApi.close(id),
    onMutate: (id) => refundWrite(closePendingRefund(queryClient, qk.pendingRefunds.all(), id)),
    onError: (_error, _id, context) => context?.restore(),
  });
  const reopenMutation = useMutation({
    mutationFn: (refund: PendingRefund) => pendingRefundsApi.reopen(refund.id),
    onMutate: (refund) =>
      refundWrite(reopenPendingRefund(queryClient, qk.pendingRefunds.all(), refund)),
    onSuccess: (_data, refund) =>
      notify.success(t("transactions.refunds.reopened", { name: nameOf(refund) })),
    onError: (_error, _refund, context) => context?.restore(),
  });
  const cancelMutation = useMutation({
    mutationFn: (id: number) => pendingRefundsApi.cancel(id),
    onMutate: (id) => refundWrite(cancelPendingRefund(queryClient, qk.pendingRefunds.all(), id)),
    onError: (_error, _id, context) => context?.restore(),
  });
  const unlinkMutation = useMutation({
    mutationFn: (linkId: number) => pendingRefundsApi.unlinkRefund(linkId),
    onMutate: (linkId) =>
      refundWrite(patchRefundLink(queryClient, qk.pendingRefunds.all(), { unlink: linkId })),
    onError: (_error, _linkId, context) => context?.restore(),
  });

  // A note is shown at once and reaches nothing but the refund lists.
  const notesOnly = { only: [qkPrefix.pendingRefunds] };
  const saveTransactionNote = useTransactionNote();
  const notesMutation = useMutation({
    mutationFn: (params: { id: number; notes: string }) =>
      pendingRefundsApi.updateNotes(params.id, params.notes),
    onMutate: ({ id, notes }) => {
      const key = qk.pendingRefunds.all();
      const before = queryClient.getQueryData<PendingRefund[]>(key);
      queryClient.setQueryData<PendingRefund[]>(key, (old) =>
        old?.map((r) => (r.id === id ? { ...r, notes: notes || undefined } : r)),
      );
      return { refresh: notesOnly, restore: () => queryClient.setQueryData(key, before) };
    },
    onError: (_error, _params, context) => context?.restore(),
  });

  // Whether a part-linked transaction's remainder is still offered for
  // linking. Only that one flag is patched and put back, so a burst
  // ("Dismiss all") cannot have one write's undo take the others with it.
  const leftoverMutation = useMutation({
    mutationFn: (params: {
      refund_source: string;
      refund_transaction_id: number;
      dismissed: boolean;
    }) => pendingRefundsApi.setLeftoverDismissed(params),
    onMutate: ({ refund_source, refund_transaction_id, dismissed }) => {
      const key = qk.pendingRefunds.sources();
      const setFlag = (value: boolean) =>
        queryClient.setQueryData<RefundSource[]>(key, (old) =>
          old?.map((s) =>
            s.refund_source === refund_source && s.refund_transaction_id === refund_transaction_id
              ? { ...s, leftover_dismissed: value }
              : s,
          ),
        );
      setFlag(dismissed);
      return { refresh: notesOnly, restore: () => setFlag(!dismissed) };
    },
    onError: (_error, _params, context) => context?.restore(),
  });

  // The one-click link on a suggestion: the card moves as the request goes
  // out, and a toast says where it went once the server agrees.
  const { link: linkRefund } = useLinkRefund({
    onLinked: (request) => {
      const linked = queryClient
        .getQueryData<PendingRefund[]>(qk.pendingRefunds.all())
        ?.find((refund) => refund.id === request.pendingId);
      const name = linked?.description || t("transactions.refunds.unknownExpense");
      notify.success(
        linked && !isOpenRefund(linked)
          ? t("transactions.refunds.linkedSettled", { name })
          : t("transactions.refunds.linkedPartial", {
              name,
              amount: formatCurrency(request.amount),
            }),
      );
    },
  });

  const summary = useMemo(() => {
    const all = refunds ?? [];
    const open = all.filter(isOpenRefund);
    const outstanding = open.reduce((sum, r) => sum + remainingOf(r), 0);
    const received = all.reduce((sum, r) => sum + (r.total_refunded ?? 0), 0);
    return {
      openCount: open.length,
      historyCount: all.length - open.length,
      outstanding,
      received,
      expected: outstanding + received,
    };
  }, [refunds]);

  const suggestions = useMemo(
    () => suggestMatches(refunds ?? [], incoming ?? [], dismissed.keys),
    [refunds, incoming, dismissed.keys],
  );

  const sourcesByKey = useMemo(() => {
    const map = new Map<string, RefundSource>();
    refundSources?.forEach((source) =>
      map.set(sourceKey(source.refund_source, source.refund_transaction_id), source),
    );
    return map;
  }, [refundSources]);

  // Incoming transactions linked for only part of their amount: the rest is
  // refund money that no purchase has claimed yet.
  const leftovers = useMemo(
    () => (refundSources ?? []).filter((source) => (source.available ?? 0) > EPS),
    [refundSources],
  );

  const query = searchQuery.trim().toLowerCase();
  const { shown, elsewhere } = useMemo(() => {
    const all = (refunds ?? []).filter((r) => !query || matchesQuery(r, query));
    const inTab = (r: PendingRefund) => isOpenRefund(r) === (tab === "waiting");
    const byDate = (a: PendingRefund, b: PendingRefund) =>
      (b.date ?? "").localeCompare(a.date ?? "");
    return {
      shown: all
        .filter(inTab)
        .sort(
          (a, b) =>
            Number(suggestions.has(b.id)) - Number(suggestions.has(a.id)) || byDate(a, b),
        ),
      elsewhere: all.filter((r) => !inTab(r)).length,
    };
  }, [refunds, query, tab, suggestions]);

  if (isPending) return <LoadingSpinner label={t("transactions.refunds.loading")} />;

  const handleUnlink = async (link: RefundLink) => {
    const ok = await confirm({
      title: t("transactions.refunds.unlinkTitle"),
      message: t("transactions.refunds.confirmUnlink", { amount: formatCurrency(link.amount) }),
      confirmLabel: t("transactions.refunds.unlink"),
      isDestructive: true,
    });
    if (ok) unlinkMutation.mutate(link.id);
  };

  const handleClose = async (refund: PendingRefund) => {
    const ok = await confirm({
      title: t("transactions.refunds.closeTitle", { name: nameOf(refund) }),
      message: t("transactions.refunds.confirmClose", {
        amount: formatCurrency(remainingOf(refund)),
      }),
      confirmLabel: t("transactions.refunds.closeRefund"),
    });
    if (ok) closeMutation.mutate(refund.id);
  };

  const handleCancel = async (refund: PendingRefund) => {
    const ok = await confirm({
      title: t("transactions.refunds.cancelTitle", { name: nameOf(refund) }),
      message:
        refund.status === "closed" && !refund.total_refunded
          ? t("transactions.refunds.confirmCancelNotRefunded")
          : t("transactions.refunds.confirmCancel"),
      confirmLabel: t("transactions.refunds.menu.cancel"),
      isDestructive: true,
    });
    if (ok) cancelMutation.mutate(refund.id);
  };

  const handleLinkMatch = (refund: PendingRefund, match: RefundMatch) => {
    void linkRefund(
      { pendingId: refund.id, refund: match.transaction, amount: match.amount },
      refund,
    );
  };

  const tabs: { value: Tab; label: string; count: number }[] = [
    { value: "waiting", label: t("transactions.refunds.tabWaiting"), count: summary.openCount },
    { value: "history", label: t("transactions.refunds.tabHistory"), count: summary.historyCount },
  ];
  const recoveredPct =
    summary.expected > 0 ? Math.min(100, (summary.received / summary.expected) * 100) : 0;
  const hasAny = (refunds?.length ?? 0) > 0;

  return (
    <div className="@container space-y-3 md:space-y-4">
      {!hasAny ? (
        <div className="w-full rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] px-4 py-12 text-center">
          <ArrowLeftRight size={40} className="mx-auto mb-3 text-[var(--text-muted)] opacity-40" />
          <p className="type-card-title text-[var(--text-default)]">
            {t("transactions.refunds.noExpectations")}
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[var(--text-muted)]">
            {t("transactions.refunds.markExpenses")}
          </p>
          <button
            type="button"
            onClick={() =>
              navigate("/transactions", {
                state: { service: "all" } satisfies TransactionsLinkState,
              })
            }
            className="mt-4 rounded-lg bg-[var(--primary-solid)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
          >
            {t("transactions.refunds.goToTransactions")}
          </button>
        </div>
      ) : (
        <>
          {/* ── What is owed, and how much of it is back ── */}
          <section
            data-testid="refunds-summary"
            className="grid w-full grid-cols-2 gap-x-4 gap-y-3 rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-4 md:p-5 lg:grid-cols-[auto_auto_minmax(0,1fr)] lg:items-center lg:gap-x-10"
          >
            <div className="min-w-0">
              <p className="type-label text-[var(--text-muted)]">
                {t("transactions.refunds.outstanding")}
              </p>
              <p className="type-figure mt-0.5 text-amber-400">
                {formatCurrency(summary.outstanding)}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {t("transactions.refunds.waitingCount", { count: summary.openCount })}
              </p>
            </div>
            <div className="min-w-0">
              <p className="type-label text-[var(--text-muted)]">
                {t("transactions.refunds.received")}
              </p>
              <p className="type-figure mt-0.5 text-emerald-400">
                {formatCurrency(summary.received)}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {t("transactions.refunds.ofExpected", { amount: formatCurrency(summary.expected) })}
              </p>
            </div>
            <div className="col-span-2 min-w-0 lg:col-span-1">
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-light)]">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all"
                  style={{ width: `${recoveredPct}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                {t("transactions.refunds.recoveredPct", { pct: Math.round(recoveredPct) })}
              </p>
            </div>
          </section>

          <RefundTagMismatchNotice refunds={refunds} />

          <LeftoverMoney
            leftovers={leftovers}
            onLink={setLinkingSource}
            onSetDismissed={(sources, dismissed) =>
              sources.forEach((source) =>
                leftoverMutation.mutate({
                  refund_source: source.refund_source,
                  refund_transaction_id: source.refund_transaction_id,
                  dismissed,
                }),
              )
            }
          />

          {/* ── Waiting / History, and search ── */}
          <div className="flex w-full flex-col gap-2 rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] p-1.5 sm:flex-row sm:items-center">
            <div className="flex flex-1 gap-1">
              {tabs.map(({ value, label, count }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTab(value)}
                  aria-pressed={tab === value}
                  className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors sm:flex-none sm:px-5 ${
                    tab === value
                      ? "bg-[var(--surface-light)] text-[var(--text-default)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-default)]"
                  }`}
                >
                  {label}{" "}
                  <span className="ms-1 rounded-full bg-[var(--background)]/60 px-1.5 py-0.5 text-xs font-normal">
                    {count}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative sm:w-72">
              <Search
                size={15}
                className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
              />
              <input
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                type="search"
                placeholder={t("transactions.refunds.searchPlaceholder")}
                aria-label={t("transactions.refunds.searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-xl border border-[var(--surface-light)] bg-[var(--background)] py-2 pe-3 ps-9 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
              />
            </div>
          </div>

          {shown.length > 0 ? (
            <div
              className={`grid grid-cols-1 gap-3 @min-[56rem]:grid-cols-2 @min-[96rem]:grid-cols-3 ${
                tab === "history" ? "items-start" : ""
              }`}
            >
              {shown.map((refund) => (
                <RefundCard
                  key={refund.id}
                  refund={refund}
                  match={suggestions.get(refund.id)}
                  sources={sourcesByKey}
                  onLink={() => setLinkingRefund(refund)}
                  onLinkMatch={(match) => handleLinkMatch(refund, match)}
                  onDismissMatch={(match) =>
                    dismissed.dismiss(suggestionKey(refund, match.transaction))
                  }
                  onClose={() => handleClose(refund)}
                  onReopen={() => reopenMutation.mutate(refund)}
                  onEditAmount={() => setEditingRefund(refund)}
                  onCancel={() => handleCancel(refund)}
                  onUnlink={handleUnlink}
                  onSaveNote={(note) => notesMutation.mutate({ id: refund.id, notes: note })}
                  onSaveSourceNote={(link, note) =>
                    saveTransactionNote(
                      { source: link.refund_source, unique_id: String(link.refund_transaction_id) },
                      note,
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <div className="w-full rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] px-4 py-10 text-center text-[var(--text-muted)]">
              {query ? (
                <>
                  <Search size={32} className="mx-auto mb-3 opacity-40" />
                  <p className="text-sm">{t("transactions.refunds.noMatches")}</p>
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="mt-2 rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/10"
                  >
                    {t("common.clearSearch")}
                  </button>
                  {elsewhere > 0 && (
                    <button
                      type="button"
                      onClick={() => setTab(tab === "waiting" ? "history" : "waiting")}
                      className="mt-3 rounded-lg bg-[var(--surface-light)]/60 px-3.5 py-2 text-sm font-medium text-[var(--text-default)] transition-colors hover:bg-[var(--surface-light)]"
                    >
                      {tab === "waiting"
                        ? t("transactions.refunds.matchesInHistory", { count: elsewhere })
                        : t("transactions.refunds.matchesInWaiting", { count: elsewhere })}
                    </button>
                  )}
                </>
              ) : tab === "waiting" ? (
                <>
                  <PartyPopper size={32} className="mx-auto mb-3 text-emerald-400 opacity-80" />
                  <p className="text-sm font-medium text-[var(--text-default)]">
                    {t("transactions.refunds.allCaughtUp")}
                  </p>
                  <p className="mt-1 text-xs">{t("transactions.refunds.markExpenses")}</p>
                </>
              ) : (
                <p className="text-sm">{t("transactions.refunds.noHistory")}</p>
              )}
            </div>
          )}
        </>
      )}

      {linkingRefund && (
        <LinkRefundModal
          isOpen={!!linkingRefund}
          onClose={() => setLinkingRefund(null)}
          pendingRefund={linkingRefund}
        />
      )}
      {editingRefund && (
        <EditRefundAmountModal refund={editingRefund} onClose={() => setEditingRefund(null)} />
      )}
      {linkingSource && (
        <LinkRefundModal
          isOpen={!!linkingSource}
          onClose={() => setLinkingSource(null)}
          refundTransaction={{
            unique_id: String(linkingSource.refund_transaction_id),
            source: linkingSource.refund_source,
            amount: linkingSource.transaction_amount ?? linkingSource.total_allocated,
            description: linkingSource.description,
            date: linkingSource.date ?? "",
          }}
        />
      )}
    </div>
  );
};

export default RefundsView;

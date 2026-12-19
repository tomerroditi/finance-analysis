import React, { useMemo, useState } from "react";
import { NoteLine } from "../transactions/TransactionNote";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { X, Link2, Search, Check } from "lucide-react";
import { pendingRefundsApi, transactionsApi, type PendingRefund } from "../../services/api";
import { humanizeProvider, humanizeService } from "../../utils/textFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatRecentDate } from "../../utils/dateFormatting";
import { useScrollLock } from "../../hooks/useScrollLock";
import { useBackToClose } from "../../hooks/useBackToClose";
import type { Transaction } from "../../types/transaction";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { linkErrorDetail, useLinkRefund } from "../../hooks/useLinkRefund";
import { PendingButton } from "../common/PendingButton";
import { NumberInput } from "../common/NumberInput";
import {
  EPS,
  allocationsOf,
  availableOf,
  isOpenRefund,
  isRarelyARefund,
  matchRefund,
  remainingOf,
  transactionKey,
  type RefundMatch,
} from "../transactions/refunds/refundMatching";

interface RefundTransactionInfo {
  id: string | number;
  source: string;
  amount: number;
  description: string;
  category?: string | null;
  tag?: string | null;
  splitId?: number | null;
}

interface LinkRefundModalProps {
  isOpen: boolean;
  onClose: () => void;
  // Mode 1: Linking a refund transaction TO a pending refund (from TransactionsTable)
  refundTransaction?: RefundTransactionInfo;
  // Mode 2: Linking a pending refund TO a refund transaction (from the Refunds view)
  pendingRefund?: PendingRefund;
}

const incomingNewestFirst = (data: Transaction[]) =>
  data
    .filter((txn) => txn.amount > 0)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

const sameRow = (a: Transaction | null, b: Transaction) =>
  !!a && transactionKey(a) === transactionKey(b) && (a.split_id ?? null) === (b.split_id ?? null);

const CANDIDATE =
  "relative w-full rounded-xl border p-3 text-start transition-colors";
const candidateTone = (selected: boolean, suggested: boolean) =>
  selected
    ? "border-emerald-500 bg-emerald-500/10"
    : suggested
      ? "border-emerald-500/45 bg-[var(--surface-base)] hover:border-emerald-400"
      : "border-[var(--surface-light)] bg-[var(--surface-base)] hover:border-[var(--text-muted)]";

export const LinkRefundModal: React.FC<LinkRefundModalProps> = ({
  isOpen,
  onClose,
  refundTransaction,
  pendingRefund,
}) => {
  const { t } = useTranslation();
  useScrollLock(isOpen);
  useBackToClose(isOpen, onClose);
  const qk = useQueryKeys();
  const [selectedPendingId, setSelectedPendingId] = useState<number | null>(null);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [linkAmount, setLinkAmount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [showEverything, setShowEverything] = useState(false);

  const isReverseMode = !!pendingRefund && !refundTransaction;

  // Every tracked refund, read off the list each host of this dialog already
  // holds: the pick list in mode 1, and in both modes how much of every
  // incoming transaction is linked already.
  const { data: allRefunds, isLoading: isLoadingPending } = useQuery({
    queryKey: qk.pendingRefunds.all(),
    queryFn: () => pendingRefundsApi.getAll().then((res) => res.data),
    enabled: isOpen,
  });

  // Mode 2: the incoming transactions a refund can be linked to.
  const { data: allTransactions, isLoading: isLoadingTransactions } = useQuery({
    queryKey: qk.transactions.list(undefined, false),
    queryFn: () => transactionsApi.getAll().then((res) => res.data),
    enabled: isOpen && isReverseMode,
    select: incomingNewestFirst,
  });

  const allocations = useMemo(() => allocationsOf(allRefunds), [allRefunds]);

  // Mode 1's transaction, shaped like a row so it is measured the same way.
  const givenTxn = useMemo<Transaction | null>(
    () =>
      refundTransaction
        ? {
            unique_id: String(refundTransaction.id),
            source: refundTransaction.source,
            amount: refundTransaction.amount,
            description: refundTransaction.description,
            category: refundTransaction.category ?? undefined,
            tag: refundTransaction.tag ?? undefined,
            split_id: refundTransaction.splitId ?? null,
            date: "",
          }
        : null,
    [refundTransaction],
  );
  const givenTxnAvailable = givenTxn ? availableOf(givenTxn, allocations) : 0;

  const isLoading = isReverseMode ? isLoadingTransactions : isLoadingPending;

  const { link, mutation: linkMutation } = useLinkRefund({
    reportsOwnError: true,
    onLinked: onClose,
  });

  if (!isOpen) return null;

  const query = searchQuery.trim().toLowerCase();

  /** Mode 1: the open refunds this money could pay back, likeliest first. */
  const pendingChoices = (allRefunds ?? [])
    .filter(isOpenRefund)
    .filter(
      (p) =>
        !query ||
        [p.description, p.notes, p.account_name, p.provider, p.source_table].some((field) =>
          field?.toLowerCase().includes(query),
        ),
    )
    .map((pending) => ({
      pending,
      match: givenTxn ? matchRefund(pending, givenTxn, givenTxnAvailable) : null,
    }))
    .sort(
      (a, b) =>
        (b.match?.score ?? 0) - (a.match?.score ?? 0) ||
        Number(b.pending.status === "pending") - Number(a.pending.status === "pending"),
    );

  /** Mode 2: incoming transactions with money left to give, likeliest first. */
  const transactionChoices = (allTransactions ?? [])
    .map((txn) => ({ txn, available: availableOf(txn, allocations) }))
    .filter(({ available }) => available > EPS)
    .filter(
      ({ txn }) =>
        !query ||
        [txn.description, txn.desc, txn.note, txn.account_name, txn.provider, txn.source].some((field) =>
          field?.toLowerCase().includes(query),
        ),
    )
    .map(({ txn, available }) => ({
      txn,
      available,
      match: pendingRefund ? matchRefund(pendingRefund, txn, available) : null,
    }))
    .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0));

  // Pay, own transfers and investment money are folded away until asked for
  // or searched: a refund is almost never among them, and they bury the rest.
  const foldRare = !showEverything && !query;
  const shownTransactionChoices = foldRare
    ? transactionChoices.filter(({ txn, match }) => match || !isRarelyARefund(txn))
    : transactionChoices;
  const foldedCount = transactionChoices.length - shownTransactionChoices.length;

  const suggestedTxnCount = transactionChoices.filter((choice) => choice.match).length;
  const suggestedPendingCount = pendingChoices.filter((choice) => choice.match).length;

  const groupHeader = (text: string, starred: boolean) => (
    <div className="mb-1.5 mt-3 px-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)] first:mt-0">
      {starred && <span className="text-emerald-400">★ </span>}
      {text}
    </div>
  );

  const suggestedBadge = (match: RefundMatch) => (
    <span className="ms-2 inline-block rounded-full border border-emerald-500/55 bg-emerald-500/10 px-1.5 py-px align-middle text-[10px] font-bold uppercase tracking-wide text-emerald-400">
      {t("modals.linkRefund.suggestedWhy", {
        reason: t(`transactions.refunds.suggestion.reason.${match.reason}`),
      })}
    </span>
  );

  const selectedPending = (allRefunds ?? []).find((p) => p.id === selectedPendingId);
  const selectedTxnAvailable = selectedTransaction
    ? availableOf(selectedTransaction, allocations)
    : 0;
  const maxLinkAmount = isReverseMode
    ? Math.min(selectedTxnAvailable, pendingRefund ? remainingOf(pendingRefund) : 0)
    : selectedPending
      ? Math.min(givenTxnAvailable, remainingOf(selectedPending))
      : givenTxnAvailable;
  const hasSelection = isReverseMode ? !!selectedTransaction : !!selectedPending;

  const handleLink = () => {
    if (linkAmount <= 0) return;
    if (isReverseMode) {
      if (!selectedTransaction || !pendingRefund) return;
      void link(
        {
          pendingId: pendingRefund.id,
          refundId: selectedTransaction.unique_id || selectedTransaction.id || 0,
          refundSource: selectedTransaction.source || "unknown",
          amount: linkAmount,
          refundSplitId: selectedTransaction.split_id ?? null,
        },
        pendingRefund,
        { category: selectedTransaction.category ?? null, tag: selectedTransaction.tag ?? null },
      );
    } else {
      if (!selectedPending || !refundTransaction) return;
      void link(
        {
          pendingId: selectedPending.id,
          refundId: refundTransaction.id,
          refundSource: refundTransaction.source,
          amount: linkAmount,
          refundSplitId: refundTransaction.splitId ?? null,
        },
        selectedPending,
        { category: refundTransaction.category, tag: refundTransaction.tag },
      );
    }
  };

  const linkError = linkMutation.error ? linkErrorDetail(linkMutation.error) : null;
  const searchLabel = isReverseMode
    ? t("modals.linkRefund.searchTransactions")
    : t("modals.linkRefund.searchPending");

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-refund-title"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-[var(--surface-light)] bg-[var(--surface)] shadow-2xl sm:max-w-lg"
      >
        {/* Header: what is being matched */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--surface-light)] px-4 py-4 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20">
              <Link2 className="h-5 w-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="link-refund-title"
                className="text-base font-semibold text-[var(--text-default)] md:text-lg"
              >
                {t("modals.linkRefund.title")}
              </h2>
              {refundTransaction && (
                <p className="truncate text-sm text-[var(--text-muted)]" dir="auto">
                  {refundTransaction.description
                    ? `${refundTransaction.description} · `
                    : ""}
                  {givenTxnAvailable < refundTransaction.amount
                    ? t("modals.linkRefund.availableOf", {
                        available: formatCurrency(givenTxnAvailable),
                        total: formatCurrency(refundTransaction.amount),
                      })
                    : `${formatCurrency(refundTransaction.amount)} ${t("modals.linkRefund.refundLabel")}`}
                </p>
              )}
              {pendingRefund && (
                <p className="truncate text-sm text-[var(--text-muted)]" dir="auto">
                  {t("modals.linkRefund.owedFor", {
                    amount: formatCurrency(remainingOf(pendingRefund)),
                    name: pendingRefund.description || t("modals.linkRefund.unknownExpense"),
                  })}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-lg p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body: the pick list scrolls; the amount and the button never leave view */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-6">
          <p className="mb-2 text-sm text-[var(--text-muted)]">
            {isReverseMode
              ? t("modals.linkRefund.pickTransaction")
              : t("modals.linkRefund.pickPurchase")}
          </p>
          <div className="relative mb-4">
            <Search
              size={16}
              className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              placeholder={searchLabel}
              aria-label={searchLabel}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-xl border border-[var(--surface-light)] bg-[var(--surface-base)] py-2.5 pe-4 ps-10 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
            />
          </div>

          {isLoading ? (
            <div className="py-8 text-center text-[var(--text-muted)]">
              {t("modals.linkRefund.loading")}
            </div>
          ) : isReverseMode ? (
            transactionChoices.length === 0 ? (
              <div className="py-8 text-center text-[var(--text-muted)]">
                {t("modals.linkRefund.noTransactions")}
              </div>
            ) : (
              <div className="space-y-2">
                {shownTransactionChoices.map(({ txn, available, match }, idx) => {
                  const isSelected = sameRow(selectedTransaction, txn);
                  return (
                    <React.Fragment key={`${transactionKey(txn)}_${txn.split_id ?? ""}`}>
                      {idx === 0 && match && groupHeader(t("modals.linkRefund.suggestedHeader"), true)}
                      {suggestedTxnCount > 0 &&
                        idx === suggestedTxnCount &&
                        groupHeader(t("modals.linkRefund.allIncoming"), false)}
                      <button
                        data-testid={match ? "suggested-candidate" : "candidate"}
                        onClick={() => {
                          setSelectedTransaction(txn);
                          setLinkAmount(
                            Math.round(
                              Math.min(available, pendingRefund ? remainingOf(pendingRefund) : 0) * 100,
                            ) / 100,
                          );
                        }}
                        className={`${CANDIDATE} ${candidateTone(isSelected, !!match)}`}
                      >
                        <div className={`flex items-start justify-between gap-4 ${isSelected ? "pe-7" : ""}`}>
                          <div className="min-w-0 flex-1">
                            <div className="mb-0.5 truncate font-semibold text-[var(--text-default)] rtl:text-right" dir="auto">
                              {txn.description || txn.desc || t("modals.linkRefund.unknownExpense")}
                              {match && suggestedBadge(match)}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
                              <span>{txn.date ? formatRecentDate(txn.date) : t("modals.linkRefund.noDate")}</span>
                              <span>•</span>
                              <span>
                                {txn.provider ? humanizeProvider(txn.provider) : humanizeService(txn.source || "")}
                              </span>
                              {txn.account_name && (
                                <>
                                  <span>•</span>
                                  <span className="max-w-[10rem] truncate" dir="auto">
                                    {txn.account_name}
                                  </span>
                                </>
                              )}
                            </div>
                            {!!txn.note && <NoteLine note={txn.note} wrap className="mt-1 text-xs" />}
                          </div>
                          <div className="shrink-0 text-end">
                            <div className="font-bold text-emerald-400">{formatCurrency(txn.amount)}</div>
                            {available < txn.amount && (
                              <div className="text-xs text-amber-400">
                                {t("modals.linkRefund.availableShort", {
                                  amount: formatCurrency(available),
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                        {isSelected && (
                          <div className="absolute end-3 top-1/2 -translate-y-1/2">
                            <Check className="h-5 w-5 text-emerald-400" />
                          </div>
                        )}
                      </button>
                    </React.Fragment>
                  );
                })}
                {foldedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowEverything(true)}
                    className="w-full rounded-xl border border-dashed border-[var(--surface-light)] px-3 py-2.5 text-sm text-[var(--text-muted)] transition-colors hover:border-[var(--text-muted)] hover:text-[var(--text-default)]"
                  >
                    {t("modals.linkRefund.showFolded", { count: foldedCount })}
                  </button>
                )}
              </div>
            )
          ) : pendingChoices.length === 0 ? (
            <div className="py-8 text-center text-[var(--text-muted)]">
              {t("modals.linkRefund.noPending")}
            </div>
          ) : (
            <div className="space-y-2">
              {pendingChoices.map(({ pending, match }, idx) => {
                const isSelected = selectedPendingId === pending.id;
                return (
                  <React.Fragment key={pending.id}>
                    {idx === 0 && match && groupHeader(t("modals.linkRefund.suggestedPendingHeader"), true)}
                    {suggestedPendingCount > 0 &&
                      idx === suggestedPendingCount &&
                      groupHeader(t("modals.linkRefund.allPending"), false)}
                    <button
                      data-testid={match ? "suggested-candidate" : "candidate"}
                      onClick={() => {
                        setSelectedPendingId(pending.id);
                        setLinkAmount(
                          Math.round(Math.min(givenTxnAvailable, remainingOf(pending)) * 100) / 100,
                        );
                      }}
                      className={`${CANDIDATE} ${candidateTone(isSelected, !!match)}`}
                    >
                      <div className={`flex items-start justify-between gap-4 ${isSelected ? "pe-7" : ""}`}>
                        <div className="min-w-0 flex-1">
                          <div className="mb-0.5 truncate font-semibold text-[var(--text-default)] rtl:text-right" dir="auto">
                            {pending.description || t("modals.linkRefund.unknownExpense")}
                            {match && suggestedBadge(match)}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
                            <span>
                              {pending.date ? formatRecentDate(pending.date) : t("modals.linkRefund.noDate")}
                            </span>
                            <span>•</span>
                            <span>
                              {pending.provider
                                ? humanizeProvider(pending.provider)
                                : humanizeService(pending.source_table)}
                            </span>
                            {pending.account_name && (
                              <>
                                <span>•</span>
                                <span className="max-w-[10rem] truncate" dir="auto">
                                  {pending.account_name}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-end">
                          <div className="font-bold text-amber-400">
                            {formatCurrency(remainingOf(pending))}
                          </div>
                          <div className="text-xs text-[var(--text-muted)]">
                            {t("transactions.refunds.stillOwed")}
                          </div>
                        </div>
                      </div>
                      {pending.notes && (
                        <p className="mt-1 truncate text-sm text-[var(--text-muted)]" dir="auto">
                          {pending.notes}
                        </p>
                      )}
                      {isSelected && (
                        <div className="absolute end-3 top-1/2 -translate-y-1/2">
                          <Check className="h-5 w-5 text-emerald-400" />
                        </div>
                      )}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer: how much to link, then the link itself */}
        <div className="shrink-0 space-y-3 border-t border-[var(--surface-light)] px-4 py-4 md:px-6">
          {hasSelection && (
            <div>
              <div className="flex items-center gap-3">
                <label
                  htmlFor="link-refund-amount"
                  className="flex-1 text-sm font-medium text-[var(--text-muted)]"
                >
                  {t("modals.linkRefund.amountToLink")}
                  <span className="ms-2 text-xs font-normal">
                    {t("modals.linkRefund.maxAmount", { amount: formatCurrency(maxLinkAmount) })}
                  </span>
                </label>
                <NumberInput
                  id="link-refund-amount"
                  value={linkAmount}
                  onValueChange={setLinkAmount}
                  allowNegative={false}
                  min={0}
                  max={maxLinkAmount}
                  step={0.01}
                  className="w-32 rounded-lg border border-[var(--surface-light)] bg-[var(--surface-base)] px-3 py-2 text-end font-mono text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
                />
              </div>
              {linkAmount > maxLinkAmount + EPS && (
                <p className="mt-1.5 text-xs text-red-400">
                  {t("modals.linkRefund.amountTooHigh", { amount: formatCurrency(maxLinkAmount) })}
                </p>
              )}
            </div>
          )}
          {linkMutation.isError && (
            <p role="alert" className="text-xs text-red-400" dir="auto">
              {typeof linkError === "string" ? linkError : t("modals.linkRefund.linkFailed")}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:bg-[var(--surface-light)]"
            >
              {t("common.cancel")}
            </button>
            <PendingButton
              pending={linkMutation.isPending}
              onClick={handleLink}
              disabled={!hasSelection || linkAmount <= 0 || linkAmount > maxLinkAmount + EPS}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {linkMutation.isPending ? t("modals.linkRefund.linking") : t("modals.linkRefund.title")}
            </PendingButton>
          </div>
        </div>
      </div>
    </div>
  );
};

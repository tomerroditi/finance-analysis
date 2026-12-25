import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { pendingRefundsApi, type PendingRefund, type RefundLink } from "../services/api";
import { useConfirm } from "../context/DialogContext";
import {
  REFUND_WRITE_PLAN,
  cancelPendingRefund,
  markPendingRefund,
  patchRefundLink,
} from "../writePlans";
import {
  linkRowKey,
  rowKey,
  sourceAddress,
  sourceRowKey,
  wholeRowKey,
  writableAddress,
} from "../utils/rowAddress";
import type { Transaction } from "../types/transaction";
import { usePendingRows } from "./usePendingRows";
import { useQueryKeys } from "./useQueryKeys";

/**
 * What a transaction list knows and does about refunds: the refund awaited on
 * a purchase, the refunds an incoming transaction paid back, and the writes a
 * row offers on either.
 *
 * Every list shares one cached read and looks its rows up here, so a split
 * part is found the same way everywhere. The writes answer on click, and are
 * tracked per row: one transaction's write must not lock the buttons of the
 * others (see `usePendingRows`).
 */
export function useRowRefunds() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const listKey = qk.pendingRefunds.all();

  const { data: refunds } = useQuery({
    queryKey: listKey,
    queryFn: () => pendingRefundsApi.getAll().then((res) => res.data),
  });

  const byRow = useMemo(() => {
    const awaited = new Map<string, PendingRefund>();
    const links = new Map<string, RefundLink[]>();
    const settledLinks = new Set<number>();
    for (const refund of refunds ?? []) {
      awaited.set(sourceRowKey(refund), refund);
      for (const link of refund.links ?? []) {
        const key = linkRowKey(link);
        links.set(key, [...(links.get(key) ?? []), link]);
        if (refund.status === "closed") settledLinks.add(link.id);
      }
    }
    return { awaited, links, settledLinks };
  }, [refunds]);

  const marking = usePendingRows();
  const removing = usePendingRows<number>();
  const unlinking = usePendingRows<number>();

  const markMutation = useMutation({
    mutationFn: async (tx: Transaction) =>
      pendingRefundsApi.create({
        ...sourceAddress(writableAddress(tx)),
        expected_amount: Math.abs(tx.amount),
      }),
    onMutate: (tx) => {
      marking.begin(rowKey(tx));
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: markPendingRefund(queryClient, listKey, tx, Math.abs(tx.amount)),
      };
    },
    onError: (_error, _tx, context) => context?.restore(),
    onSettled: (_data, _error, tx) => marking.end(rowKey(tx)),
  });

  const removeMutation = useMutation({
    mutationFn: (id: number) => pendingRefundsApi.cancel(id),
    onMutate: (id) => {
      removing.begin(id);
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: cancelPendingRefund(queryClient, listKey, id),
      };
    },
    onError: (_error, _id, context) => context?.restore(),
    onSettled: (_data, _error, id) => removing.end(id),
  });

  const unlinkMutation = useMutation({
    mutationFn: (linkId: number) => pendingRefundsApi.unlinkRefund(linkId),
    onMutate: (linkId) => {
      unlinking.begin(linkId);
      return {
        refresh: REFUND_WRITE_PLAN,
        restore: patchRefundLink(queryClient, listKey, { unlink: linkId }),
      };
    },
    onError: (_error, _linkId, context) => context?.restore(),
    onSettled: (_data, _error, linkId) => unlinking.end(linkId),
  });

  const removalPrompt = (status: PendingRefund["status"]) => {
    if (status === "resolved") {
      return {
        title: t("tooltips.refundResolved"),
        message: t("transactions.confirmRemoveResolvedRefund"),
      };
    }
    if (status === "partial") {
      return {
        title: t("transactions.refunds.partiallyRefunded"),
        message: t("transactions.confirmRemovePartialRefund"),
      };
    }
    return {
      title: t("tooltips.cancelPendingRefund"),
      message: t("transactions.confirmRemoveRefundRequest"),
    };
  };

  return {
    /**
     * The refund awaited on a purchase. A part with none of its own shows the
     * one awaited on the whole purchase, which the budget shares over its parts.
     */
    refundOf: (tx: Transaction): PendingRefund | undefined =>
      byRow.awaited.get(rowKey(tx)) ?? byRow.awaited.get(wholeRowKey(tx)),
    /** The links that used an incoming transaction's money (a part's: only those on it). */
    linksOf: (tx: Transaction): RefundLink[] => byRow.links.get(rowKey(tx)) ?? [],
    /** The links that can still be undone: a closed refund keeps the money it got. */
    undoableLinks: (rowLinks: RefundLink[]): RefundLink[] =>
      rowLinks.filter((link) => !byRow.settledLinks.has(link.id)),

    /** Start waiting for a purchase's whole amount to come back. */
    mark: (tx: Transaction) => markMutation.mutate(tx),
    isMarking: (tx: Transaction) => marking.isPending(rowKey(tx)),

    /** Ask, then stop tracking a refund. */
    remove: async (refund: PendingRefund) => {
      const ok = await confirm({
        ...removalPrompt(refund.status),
        confirmLabel: t("common.remove"),
        isDestructive: true,
      });
      if (ok) removeMutation.mutate(refund.id);
    },
    isRemoving: (refund: PendingRefund) => removing.isPending(refund.id),

    /** Ask, then give an incoming transaction's money back from every refund it paid. */
    unlink: async (rowLinks: RefundLink[]) => {
      const ok = await confirm({
        title: t("transactions.refunds.unlink"),
        message:
          rowLinks.length > 1
            ? t("transactions.confirmUnlinkRefundMulti", { count: rowLinks.length })
            : t("transactions.confirmUnlinkRefund"),
        confirmLabel: t("transactions.refunds.unlink"),
        isDestructive: true,
      });
      if (ok) rowLinks.forEach((link) => unlinkMutation.mutate(link.id));
    },
    isUnlinking: (rowLinks: RefundLink[]) => rowLinks.some((link) => unlinking.isPending(link.id)),
  };
}

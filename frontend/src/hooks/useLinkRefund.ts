import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { pendingRefundsApi, type PendingRefund, type RefundLink } from "../services/api";
import { useDialog } from "../context/DialogContext";
import { useQueryKeys } from "./useQueryKeys";
import { REFUND_LINK_PLAN, patchRefundLink } from "../writePlans";

export interface LinkRequest {
  pendingId: number;
  refundId: string | number;
  refundSource: string;
  amount: number;
  refundSplitId?: number | null;
  retag?: boolean;
  /** What the refund's own row reads, so the patched link shows it at once. */
  preview?: Partial<RefundLink>;
}

/** The refund's tags as the caller holds them; `category: undefined` is "not known". */
interface RefundTags {
  category?: string | null;
  tag?: string | null;
}

const tagLabel = (category?: string | null, tag?: string | null) =>
  [category, tag].filter(Boolean).join(" / ");

export const linkErrorDetail = (err: unknown) =>
  (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;

/** The server refuses a link across tags until the caller agrees to retag. */
const needsRetag = (err: unknown) => {
  const detail = linkErrorDetail(err);
  return typeof detail === "string" && detail.includes("retag");
};

interface Options {
  /** The caller shows a failed link itself (inside its dialog), so no toast. */
  reportsOwnError?: boolean;
  onLinked?: (request: LinkRequest) => void;
}

/**
 * Linking an incoming transaction to the purchase it pays back — shared by
 * the link dialog and the Refunds view's one-click suggestions.
 *
 * The refund's totals and status move as the request goes out. A refund
 * tagged apart from its purchase is asked about first: linking moves it under
 * the purchase's tag, so the two net in the same category.
 */
export function useLinkRefund({ reportsOwnError = false, onLinked }: Options = {}) {
  const { t } = useTranslation();
  const { confirm } = useDialog();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    meta: reportsOwnError ? { reportsOwnError: true } : undefined,
    mutationFn: (request: LinkRequest) =>
      pendingRefundsApi.linkRefund(request.pendingId, {
        refund_transaction_id: request.refundId,
        refund_source: request.refundSource,
        amount: request.amount,
        refund_split_id: request.refundSplitId ?? null,
        retag: request.retag ?? false,
      }),
    onMutate: (request) => ({
      refresh: REFUND_LINK_PLAN,
      restore: patchRefundLink(queryClient, qk.pendingRefunds.all(), {
        pendingId: request.pendingId,
        link: {
          ...request.preview,
          refund_transaction_id: Number(request.refundId),
          refund_source: request.refundSource,
          amount: request.amount,
        },
      }),
    }),
    onError: (_error, _request, context) => context?.restore(),
    onSuccess: (_data, request) => onLinked?.(request),
  });

  const confirmRetag = (purchase: PendingRefund, refund: RefundTags) =>
    confirm({
      title: t("modals.linkRefund.retagTitle"),
      message: refund.category
        ? t("modals.linkRefund.retagMessage", {
            from: tagLabel(refund.category, refund.tag),
            to: tagLabel(purchase.category, purchase.tag),
          })
        : t("modals.linkRefund.retagMessageUnknown", {
            to: tagLabel(purchase.category, purchase.tag),
          }),
      confirmLabel: t("modals.linkRefund.retagConfirm"),
    });

  /**
   * Link, asking first when it would move the refund under the purchase's
   * tag. Known tags are compared up front; a refund whose tags the caller
   * does not hold is caught by the server refusing the link, which asks the
   * same thing.
   */
  const link = async (request: LinkRequest, purchase: PendingRefund, refund: RefundTags) => {
    const known = refund.category !== undefined;
    const differs =
      known &&
      ((refund.category ?? null) !== (purchase.category ?? null) ||
        (refund.tag ?? null) !== (purchase.tag ?? null));
    if (differs) {
      if (!(await confirmRetag(purchase, refund))) return;
      mutation.mutate({ ...request, retag: true });
      return;
    }
    try {
      await mutation.mutateAsync(request);
    } catch (err) {
      if (!needsRetag(err)) return;
      mutation.reset();
      if (!(await confirmRetag(purchase, refund))) return;
      mutation.mutate({ ...request, retag: true });
    }
  };

  return { link, mutation };
}

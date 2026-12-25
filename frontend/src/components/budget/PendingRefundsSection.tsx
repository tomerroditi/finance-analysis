import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Link2, X, Lock, ChevronDown, ChevronUp } from "lucide-react";
import { pendingRefundsApi, type PendingRefund } from "../../services/api";
import { humanizeProvider, humanizeService } from "../../utils/textFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatDate } from "../../utils/dateFormatting";
import { LinkRefundModal } from "../modals/LinkRefundModal";
import { useConfirm, useNotify } from "../../context/DialogContext";
import { REFUND_WRITE_PLAN, cancelPendingRefund, closePendingRefund } from "../../writePlans";
import { useQueryKeys } from "../../hooks/useQueryKeys";

interface PendingRefundsSectionProps {
  pendingRefunds: {
    items: PendingRefund[];
    total_expected: number;
  };
}

export const PendingRefundsSection: React.FC<PendingRefundsSectionProps> = ({
  pendingRefunds,
}) => {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const notify = useNotify();
  const { items, total_expected } = pendingRefunds;
  const [linkingRefund, setLinkingRefund] = useState<PendingRefund | null>(null);
  const [mobileActionsId, setMobileActionsId] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(true);

  const queryClient = useQueryClient();
  const qk = useQueryKeys();
  const refundOf = (id: number) => items.find((item) => item.id === id) ?? id;

  // Both answer on click; the mutation cache refreshes after them, following
  // the refund plan.
  const closeMutation = useMutation({
    mutationFn: (id: number) => pendingRefundsApi.close(id),
    onMutate: (id) => ({
      refresh: REFUND_WRITE_PLAN,
      restore: closePendingRefund(queryClient, qk.pendingRefunds.all(), refundOf(id)),
    }),
    onError: (_error, _id, context) => context?.restore(),
  });
  const cancelMutation = useMutation({
    meta: { reportsOwnError: true },
    mutationFn: (id: number) => pendingRefundsApi.cancel(id),
    onMutate: (id) => ({
      refresh: REFUND_WRITE_PLAN,
      restore: cancelPendingRefund(queryClient, qk.pendingRefunds.all(), refundOf(id)),
    }),
    onError: (_error, _id, context) => {
      context?.restore();
      notify.error(t("budget.failedCancelRefund"));
    },
  });

  if (!items || items.length === 0) {
    return null;
  }

  const handleCancel = async (id: number) => {
    const ok = await confirm({
      title: t("common.cancel"),
      message: t("budget.confirmCancelRefund"),
      confirmLabel: t("common.confirm"),
      isDestructive: true,
    });
    if (ok) cancelMutation.mutate(id);
  };

  const handleClose = async (id: number) => {
    const ok = await confirm({
      title: t("budget.closeRefund"),
      message: t("budget.confirmCloseRefund"),
      confirmLabel: t("budget.closeRefund"),
    });
    if (ok) closeMutation.mutate(id);
  };


  return (
    <div className="bg-[var(--surface)] rounded-2xl border border-amber-500/30 overflow-hidden">
      {/* Header — click to collapse/expand */}
      <button
        onClick={() => setCollapsed((v) => !v)}
        aria-expanded={!collapsed}
        className="w-full px-4 md:px-5 py-4 flex items-center justify-between gap-3 bg-amber-500/5 border-b border-amber-500/20 text-start"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center shrink-0">
            <RefreshCw className="w-5 h-5 text-amber-400" />
          </div>
          <div className="min-w-0">
            <h3 className="type-card-title text-white">{t("budget.pendingRefunds")}</h3>
            <p className="text-xs text-[var(--text-muted)]">
              {t("budget.pendingCount", { count: items.length })}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-3 shrink-0">
          <div className="text-end">
            <p className="type-label text-[var(--text-muted)]">
              {t("budget.expectedBack")}
            </p>
            <p className="type-stat text-amber-400" dir="ltr">
              {formatCurrency(total_expected)}
            </p>
          </div>
          <span className="text-amber-400/70">
            {collapsed ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </span>
        </div>
      </button>

      {/* Items list */}
      {!collapsed && (
      <>
      <div className="divide-y divide-[var(--surface-light)]">
        {items.map((item) => (
          <div key={item.id}>
            <div
              className={`px-3 md:px-5 py-3 flex items-center justify-between hover:bg-[var(--surface-light)]/50 transition-colors sm:cursor-default cursor-pointer ${mobileActionsId === item.id ? "bg-[var(--surface-light)]/30" : ""}`}
              onClick={() => {
                if (window.innerWidth < 640) {
                  setMobileActionsId(mobileActionsId === item.id ? null : item.id);
                }
              }}
            >
              <div className="flex flex-col gap-1 min-w-0">
                {/* Top row: Date & Description */}
                <div className="flex items-center gap-2 md:gap-3">
                  <span className="text-xs font-mono text-[var(--text-muted)] bg-[var(--surface-light)] px-1.5 py-0.5 rounded shrink-0" dir="ltr">
                    {item.date ? formatDate(item.date) : t("transactions.refunds.noDate")}
                  </span>
                  <span className="font-medium text-[var(--text-primary)] truncate" dir="auto">
                    {item.description || t("budget.unknownTransaction")}
                  </span>
                </div>

                {/* Bottom row: Account, Source info, Notes */}
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] flex-wrap">
                  {item.account_name && (
                    <>
                      <span>{item.account_name}</span>
                      <span>•</span>
                    </>
                  )}
                  <span>
                    {item.provider ? humanizeProvider(item.provider) : humanizeService(item.source_table)}
                  </span>
                  {item.category && (
                    <>
                      <span>•</span>
                      <span>{item.category}{item.tag ? ` / ${item.tag}` : ""}</span>
                    </>
                  )}
                  {item.notes && (
                    <>
                      <span>•</span>
                      <span className="italic text-amber-500/80">
                        &quot;{item.notes}&quot;
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span
                  data-testid="budget-pending-refund-owed"
                  className="text-amber-400 font-semibold"
                >
                  {formatCurrency(item.remaining ?? item.expected_amount)}
                </span>
                {item.status === "partial" && item.total_refunded !== undefined && (
                  <span className="text-xs text-emerald-400 hidden sm:inline">
                    ({formatCurrency(item.total_refunded)} / {formatCurrency(item.expected_amount)})
                  </span>
                )}
                {/* Desktop inline buttons */}
                <button
                  className="hidden sm:block p-1.5 rounded-md hover:bg-emerald-500/10 text-emerald-400/70 hover:text-emerald-400 transition-colors"
                  data-tooltip={t("budget.linkRefund")}
                  onClick={() => setLinkingRefund(item)}
                >
                  <Link2 size={16} />
                </button>
                <button
                  className="hidden sm:block p-1.5 rounded-md hover:bg-blue-500/10 text-blue-400/70 hover:text-blue-400 transition-colors"
                  data-tooltip={t("budget.closeRefund")}
                  onClick={() => handleClose(item.id)}
                >
                  <Lock size={16} />
                </button>
                <button
                  className="hidden sm:block p-1.5 rounded-md hover:bg-red-500/10 text-red-400/70 hover:text-red-400 transition-colors"
                  data-tooltip={t("common.cancel")}
                  onClick={() => handleCancel(item.id)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Mobile action buttons — shown on tap */}
            {mobileActionsId === item.id && (
              <div className="sm:hidden flex items-center gap-1 px-3 pb-2 animate-in fade-in slide-in-from-top-1 duration-150">
                <button
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-emerald-400/70 hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                  onClick={(e) => { e.stopPropagation(); setLinkingRefund(item); }}
                >
                  <Link2 size={14} />
                  {t("budget.linkRefund")}
                </button>
                <button
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-blue-400/70 hover:text-blue-400 hover:bg-blue-500/10 transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleClose(item.id);
                  }}
                >
                  <Lock size={14} />
                  {t("budget.closeRefund")}
                </button>
                <button
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-red-400/70 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                  onClick={(e) => { e.stopPropagation(); handleCancel(item.id); }}
                >
                  <X size={14} />
                  {t("common.cancel")}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Footer note */}
      <div className="px-5 py-3 bg-amber-500/5 border-t border-amber-500/20 text-xs text-[var(--text-muted)]">
        {t("budget.pendingRefundsFooter")}
      </div>
      </>
      )}

      {linkingRefund && (
        <LinkRefundModal
          isOpen={!!linkingRefund}
          onClose={() => setLinkingRefund(null)}
          pendingRefund={linkingRefund}
        />
      )}
    </div>
  );
};

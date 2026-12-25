import { CheckCircle2, CircleSlash, Link2, RefreshCw, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PendingRefund, RefundLink } from "../../../services/api";
import { formatCurrency } from "../../../utils/numberFormatting";

type RefundStatus = PendingRefund["status"];

/** How a refund's status looks on its purchase's row; only one still awaited moves. */
const LOOK: Record<RefundStatus, { Icon: LucideIcon; motion: string; text: string; fill: string }> = {
  pending: {
    Icon: RefreshCw,
    motion: "animate-pulse",
    text: "text-amber-400",
    fill: "bg-amber-500/20 hover:bg-amber-500/30",
  },
  partial: {
    Icon: RefreshCw,
    motion: "",
    text: "text-blue-400",
    fill: "bg-blue-500/20 hover:bg-blue-500/30",
  },
  resolved: {
    Icon: CheckCircle2,
    motion: "",
    text: "text-emerald-400",
    fill: "bg-emerald-500/20 hover:bg-emerald-500/30",
  },
  closed: { Icon: CircleSlash, motion: "", text: "text-[var(--text-muted)]", fill: "" },
};

/** "Refund closed — 40 ₪ of 100 ₪ came back": what a closed refund ended as. */
function useClosedTitle(refund: PendingRefund): string {
  const { t } = useTranslation();
  return t("tooltips.refundClosed", {
    refunded: formatCurrency(refund.total_refunded ?? 0),
    expected: formatCurrency(refund.expected_amount),
  });
}

/** A purchase's refund state as a bare icon, for a row whose actions are elsewhere. */
export function RefundStateMark({ refund, className }: { refund: PendingRefund; className: string }) {
  const { t } = useTranslation();
  const closedTitle = useClosedTitle(refund);
  const { Icon, motion, text } = LOOK[refund.status];
  const title: Record<RefundStatus, string> = {
    pending: t("tooltips.pendingRefund"),
    partial: t("transactions.refunds.partiallyRefunded"),
    resolved: t("transactions.refunds.status.resolved"),
    closed: closedTitle,
  };
  return (
    <span className={`${className} ${text}`} title={title[refund.status]}>
      <Icon size={13} className={motion} />
    </span>
  );
}

interface RefundStateButtonProps {
  refund: PendingRefund;
  /** Size and shape; the state supplies the colours. */
  className: string;
  iconSize: number;
  /** Spell the status out beside the icon. */
  labelled?: boolean;
  onRemove: () => void;
  disabled: boolean;
}

/**
 * A purchase's refund state, and the way to stop tracking it.
 *
 * A closed refund is settled — what came back is counted and the rest was
 * given up on — so it only says so: removing its record would change the
 * budget of a month that is over. The Refunds view keeps it under History.
 */
export function RefundStateButton({
  refund,
  className,
  iconSize,
  labelled = false,
  onRemove,
  disabled,
}: RefundStateButtonProps) {
  const { t } = useTranslation();
  const closedTitle = useClosedTitle(refund);
  const { Icon, motion, text, fill } = LOOK[refund.status];
  const content = (
    <>
      <Icon size={iconSize} className={`shrink-0 ${motion}`} />
      {labelled && t(`transactions.refunds.status.${refund.status}`)}
    </>
  );

  if (refund.status === "closed") {
    return (
      <span data-testid="refund-closed" className={`${className} ${text}`} title={closedTitle}>
        {content}
      </span>
    );
  }

  const title =
    refund.status === "resolved"
      ? t("tooltips.refundResolved")
      : refund.status === "partial"
        ? `${t("transactions.refunds.partiallyRefunded")} (${formatCurrency(refund.total_refunded ?? 0)} / ${formatCurrency(refund.expected_amount)}) - ${t("transactions.refunds.clickToCancel")}`
        : t("tooltips.cancelPendingRefund");
  return (
    <button
      type="button"
      className={`${className} ${text} ${fill} transition-colors`}
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onRemove();
      }}
    >
      {content}
    </button>
  );
}

interface RefundLinkButtonProps {
  /** Every link that used this incoming transaction's money. */
  links: RefundLink[];
  /** Size and shape; the state supplies the colours. */
  className: string;
  iconSize: number;
  /** Spell the action out beside the icon. */
  labelled?: boolean;
  /** Undo the links, or `null` when every refund they paid is closed. */
  onUnlink: (() => void) | null;
  disabled: boolean;
}

/** An incoming transaction already used as a refund, and the way to undo that. */
export function RefundLinkButton({
  links,
  className,
  iconSize,
  labelled = false,
  onUnlink,
  disabled,
}: RefundLinkButtonProps) {
  const { t } = useTranslation();
  const linked = formatCurrency(links.reduce((sum, link) => sum + link.amount, 0));
  if (!onUnlink) {
    return (
      <span
        className={`${className} text-purple-400`}
        title={`${t("tooltips.linkedToClosed")} (${linked})`}
      >
        <Link2 size={iconSize} className="shrink-0" />
        {labelled && t("transactions.refunds.linked")}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={`${className} bg-purple-500/20 text-purple-400 hover:bg-purple-500/30 transition-colors`}
      title={`${t("tooltips.linkedToPending")} (${linked})`}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onUnlink();
      }}
    >
      <Link2 size={iconSize} className="shrink-0" />
      {labelled && t("transactions.refunds.unlink")}
    </button>
  );
}

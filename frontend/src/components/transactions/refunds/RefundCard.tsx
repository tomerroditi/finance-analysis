import { useState } from "react";
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Clock,
  Contrast,
  CornerDownLeft,
  Link2,
  Lock,
  Pencil,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PendingRefund, RefundLink, RefundSource } from "../../../services/api";
import { daysSince, formatRecentDate } from "../../../utils/dateFormatting";
import { formatCurrency } from "../../../utils/numberFormatting";
import { humanizeProvider, humanizeService } from "../../../utils/textFormatting";
import { CARD_ACTION, RowActionsMenu, ROW_MENU_ITEM, RowMenuItem } from "../RowActionsMenu";
import { InlineNote } from "../InlineNote";
import { NOTE_MAX_LENGTH } from "../../../utils/transactionNote";
import { isOpenRefund, remainingOf, sourceKey, type RefundMatch } from "./refundMatching";

/** After this long, a refund that has not arrived is worth chasing. */
const OVERDUE_DAYS = 30;

interface RefundCardProps {
  refund: PendingRefund;
  /** The incoming transaction that looks like this refund's money, if any. */
  match?: RefundMatch;
  /** Every incoming transaction already linked somewhere, by its key: their notes. */
  sources: Map<string, RefundSource>;
  onLink: () => void;
  onLinkMatch: (match: RefundMatch) => void;
  onDismissMatch: (match: RefundMatch) => void;
  onClose: () => void;
  onReopen: () => void;
  onEditAmount: () => void;
  onCancel: () => void;
  onUnlink: (link: RefundLink) => void;
  onSaveNote: (note: string) => void;
  onSaveSourceNote: (link: RefundLink, note: string) => void;
}

/**
 * One purchase the user expects money back for: what is still owed, what
 * came back so far, and the one thing to do next. An open refund shows
 * everything at a glance; a finished one folds down to a line and opens on
 * click.
 */
export function RefundCard({
  refund,
  match,
  sources,
  onLink,
  onLinkMatch,
  onDismissMatch,
  onClose,
  onReopen,
  onEditAmount,
  onCancel,
  onUnlink,
  onSaveNote,
  onSaveSourceNote,
}: RefundCardProps) {
  const { t } = useTranslation();
  const open = isOpenRefund(refund);
  const [expanded, setExpanded] = useState(false);
  const showDetails = open || expanded;

  const refunded = refund.total_refunded ?? 0;
  const remaining = remainingOf(refund);
  const links = refund.links ?? [];
  const pct =
    refund.expected_amount > 0 ? Math.min(100, (refunded / refund.expected_amount) * 100) : 0;
  const waitedDays = refund.date ? Math.max(0, daysSince(refund.date)) : null;
  const tagging = [refund.category, refund.tag].filter(Boolean).join(" / ");
  const name = refund.description || t("transactions.refunds.unknownExpense");

  const statusIcon = open ? (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
      <Clock size={17} />
    </span>
  ) : refund.status === "resolved" ? (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
      <CheckCircle2 size={17} />
    </span>
  ) : (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-light)]/60 text-[var(--text-muted)]">
      {refunded > 0 ? <Contrast size={17} /> : <CircleSlash size={17} />}
    </span>
  );

  const head = (
    <>
      {statusIcon}
      <span className="block min-w-0 flex-1 text-start">
        <span
          className="type-card-title block truncate text-[var(--text-default)] rtl:text-right"
          dir="auto"
        >
          {name}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-muted)]">
          <span>{refund.date ? formatRecentDate(refund.date) : t("transactions.refunds.noDate")}</span>
          <span aria-hidden="true">·</span>
          <span className="max-w-[10rem] truncate" dir="auto">
            {refund.provider ? humanizeProvider(refund.provider) : humanizeService(refund.source_table)}
          </span>
          {tagging && (
            <>
              <span aria-hidden="true">·</span>
              <span className="max-w-[12rem] truncate" dir="auto">
                {tagging}
              </span>
            </>
          )}
        </span>
      </span>
      <span className="block shrink-0 text-end" data-testid="remaining-cell">
        {open ? (
          <>
            <span className="type-stat block text-amber-400">
              {formatCurrency(remaining)}
            </span>
            <span className="block text-2xs text-[var(--text-muted)]">
              {t("transactions.refunds.stillOwed")}
            </span>
          </>
        ) : refund.status === "resolved" ? (
          <>
            <span className="type-stat block text-emerald-400">
              {formatCurrency(refunded)}
            </span>
            <span className="block text-2xs text-[var(--text-muted)]">
              {t("transactions.refunds.refundedInFull")}
            </span>
          </>
        ) : (
          <>
            <span className="type-stat block text-[var(--text-default)]">
              {formatCurrency(refunded)}
            </span>
            <span className="block text-2xs text-[var(--text-muted)]">
              {refunded > 0
                ? t("transactions.refunds.partlyRefunded")
                : t("transactions.refunds.notRefunded")}
            </span>
            <span className="block text-2xs text-[var(--text-muted)]">
              {t("transactions.refunds.neverCame", { amount: formatCurrency(remaining) })}
            </span>
          </>
        )}
      </span>
    </>
  );

  return (
    <article
      data-testid="refund-row"
      data-status={refund.status}
      aria-label={name}
      className={`flex w-full flex-col overflow-hidden rounded-2xl border bg-[var(--surface)] ${
        match ? "border-emerald-500/50" : "border-[var(--surface-light)]"
      }`}
    >
      {open ? (
        <div className="flex items-start gap-3 p-4 pb-0 md:p-5 md:pb-0">{head}</div>
      ) : (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full items-center gap-3 p-4 transition-colors hover:bg-[var(--surface-light)]/20 md:px-5"
        >
          {head}
          <ChevronDown
            size={16}
            className={`shrink-0 text-[var(--text-muted)] transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      )}

      {showDetails && (
        <div
          className={`flex flex-1 flex-col gap-3 p-4 md:p-5 ${
            open ? "pt-3 md:pt-3" : "border-t border-[var(--surface-light)]/60"
          }`}
        >
          {open && (refunded > 0 || waitedDays !== null) && (
            <div className="space-y-1.5">
              {refunded > 0 && (
                <div
                  className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-light)]"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(pct)}
                >
                  <div className="h-full rounded-full bg-emerald-400" style={{ width: `${pct}%` }} />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-[var(--text-muted)]">
                <span>
                  {refunded > 0
                    ? t("transactions.refunds.cameBackOf", {
                        refunded: formatCurrency(refunded),
                        expected: formatCurrency(refund.expected_amount),
                      })
                    : t("transactions.refunds.nothingBackYet")}
                </span>
                {waitedDays !== null && (
                  <span className={waitedDays >= OVERDUE_DAYS ? "font-medium text-amber-400" : ""}>
                    {waitedDays === 0
                      ? t("transactions.refunds.waitingSinceToday")
                      : waitedDays >= 60
                        ? t("transactions.refunds.waitingMonths", { count: Math.floor(waitedDays / 30) })
                        : t("transactions.refunds.waitingDays", { count: waitedDays })}
                  </span>
                )}
              </div>
            </div>
          )}

          <InlineNote value={refund.notes} onSave={onSaveNote} />

          {links.length > 0 && (
            <div>
              <p className="type-label mb-1.5 text-[var(--text-muted)]">
                {t("transactions.refunds.receivedSoFar")}
              </p>
              <ul className="space-y-2">
                {links.map((link) => {
                  const source = sources.get(sourceKey(link.refund_source, link.refund_transaction_id));
                  const partOfLarger =
                    link.transaction_amount != null &&
                    Math.abs(link.transaction_amount - link.amount) > 0.005;
                  return (
                    <li
                      key={link.id}
                      data-testid="refund-received"
                      className="group/line flex items-start gap-2.5"
                    >
                      <CornerDownLeft size={14} className="mt-1 shrink-0 text-emerald-400 rtl:-scale-x-100" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 text-sm">
                          <span className="shrink-0 font-semibold text-emerald-400" dir="ltr">
                            +{formatCurrency(link.amount)}
                          </span>
                          <span className="truncate text-[var(--text-default)]" dir="auto">
                            {link.description || t("transactions.refunds.refundTransaction")}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-muted)]">
                          {link.date && <span>{formatRecentDate(link.date)}</span>}
                          {partOfLarger && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                {t("transactions.refunds.ofTransaction", {
                                  amount: formatCurrency(link.transaction_amount ?? 0),
                                })}
                              </span>
                            </>
                          )}
                          <span
                            className={`min-w-0 flex-1 ${
                              (source?.note ?? link.note)
                                ? ""
                                : "transition-opacity md:opacity-0 md:focus-within:opacity-100 md:group-hover/line:opacity-100"
                            }`}
                          >
                            <InlineNote
                              variant="line"
                              value={source?.note ?? link.note}
                              onSave={(note) => onSaveSourceNote(link, note)}
                              maxLength={NOTE_MAX_LENGTH}
                              ariaLabel={t("transactions.note.aria")}
                            />
                          </span>
                        </div>
                      </div>
                      {refund.status !== "closed" && (
                        <button
                          type="button"
                          onClick={() => onUnlink(link)}
                          className="shrink-0 rounded-md px-2 py-1 text-xs text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-400"
                        >
                          {t("transactions.refunds.unlink")}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {open && match && (
            <div
              data-testid="refund-suggestion"
              className="flex flex-col gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                  <Sparkles size={13} className="shrink-0" />
                  {t("transactions.refunds.suggestion.title")}
                  <span className="font-normal text-[var(--text-muted)]">
                    · {t(`transactions.refunds.suggestion.reason.${match.reason}`)}
                  </span>
                </p>
                <p className="mt-1 flex items-baseline gap-2 text-sm">
                  <span className="shrink-0 font-semibold text-[var(--text-default)]" dir="ltr">
                    +{formatCurrency(match.transaction.amount)}
                  </span>
                  <span className="truncate text-[var(--text-default)]" dir="auto">
                    {match.transaction.description ?? match.transaction.desc ?? ""}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {[
                    match.transaction.date ? formatRecentDate(match.transaction.date) : null,
                    match.transaction.provider
                      ? humanizeProvider(match.transaction.provider)
                      : humanizeService(match.transaction.source ?? ""),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onLinkMatch(match)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-600 sm:flex-none"
                >
                  <Link2 size={15} />
                  {t("transactions.refunds.suggestion.link", { amount: formatCurrency(match.amount) })}
                </button>
                <button
                  type="button"
                  onClick={() => onDismissMatch(match)}
                  aria-label={t("transactions.refunds.suggestion.dismiss")}
                  title={t("transactions.refunds.suggestion.dismiss")}
                  className="rounded-lg p-2.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)]/60 hover:text-[var(--text-default)]"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          )}

          {open && (
            <div className="mt-auto flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onLink}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:flex-none ${
                  match
                    ? "text-[var(--text-muted)] hover:bg-[var(--surface-light)]/50 hover:text-[var(--text-default)]"
                    : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                }`}
              >
                <Link2 size={15} />
                {match ? t("transactions.refunds.linkAnother") : t("transactions.refunds.linkRefund")}
              </button>
              <RowActionsMenu size="card">
                {(closeMenu) => (
                  <>
                    <RowMenuItem
                      icon={<Pencil size={15} />}
                      label={t("transactions.refunds.menu.editAmount")}
                      onClick={() => {
                        closeMenu();
                        onEditAmount();
                      }}
                    />
                    <button
                      type="button"
                      role="menuitem"
                      className={ROW_MENU_ITEM}
                      onClick={() => {
                        closeMenu();
                        onClose();
                      }}
                    >
                      <Lock size={15} className="shrink-0 text-[var(--text-muted)]" />
                      <span className="min-w-0">
                        <span className="block">{t("transactions.refunds.menu.close")}</span>
                        <span className="block text-xs text-[var(--text-muted)]">
                          {t("transactions.refunds.menu.closeHint", {
                            amount: formatCurrency(remaining),
                          })}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={`${ROW_MENU_ITEM} text-red-400`}
                      onClick={() => {
                        closeMenu();
                        onCancel();
                      }}
                    >
                      <Ban size={15} className="shrink-0" />
                      <span className="min-w-0">
                        <span className="block">{t("transactions.refunds.menu.cancel")}</span>
                        <span className="block text-xs text-[var(--text-muted)]">
                          {t("transactions.refunds.menu.cancelHint")}
                        </span>
                      </span>
                    </button>
                  </>
                )}
              </RowActionsMenu>
            </div>
          )}

          {!open && (
            <div className="flex flex-wrap items-center gap-2">
              {refund.status === "closed" && (
                <>
                  <button type="button" onClick={onReopen} className={CARD_ACTION}>
                    <RotateCcw size={13} />
                    {t("transactions.refunds.reopen")}
                  </button>
                  <button type="button" onClick={onEditAmount} className={CARD_ACTION}>
                    <Pencil size={13} />
                    {t("transactions.refunds.menu.editAmount")}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onCancel}
                className="ms-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-400"
              >
                <Ban size={13} />
                {t("transactions.refunds.menu.cancel")}
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

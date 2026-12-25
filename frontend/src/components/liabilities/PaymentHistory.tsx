import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { formatDate, formatMonthYear } from "../../utils/dateFormatting";
import { formatCurrency } from "../../utils/numberFormatting";
import { PendingButton } from "../common/PendingButton";
import type {
  MissingPayment,
  PaymentRow,
  PaymentStatus,
  RecordedPayment,
} from "./analysisView";
import { ActionDivider } from "../common/ActionDivider";

/** Rows shown before "show all": the last year. */
const RECENT_ROWS = 12;
/** Recorded payments shown before "show all". */
const RECENT_RECORDED = 4;

const STATUS_STYLE: Record<PaymentStatus, string> = {
  paid: "bg-emerald-500/10 text-emerald-400",
  over: "bg-blue-500/10 text-blue-400",
  under: "bg-amber-500/10 text-amber-400",
  missing: "bg-rose-500/10 text-rose-400",
  due: "bg-[var(--surface-light)] text-[var(--text-muted)]",
};

const MORE_BUTTON =
  "mt-2 w-full rounded-lg py-2 text-sm font-bold text-[var(--primary-text)] transition-colors hover:bg-[var(--surface-light)]";

/** What can be done with the payments recorded on a loan. */
export interface PaymentActions {
  onFill: () => void;
  onAdd: () => void;
  onEdit: (payment: RecordedPayment) => void;
  onRemove: (payment: RecordedPayment) => void;
  /** The recorded payment being removed, if any. */
  removingId: number | null;
}

interface Props {
  rows: PaymentRow[];
  missing: MissingPayment[];
  recorded: RecordedPayment[];
  actions: PaymentActions;
}

function AddedByYou() {
  const { t } = useTranslation();
  return (
    <span className="rounded bg-violet-500/10 px-1.5 py-0.5 text-2xs font-bold text-violet-400">
      {t("liabilities.addedByYou")}
    </span>
  );
}

/**
 * What was paid each month beside what the plan asked for, newest first; the
 * scheduled payments with nothing on file, to fill in; and the payments the
 * user recorded by hand, to change or remove.
 */
export function PaymentHistory({ rows, missing, recorded, actions }: Props) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? rows : rows.slice(0, RECENT_ROWS);

  return (
    <div>
      {missing.length > 0 && (
        <div
          data-testid="missing-payments"
          className="mb-3 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-semibold">
              {t("liabilities.missingPayments", { count: missing.length })}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {t("liabilities.missingPaymentsHint")}
            </p>
          </div>
          <button
            type="button"
            onClick={actions.onFill}
            className="shrink-0 rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-amber-700"
          >
            {t("liabilities.reviewAndFill")}
          </button>
        </div>
      )}

      <RecordedPayments recorded={recorded} actions={actions} />

      {rows.length === 0 && (
        <p className="py-8 text-center text-sm text-[var(--text-muted)]">
          {t("liabilities.noPaymentsDue")}
        </p>
      )}
      <ul className="divide-y divide-[var(--surface-light)]">
        {shown.map((row) => (
          <li key={row.date} className="flex items-center justify-between gap-3 px-1 py-2.5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
                {formatMonthYear(row.date)}
                {!!row.recorded_payment && <AddedByYou />}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {t("liabilities.plannedAmount", { amount: formatCurrency(row.expected_payment) })}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_STYLE[row.status]}`}
              >
                {t(`liabilities.paymentStatus.${row.status}`, {
                  amount: formatCurrency(Math.abs(row.difference)),
                })}
              </span>
              <span className="min-w-20 text-end text-sm font-bold tabular-nums">
                {row.actual_payment > 0 ? formatCurrency(row.actual_payment) : "—"}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {rows.length > RECENT_ROWS && (
        <button
          type="button"
          onClick={() => setShowAll((current) => !current)}
          className={MORE_BUTTON}
        >
          {showAll
            ? t("liabilities.showRecentPayments")
            : t("liabilities.showAllPayments", { count: rows.length })}
        </button>
      )}
    </div>
  );
}

/** The payments the user recorded, and the button that adds one. */
function RecordedPayments({
  recorded,
  actions,
}: {
  recorded: RecordedPayment[];
  actions: PaymentActions;
}) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? recorded : recorded.slice(0, RECENT_RECORDED);

  const addButton = (
    <button
      type="button"
      onClick={actions.onAdd}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--surface-light)] px-3 py-2 text-sm font-bold transition-colors hover:bg-[var(--surface-light)]"
    >
      <Plus size={16} /> {t("liabilities.addPayment")}
    </button>
  );

  if (recorded.length === 0) return <div className="mb-2 flex justify-end">{addButton}</div>;

  return (
    <section
      data-testid="recorded-payments"
      className="mb-3 rounded-xl border border-[var(--surface-light)] p-3"
    >
      <div className="mb-1 flex items-center justify-between gap-3">
        <h4 className="type-item-title">{t("liabilities.paymentsYouAdded")}</h4>
        {addButton}
      </div>
      <ul className="divide-y divide-[var(--surface-light)]">
        {shown.map((payment) => (
          <li key={payment.id} className="flex items-center gap-2 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{formatDate(payment.date)}</p>
              {payment.superseded && (
                <p className="text-xs text-[var(--text-muted)]">
                  {t("liabilities.paymentReplaced")}
                </p>
              )}
            </div>
            <span
              className={`text-sm font-bold tabular-nums ${
                payment.superseded ? "text-[var(--text-muted)] line-through" : ""
              }`}
            >
              {formatCurrency(payment.amount)}
            </span>
            <button
              type="button"
              onClick={() => actions.onEdit(payment)}
              title={t("liabilities.editPayment")}
              aria-label={t("liabilities.editPayment")}
              className="rounded-lg p-2.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)] hover:text-[var(--text)]"
            >
              <Pencil size={16} />
            </button>
            <ActionDivider />
            <PendingButton
              pending={actions.removingId === payment.id}
              disabled={actions.removingId !== null}
              onClick={() => actions.onRemove(payment)}
              title={t("liabilities.removePayment")}
              aria-label={t("liabilities.removePayment")}
              className="rounded-lg p-2.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-light)] hover:text-red-400 disabled:opacity-60"
              icon={<Trash2 size={16} />}
              spinnerSize={16}
            />
          </li>
        ))}
      </ul>
      {recorded.length > RECENT_RECORDED && (
        <button
          type="button"
          onClick={() => setShowAll((current) => !current)}
          className={MORE_BUTTON}
        >
          {showAll
            ? t("liabilities.showFewerAdded")
            : t("liabilities.showAllAdded", { count: recorded.length })}
        </button>
      )}
    </section>
  );
}

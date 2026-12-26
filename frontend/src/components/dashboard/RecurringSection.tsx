import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  Check,
  CircleOff,
  Eye,
  EyeOff,
  Repeat,
  RotateCcw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  analyticsApi,
  type RecurringDecisionInput,
  type RecurringItem,
  type RecurringPriceDecisionInput,
  type RecurringSummary,
} from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useScrollCap } from "../../hooks/useScrollCap";
import { applyDecisions, applyPriceDecision } from "./recurringOptimistic";
import { qkPrefix } from "../../services/queryKeys";
import { UNCHANGED_BY_RETAG } from "../budget/budgetOptimistic";
import type { RefreshPlan } from "../../queryInvalidation";
import { LoadError } from "../common/LoadError";
import { Skeleton } from "../common/Skeleton";
import { RowActionsMenu, RowMenuItem } from "../transactions/RowActionsMenu";
import { ForwardArrow } from "../common/ForwardArrow";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatDate } from "../../utils/dateFormatting";

const STATUS_BADGES: Record<
  Exclude<RecurringItem["status"], "active">,
  { Icon: LucideIcon; className: string }
> = {
  new: { Icon: Sparkles, className: "bg-blue-500/15 text-blue-300" },
  price_changed: { Icon: TrendingUp, className: "bg-amber-500/15 text-amber-300" },
  ended: { Icon: CircleOff, className: "bg-rose-500/15 text-rose-300" },
};

/**
 * Icon chip standing in for a non-active status. A worded badge ("Price
 * changed") pushed the next-billing date onto a third line on a phone, so
 * the words move to the tooltip and accessible name — and a price change
 * says which way it went and by how much, the part worth knowing.
 */
function StatusBadge({ item }: { item: RecurringItem }) {
  const { t } = useTranslation();
  if (item.status === "active") return null;

  let { Icon, className } = STATUS_BADGES[item.status];
  let label = t(`dashboard.recurring.status.${item.status}`);
  if (item.status === "price_changed") {
    const up = item.price_change > 0;
    if (!up) {
      Icon = TrendingDown;
      className = "bg-emerald-500/15 text-emerald-300";
    }
    label = t(
      up ? "dashboard.recurring.status.priceUp" : "dashboard.recurring.status.priceDown",
      { delta: formatCurrency(Math.abs(item.price_change)) },
    );
  }

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid="recurring-status-badge"
      className={`shrink-0 inline-flex items-center justify-center size-4 md:size-5 rounded ${className}`}
    >
      <Icon size={11} aria-hidden />
    </span>
  );
}

/**
 * Icon standing in for the worded {@link PaybackChip} on a confirmed row,
 * whose single meta line has no room for the words on a phone — they ran the
 * badge and the date over the amount.
 */
function PaybackBadge() {
  const { t } = useTranslation();
  const label = t("dashboard.recurring.payback");
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid="recurring-payback"
      className="shrink-0 inline-flex items-center justify-center size-4 md:size-5 rounded bg-emerald-500/15 text-emerald-300"
    >
      <Undo2 size={11} aria-hidden />
    </span>
  );
}

/** Marks a recurring item that is money coming back, not going out. */
function PaybackChip() {
  const { t } = useTranslation();
  return (
    <span
      data-testid="recurring-payback"
      className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-2xs text-emerald-300"
    >
      {t("dashboard.recurring.payback")}
    </span>
  );
}

/**
 * Dashboard subscriptions / recurring-charges panel from ``/analytics/recurring``.
 *
 * Detection is a heuristic, so nothing it finds is treated as a real
 * commitment until the user says so: candidates land in a "needs review"
 * block at the top and only move into the list — and into the monthly total,
 * the budget Overview's committed spend and the forecast — once confirmed.
 */
/**
 * The refresh after a verdict: the two reads that act on confirmed charges —
 * the budget Overview's committed spend and the forecast's safe-to-spend —
 * first, then the rest of analytics; never the rows, refunds, holdings,
 * balances, goals or the budget's other reads, none of which look at
 * verdicts.
 */
const VERDICT_PLAN: RefreshPlan = {
  first: [
    [...qkPrefix.budget, "overview"],
    [...qkPrefix.analytics, "cash-flow-forecast"],
  ],
  skip: [
    ...UNCHANGED_BY_RETAG,
    qkPrefix.transactions,
    qkPrefix.pendingRefunds,
    qkPrefix.investments,
    qkPrefix.liabilities,
    qkPrefix.cashBalances,
    qkPrefix.savingsGoals,
    qkPrefix.budgetAnalysis,
    [...qkPrefix.budget, "trend"],
    [...qkPrefix.budget, "alerts"],
    [...qkPrefix.budget, "yearly"],
    [...qkPrefix.budget, "project-details"],
  ],
};

export function RecurringSection() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const [showDismissed, setShowDismissed] = useState(false);
  const [showEnded, setShowEnded] = useState(false);

  const { data, isPending: isLoading, isLoadingError, refetch } = useQuery({
    queryKey: qk.analytics.recurring(showDismissed),
    queryFn: async () => {
      const res = await analyticsApi.getRecurring(showDismissed);
      return res.data;
    },
  });

  const decide = useMutation({
    mutationFn: (decisions: RecurringDecisionInput[]) =>
      analyticsApi.setRecurringDecisions(decisions),
    // Show the verdict at once. The write itself is quick, but it invalidates
    // every derived read on the dashboard, so waiting for the sweep that
    // follows left the item sitting in "needs review" long enough to look
    // ignored. Both cached variants are patched — the dismissed-inclusive
    // list is the same data under a second key, and leaving it stale would
    // make the "show dismissed" toggle contradict the list above it.
    onMutate: async (decisions) => {
      const filter = { queryKey: qkPrefix.recurring };
      await queryClient.cancelQueries(filter);
      const snapshot = queryClient.getQueriesData<RecurringSummary>(filter);

      snapshot.forEach(([key, summary]) => {
        if (!summary) return;
        // The key is ["analytics", "recurring", includeDismissed, demo].
        queryClient.setQueryData<RecurringSummary>(
          key,
          applyDecisions(summary, decisions, key[2] === true),
        );
      });
      return {
        refresh: VERDICT_PLAN,
        restore: () =>
          snapshot.forEach(([key, summary]) => queryClient.setQueryData(key, summary)),
      };
    },
    onError: (_error, _decisions, context) => context?.restore(),
    // No invalidation here on purpose. A verdict moves money between
    // "committed" and "free to spend", so the budget Overview and every
    // analytics figure built on recurring charges do have to be refetched —
    // but the shared `MutationCache.onSuccess` in `queryClient.ts` already
    // sweeps them 200 ms after the last mutation settles. Sweeping again
    // from here just ran every one of those queries twice per click (and
    // un-debounced), which is overhead on exactly the path that felt slow.
    // On failure the rollback above restores the server's own last answer,
    // so there is nothing to refetch either.
  });

  const answerPrice = useMutation({
    mutationFn: (answer: RecurringPriceDecisionInput) =>
      analyticsApi.setRecurringPriceDecision(answer),
    onMutate: async (answer) => {
      const filter = { queryKey: qkPrefix.recurring };
      await queryClient.cancelQueries(filter);
      const snapshot = queryClient.getQueriesData<RecurringSummary>(filter);
      snapshot.forEach(([key, summary]) => {
        if (!summary) return;
        queryClient.setQueryData<RecurringSummary>(
          key,
          applyPriceDecision(summary, answer, key[2] === true),
        );
      });
      return {
        refresh: VERDICT_PLAN,
        restore: () =>
          snapshot.forEach(([key, summary]) => queryClient.setQueryData(key, summary)),
      };
    },
    onError: (_error, _answer, context) => context?.restore(),
  });

  const items = data?.items ?? [];
  const repriced = items.filter((item) => item.needs_price_answer);
  // A charge whose last sighting is long past is over, and an ended one is
  // never in the monthly total, never in committed spend and has no next
  // date — so it is history, not a commitment, and listing it alongside the
  // live ones only pads the card. It stays one click away rather than gone:
  // a cancellation that turns out to be a billing gap comes straight back.
  // Only *confirmed* charges are hidden that way: one still awaiting a verdict
  // is a question the card is asking, and the review header (and the
  // dashboard's "Needs you" row) count it whether or not it has ended — so
  // hiding it left a "needs review" with nothing to review.
  const ended = items.filter(
    (item) => item.status === "ended" && item.confirmation === "confirmed",
  );
  // Detection is a heuristic, so the review list leads with the candidates it
  // is most sure about — the reviewer works down from the obvious ones rather
  // than meeting a marginal guess first.
  const pending = items
    .filter((item) => item.confirmation === "pending")
    .sort((a, b) => b.confidence - a.confidence);
  const confirmed = items.filter(
    (item) =>
      item.confirmation === "confirmed" && (showEnded || item.status !== "ended"),
  );
  // Both lists cap themselves below lg (on lg+ the dashboard caps and scrolls
  // the card as a whole), and only once a cap would hide a row — see
  // `useScrollCap`: a list that scrolls by a hair swallows the drag meant for
  // the page.
  const [pendingListRef, pendingCapped] = useScrollCap(220, pending.length);
  const [confirmedListRef, confirmedCapped] = useScrollCap(360, confirmed.length);
  // Deliberately off `items` whatever `showEnded` says: "show dismissed" is an explicit
  // request to see everything that was ruled out, and its count comes from
  // the backend over every candidate. Filtering it by `showEnded` too would
  // let the toggle promise two and reveal one.
  const dismissed = items.filter((item) => item.confirmation === "dismissed");
  // "Nothing detected", not "nothing on screen". Dismissed candidates are
  // absent from `items` in this view but still real, and the empty state
  // carries no toggles — so counting this as empty would strand them with no
  // way back. Ended ones are in `items` already, just filtered out of `confirmed`.
  const isEmpty = items.length === 0 && (data?.dismissed_count ?? 0) === 0;

  // Deliberately not gated on `decide.isPending`. Disabling every verdict
  // button while one request is in flight locked the whole card for as long
  // as the write took — seconds on a real database — and a click landing in
  // that window was silently dropped, which reads as the approval not having
  // been accepted. The row moves optimistically the moment it is clicked, so
  // the disabled state communicated nothing the list was not already showing,
  // and a repeated verdict is idempotent.
  // The label, amount and cadence ride along because the row already has
  // them: they are stored beside the verdict for audit, and the backend
  // would otherwise have to run a full detection pass per verdict to
  // recover what is on screen here.
  const verdict = (
    item: RecurringItem,
    decision: RecurringDecisionInput["decision"],
  ): RecurringDecisionInput => ({
    normalized: item.normalized,
    decision,
    label: item.label,
    amount: item.amount,
    cadence: item.cadence,
  });

  const decideOne = (item: RecurringItem, decision: RecurringDecisionInput["decision"]) =>
    decide.mutate([verdict(item, decision)]);

  const decideAll = (
    group: RecurringItem[],
    decision: RecurringDecisionInput["decision"],
  ) => decide.mutate(group.map((item) => verdict(item, decision)));

  return (
    <div className="bg-[var(--surface)] rounded-2xl border border-[var(--surface-light)] p-4 md:p-6">
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-[var(--primary)]/15 text-[var(--primary-text)]">
            <Repeat size={16} />
          </div>
          <p className="type-card-title">{t("dashboard.recurring.title")}</p>
        </div>
        {!!data && confirmed.length > 0 && (
          <div className="text-end">
            <p className="text-xs text-[var(--text-muted)]">{t("dashboard.recurring.totalMonthly")}</p>
            <p dir="ltr" data-testid="recurring-total" className="type-stat text-start">{formatCurrency(data.total_monthly)}</p>
          </div>
        )}
      </div>

      {isLoading ? (
        <Skeleton variant="card" className="h-40" />
      ) : isLoadingError ? (
        <LoadError onRetry={refetch} />
      ) : isEmpty ? (
        <p className="text-[var(--text-muted)] text-sm py-6 text-center">{t("dashboard.recurring.empty")}</p>
      ) : (
        <div className="space-y-4">
          {pending.length > 0 && (
            <section
              aria-label={t("dashboard.recurring.review.title")}
              className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-2.5"
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-amber-300">
                    {t("dashboard.recurring.review.title")}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {t("dashboard.recurring.review.subtitle", {
                      count: pending.length,
                      amount: formatCurrency(data?.pending_monthly ?? 0),
                    })}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={pending.length === 0}
                  onClick={() => decideAll(pending, "confirmed")}
                  className="shrink-0 text-xs px-2 py-1 rounded-lg bg-[var(--primary)]/15 text-[var(--primary-text)] hover:bg-[var(--primary)]/25 disabled:opacity-50 transition-colors"
                >
                  {t("dashboard.recurring.review.confirmAll")}
                </button>
              </div>

              {/* Capped below lg so a long backlog of candidates cannot push
                  the confirmed charges far down the page — but only once the
                  cap hides a row, so a short list still lets a drag across it
                  scroll the page. On lg+ the dashboard already caps the whole
                  card at the row height and scrolls it, so an inner cap there
                  only shrank the list to a sliver of an otherwise empty card. */}
              <div
                ref={pendingListRef}
                className={`space-y-1.5 ${pendingCapped ? "max-lg:max-h-[220px] max-lg:overflow-y-auto max-lg:pe-1" : ""}`}
              >
                {pending.map((item) => (
                  <div
                    key={item.normalized}
                    data-testid="recurring-pending-item"
                    className="flex items-center gap-2 py-2 px-2.5 rounded-lg bg-[var(--surface)]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate" dir="auto" title={item.label}>
                        {item.label}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="text-2xs text-[var(--text-muted)]">
                          {t(
                            item.amount_kind === "metered"
                              ? "dashboard.recurring.review.evidenceMetered"
                              : "dashboard.recurring.review.evidence",
                            {
                              cadence: t(
                                `dashboard.recurring.cadence.${item.cadence}`,
                              ),
                              count: item.occurrences,
                              amount: formatCurrency(item.amount),
                            },
                          )}
                        </span>
                        {item.is_payback && <PaybackChip />}
                        {item.status === "ended" && <StatusBadge item={item} />}
                        <span
                          className={`text-2xs px-1.5 py-0.5 rounded ${
                            item.confidence >= 0.85
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-[var(--surface-light)] text-[var(--text-muted)]"
                          }`}
                        >
                          {t("dashboard.recurring.review.confidence", {
                            percent: Math.round(item.confidence * 100),
                          })}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={t("dashboard.recurring.review.confirm", { label: item.label })}
                        title={t("dashboard.recurring.review.confirm", { label: item.label })}
                        onClick={() => decideOne(item, "confirmed")}
                        className="p-2 rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                      >
                        <Check size={16} />
                      </button>
                      <button
                        type="button"
                        aria-label={t("dashboard.recurring.review.dismiss", { label: item.label })}
                        title={t("dashboard.recurring.review.dismiss", { label: item.label })}
                        onClick={() => decideOne(item, "dismissed")}
                        className="p-2 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition-colors"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {repriced.length > 0 && (
            <section
              aria-label={t("dashboard.recurring.price.title")}
              className="rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/5 p-2.5"
            >
              <p className="text-sm font-bold text-[var(--primary-text)]">
                {t("dashboard.recurring.price.title")}
              </p>
              <p className="mb-2 text-xs text-[var(--text-muted)]">
                {t("dashboard.recurring.price.subtitle")}
              </p>
              <div className="space-y-1.5">
                {repriced.map((item) => {
                  const answer = (decision: RecurringPriceDecisionInput["decision"]) =>
                    answerPrice.mutate({
                      normalized: item.normalized,
                      decision,
                      charge_date: item.last_date,
                      amount: item.last_amount,
                      previous_amount: item.previous_amount,
                    });
                  return (
                    <div
                      key={item.normalized}
                      data-testid="recurring-price-question"
                      className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface)] px-2.5 py-2"
                    >
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="truncate text-sm font-medium" dir="auto" title={item.label}>
                          {item.label}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          <span className="font-semibold tabular-nums text-[var(--text)]">
                            <span dir="ltr">{formatCurrency(item.previous_amount)}</span> <ForwardArrow />{" "}
                            <span dir="ltr">{formatCurrency(item.last_amount)}</span>
                          </span>{" "}
                          · {formatDate(item.last_date)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={t("dashboard.recurring.price.newPriceFor", { label: item.label })}
                          onClick={() => answer("new_price")}
                          className="rounded-lg bg-[var(--primary)]/15 px-2.5 py-1.5 text-xs text-[var(--primary-text)] transition-colors hover:bg-[var(--primary)]/25"
                        >
                          {t("dashboard.recurring.price.newPrice")}
                        </button>
                        <button
                          type="button"
                          aria-label={t("dashboard.recurring.price.oneOffFor", { label: item.label })}
                          onClick={() => answer("one_off")}
                          className="rounded-lg bg-[var(--surface-light)] px-2.5 py-1.5 text-xs transition-colors hover:bg-[var(--surface-light)]/70"
                        >
                          {t("dashboard.recurring.price.oneOff")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {confirmed.length === 0 ? (
            <p className="text-[var(--text-muted)] text-xs py-2 text-center">
              {t(
                pending.length > 0
                  ? "dashboard.recurring.noneConfirmed"
                  : "dashboard.recurring.noneRunning",
              )}
            </p>
          ) : (
            <div
              ref={confirmedListRef}
              className={`space-y-1.5 ${confirmedCapped ? "max-lg:max-h-[360px] max-lg:overflow-y-auto max-lg:pe-1" : ""}`}
            >
              {confirmed.map((item) => (
                <div
                  key={item.normalized}
                  data-testid="recurring-confirmed-item"
                  className={`flex items-center gap-2 py-2 px-1 sm:px-2.5 rounded-lg hover:bg-[var(--surface-light)]/40 transition-colors ${
                    item.status === "ended" ? "opacity-60" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate" dir="auto" title={item.label}>{item.label}</p>
                    {/* Icons rather than worded badges keep this to one line
                        on an ordinary phone. Where it still cannot fit, the
                        date wraps whole: never clipped, never over the amount. */}
                    <div className="flex items-center flex-wrap gap-x-1.5 gap-y-1 mt-0.5 min-w-0" data-testid="recurring-item-meta">
                      <span
                        className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-[var(--surface-light)] text-[var(--text-muted)]"
                        title={t(`dashboard.recurring.cadence.${item.cadence}`)}
                      >
                        {t(`dashboard.recurring.cadenceShort.${item.cadence}`)}
                      </span>
                      {item.is_payback && <PaybackBadge />}
                      <StatusBadge item={item} />
                      {item.status !== "ended" && (
                        <span
                          className="flex items-center gap-1 whitespace-nowrap text-2xs text-[var(--text-muted)]"
                          title={t("dashboard.recurring.next", { date: formatDate(item.next_expected_date) })}
                        >
                          <CalendarClock size={10} className="shrink-0" aria-hidden />
                          <span className="sr-only">{t("dashboard.recurring.nextLabel")}</span>
                          <span>{formatDate(item.next_expected_date)}</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-end shrink-0">
                    <p
                      dir="ltr"
                      className={`text-sm font-bold tabular-nums ${item.is_payback ? "text-emerald-400" : ""}`}
                    >
                      {item.is_payback && "+"}
                      {formatCurrency(item.amount)}
                    </p>
                    <p className="text-2xs text-[var(--text-muted)]">
                      {t("dashboard.recurring.perMonth", { amount: formatCurrency(Math.abs(item.monthly_equivalent)) })}
                    </p>
                  </div>
                  {/* Two different retractions: send it back to review when
                      the verdict was premature, or drop it for good when it
                      was never a subscription. Rarely needed, so they sit
                      behind one button and leave the row to the charge. */}
                  <div className="-me-1.5 shrink-0">
                    <RowActionsMenu size="card">
                      {(close) => (
                        <>
                          <RowMenuItem
                            icon={<RotateCcw size={16} />}
                            label={t("dashboard.recurring.review.unconfirm")}
                            onClick={() => {
                              close();
                              decideOne(item, "pending");
                            }}
                          />
                          <RowMenuItem
                            destructive
                            icon={<X size={16} />}
                            label={t("dashboard.recurring.review.remove")}
                            onClick={() => {
                              close();
                              decideOne(item, "dismissed");
                            }}
                          />
                        </>
                      )}
                    </RowActionsMenu>
                  </div>
                </div>
              ))}
            </div>
          )}

          {showDismissed && dismissed.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--surface-light)] pt-2">
              {dismissed.map((item) => (
                <div
                  key={item.normalized}
                  data-testid="recurring-dismissed-item"
                  className="flex items-center gap-2 py-2 px-2.5 rounded-lg opacity-60"
                >
                  {/* What it cost and how often it billed, because that is
                      what tells the user whether ruling it out was a
                      mistake — a bare merchant label does not. */}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate" dir="auto" title={item.label}>
                      {item.label}
                    </p>
                    <p className="text-2xs text-[var(--text-muted)]">
                      {t("dashboard.recurring.review.evidence", {
                        cadence: t(`dashboard.recurring.cadence.${item.cadence}`),
                        count: item.occurrences,
                        amount: formatCurrency(item.amount),
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => decideOne(item, "pending")}
                    className="shrink-0 text-xs px-2 py-1 rounded-lg bg-[var(--surface-light)] hover:bg-[var(--surface-light)]/70 transition-colors"
                  >
                    {t("dashboard.recurring.review.restore")}
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap">
            {(showDismissed || (data?.dismissed_count ?? 0) > 0) && (
              <button
                type="button"
                onClick={() => setShowDismissed((shown) => !shown)}
                className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
              >
                {showDismissed ? <EyeOff size={12} /> : <Eye size={12} />}
                {showDismissed
                  ? t("dashboard.recurring.review.hideDismissed")
                  : t("dashboard.recurring.review.showDismissed", {
                      count: data?.dismissed_count ?? 0,
                    })}
              </button>
            )}
            {/* Counted off the unfiltered list, so the toggle still offers
                the way back when every charge on the card has ended. */}
            {(showEnded || ended.length > 0) && (
              <button
                type="button"
                data-testid="recurring-toggle-ended"
                onClick={() => setShowEnded((shown) => !shown)}
                className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text)] transition-colors"
              >
                {showEnded ? <EyeOff size={12} /> : <Eye size={12} />}
                {showEnded
                  ? t("dashboard.recurring.review.hideEnded")
                  : t("dashboard.recurring.review.showEnded", {
                      count: ended.length,
                    })}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

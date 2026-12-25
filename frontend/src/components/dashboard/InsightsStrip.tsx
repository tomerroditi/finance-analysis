import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Info, Sparkles, Lightbulb, X, Undo2 } from "lucide-react";
import { analyticsApi, type Insight } from "../../services/api";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useDashboardLayout, type DashboardCardId } from "../../hooks/useDashboardLayout";
import { formatCurrency } from "../../utils/numberFormatting";
import { usePendingRows } from "../../hooks/usePendingRows";
import type { RefreshPlan } from "../../queryInvalidation";

const SEVERITY_STYLES: Record<Insight["severity"], { box: string; icon: typeof Info }> = {
  warning: { box: "bg-amber-500/10 border-amber-500/25 text-amber-300", icon: AlertTriangle },
  info: { box: "bg-blue-500/10 border-blue-500/25 text-blue-300", icon: Info },
  positive: { box: "bg-emerald-500/10 border-emerald-500/25 text-emerald-300", icon: Sparkles },
};

/** A card the user dismissed, and the position it held in the list. */
interface DismissedInsight {
  insight: Insight;
  index: number;
}

/**
 * Insight codes that only restate what a full dashboard card already shows:
 * the "This Month" hero *is* the pace projection, and the Subscriptions panel
 * already carries the review queue and each item's new / price-changed badge.
 *
 * Which cards are on screen is a browser-local layout preference, so the
 * backend can't make this call — it ships every insight it finds and the strip
 * drops the ones the user is already reading elsewhere. Hide the sibling card
 * and its insight comes back, which is the point: the strip fills the gap
 * rather than duplicating the page.
 */
const RESTATED_BY: Partial<Record<string, DashboardCardId>> = {
  overspendPace: "forecast",
  onTrack: "forecast",
  recurringToReview: "recurring",
  newRecurring: "recurring",
  priceIncrease: "recurring",
  priceDecrease: "recurring",
};

/**
 * Build the human-readable message for an insight by mapping its ``code`` to a
 * translated, interpolated string. Currency/labels are formatted client-side so
 * copy stays bilingual without backend string formatting.
 */
function useInsightMessage() {
  const { t } = useTranslation();
  return (insight: Insight): string => {
    const d = insight.data;
    const money = (v: unknown) => formatCurrency(typeof v === "number" ? v : Number(v) || 0);
    switch (insight.code) {
      case "categorySpike":
        return t("dashboard.insights.categorySpike", {
          percent: d.percent, category: d.category, amount: money(d.amount),
        });
      case "overspendPace":
        return t("dashboard.insights.overspendPace", { amount: money(d.amount) });
      case "onTrack":
        return t("dashboard.insights.onTrack", { amount: money(d.amount) });
      case "newRecurring":
        return t("dashboard.insights.newRecurring", {
          label: d.label, amount: money(d.amount),
          cadence: t(`dashboard.recurring.cadence.${d.cadence}`),
        });
      case "priceIncrease":
        return t("dashboard.insights.priceIncrease", { label: d.label, delta: money(d.delta) });
      case "priceDecrease":
        return t("dashboard.insights.priceDecrease", { label: d.label, delta: money(d.delta) });
      case "largeTransaction":
        return t("dashboard.insights.largeTransaction", { label: d.label, amount: money(d.amount) });
      case "recurringToReview":
        return t("dashboard.insights.recurringToReview", {
          count: Number(d.count) || 0, amount: money(d.amount),
        });
      default:
        return "";
    }
  };
}

/** Horizontal strip of rule-based insight cards from ``/analytics/insights``. */
export function InsightsStrip() {
  const { t } = useTranslation();
  const qk = useQueryKeys();
  const queryClient = useQueryClient();
  const message = useInsightMessage();
  const { layout } = useDashboardLayout();
  // Every card dismissed in this visit, most recent last, so undo walks back
  // through them one at a time. Each entry keeps the card itself and where it
  // stood, so undo can put it back on screen before the slow insights
  // recompute answers. Kept in component state rather than derived: it is
  // about this interaction, not about what the server knows.
  const [undoStack, setUndoStack] = useState<DismissedInsight[]>([]);
  const lastDismissed = undoStack.at(-1);

  const { data } = useQuery({
    queryKey: qk.analytics.insights(),
    queryFn: async () => {
      const res = await analyticsApi.getInsights();
      return res.data;
    },
  });

  // A dismissal (or its undo) changes which cards the strip holds and
  // nothing else: the mutation cache refreshes the strip alone after it —
  // the refetch still matters, since a freed slot goes to the runner-up the
  // backend was holding back.
  const refresh: RefreshPlan = { only: [qk.analytics.insights()] };

  // Per card: dismissing one must not disable the dismiss button on every
  // other card while the write is out. See `usePendingRows`.
  const dismissing = usePendingRows();

  const dismiss = useMutation({
    mutationFn: (key: string) => analyticsApi.dismissInsight(key),
    // Drop the card from the cache before the round trip: a card that lingers
    // until the refetch lands reads as a click that did not register. The
    // refetch still follows, because dismissing frees a slot the backend may
    // fill with the runner-up it was holding back.
    onMutate: async (key) => {
      dismissing.begin(key);
      await queryClient.cancelQueries({ queryKey: qk.analytics.insights() });
      const previous = queryClient.getQueryData<Insight[]>(qk.analytics.insights());
      const list = previous ?? [];
      const index = list.findIndex((insight) => insight.key === key);
      queryClient.setQueryData<Insight[]>(qk.analytics.insights(), (old) =>
        (old ?? []).filter((insight) => insight.key !== key),
      );
      return {
        refresh,
        restore: () => {
          if (previous) queryClient.setQueryData(qk.analytics.insights(), previous);
        },
        dismissed: index >= 0 ? { insight: list[index], index } : null,
      };
    },
    onError: (_error, _key, context) => context?.restore(),
    // Offered only once the write has landed: an undo sent while the dismissal
    // is still in flight could reach the server first and be overwritten by it.
    onSuccess: (_res, _key, context) => {
      const dismissed = context?.dismissed;
      if (dismissed) setUndoStack((stack) => [...stack, dismissed]);
    },
    onSettled: (_data, _error, key) => dismissing.end(key),
  });

  const restore = useMutation({
    mutationFn: (entry: DismissedInsight) => analyticsApi.restoreInsight(entry.insight.key),
    // Put the card back where it was right away. Without this the undo button
    // vanished on click and the card only reappeared once the insights
    // recompute answered — seconds later, which reads as an undo that did
    // nothing.
    onMutate: async (entry) => {
      setUndoStack((stack) => stack.filter((item) => item.insight.key !== entry.insight.key));
      await queryClient.cancelQueries({ queryKey: qk.analytics.insights() });
      queryClient.setQueryData<Insight[]>(qk.analytics.insights(), (old) => {
        const current = old ?? [];
        if (current.some((insight) => insight.key === entry.insight.key)) return current;
        const next = [...current];
        next.splice(Math.min(entry.index, next.length), 0, entry.insight);
        return next;
      });
      return {
        refresh,
        restore: () => {
          queryClient.setQueryData<Insight[]>(qk.analytics.insights(), (old) =>
            (old ?? []).filter((insight) => insight.key !== entry.insight.key),
          );
          setUndoStack((stack) => [...stack, entry]);
        },
      };
    },
    onError: (_error, _entry, context) => context?.restore(),
  });

  const visible = (data ?? [])
    .filter((insight) => {
      const restatedBy = RESTATED_BY[insight.code];
      return !restatedBy || layout.hidden.includes(restatedBy);
    })
    // A code this build has no copy for renders as an empty card — better to
    // show nothing than a coloured box with an icon and no sentence.
    .map((insight) => ({ insight, text: message(insight) }))
    .filter(({ text }) => text !== "");

  if (visible.length === 0 && !lastDismissed) return null;

  return (
    <div>
      <div className="flex items-center gap-2 mb-2 text-[var(--text-muted)]">
        <Lightbulb size={14} />
        <p className="type-card-title text-[var(--text)]">{t("dashboard.insights.title")}</p>
        {!!lastDismissed && (
          <button
            type="button"
            data-testid="insight-undo"
            onClick={() => restore.mutate(lastDismissed)}
            // A dismissal joins the stack only once it is saved; until then
            // this would bring back the card dismissed before it.
            disabled={dismiss.isPending}
            className="type-label ms-auto flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] transition-colors disabled:opacity-50"
          >
            <Undo2 size={12} />
            {t("dashboard.insights.undo")}
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
        {visible.map(({ insight, text }) => {
          const style = SEVERITY_STYLES[insight.severity];
          const Icon = style.icon;
          return (
            <div
              key={insight.key}
              data-testid="insight-card"
              data-insight-key={insight.key}
              className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 ${style.box}`}
            >
              <Icon size={16} className="shrink-0 mt-0.5" />
              <p className="text-sm leading-snug text-[var(--text)]" dir="auto">
                {text}
              </p>
              <button
                type="button"
                aria-label={t("dashboard.insights.dismiss")}
                title={t("dashboard.insights.dismiss")}
                data-testid="insight-dismiss"
                onClick={() => dismiss.mutate(insight.key)}
                disabled={dismissing.isPending(insight.key)}
                className="ms-auto shrink-0 -me-1 -mt-0.5 p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-light)] transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

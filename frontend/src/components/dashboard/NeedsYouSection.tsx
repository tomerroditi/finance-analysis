import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BellRing,
  ChevronLeft,
  ChevronRight,
  Database,
  Repeat,
  Tags,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { analyticsApi, pendingRefundsApi, transactionsApi } from "../../services/api";
import { BudgetAlertsPopup } from "../layout/BudgetAlertsPopup";
import { RefundsDialog } from "./RefundsDialog";
import { StaleSourcesDialog } from "./StaleSourcesDialog";
import { TagReviewDialog } from "./TagReviewDialog";
import { useQueryKeys } from "../../hooks/useQueryKeys";
import { useBudgetAlerts } from "../../hooks/useBudgetAlerts";
import { useBudgetAlertDismissals } from "../../hooks/useBudgetAlertDismissals";
import { useStaleSources } from "../../hooks/useStaleSources";
import { isPensionOnly } from "../../utils/lastScrapes";
import { dashboardCardLink } from "../../hooks/useScrollToDashboardCard";
import { ForwardArrow } from "../common/ForwardArrow";
import { formatCurrency } from "../../utils/numberFormatting";

type Tone = "amber" | "rose" | "blue";

const TONE_CLASS: Record<Tone, string> = {
  amber: "bg-amber-500/10 text-amber-400",
  rose: "bg-rose-500/10 text-rose-400",
  blue: "bg-blue-500/10 text-[var(--primary-text)]",
};

type NeedsYouDialog = "uncategorized" | "budgets" | "refunds" | "sources";

interface NeedsYouItem {
  id: string;
  icon: LucideIcon;
  tone: Tone;
  count: number;
  label: string;
  detail: ReactNode;
  /** A row opens its dialog, or leads to a card of this dashboard. */
  action: { dialog: NeedsYouDialog } | { to: string };
}

/**
 * Everything waiting on a decision, in one place at the top of the dashboard:
 * transactions to categorize, recurring charges to confirm or whose price
 * moved, budgets at their limit, refunds still owed and accounts that stopped syncing. Every one is
 * handled without leaving the dashboard: a row opens its dialog over the page,
 * and recurring charges bring up their own card. The section is absent when
 * nothing is waiting, but an open dialog outlives it — tagging the last
 * transaction must not close the queue on its summary.
 *
 * Every read here is one another part of the page already makes (the
 * navigation badges, the alerts bell, the recurring and refunds cards), so
 * the list costs the dashboard no request of its own.
 */
export function NeedsYouSection() {
  const { t, i18n } = useTranslation();
  const qk = useQueryKeys();
  const [openDialog, setOpenDialog] = useState<NeedsYouDialog | null>(null);
  const closeDialog = () => setOpenDialog(null);
  const Chevron = i18n.dir() === "rtl" ? ChevronLeft : ChevronRight;

  const { data: uncategorized } = useQuery({
    queryKey: qk.transactions.uncategorizedCount(),
    queryFn: () => transactionsApi.getUncategorizedCount().then((res) => res.data),
    staleTime: 5 * 60 * 1000,
  });

  const { data: recurring } = useQuery({
    queryKey: qk.analytics.recurring(false),
    queryFn: () => analyticsApi.getRecurring(false).then((res) => res.data),
  });

  const { data: refunds } = useQuery({
    queryKey: qk.pendingRefunds.all(),
    queryFn: () => pendingRefundsApi.getAll().then((res) => res.data),
  });

  const { data: alertsData } = useBudgetAlerts();
  const { isDismissed } = useBudgetAlertDismissals(alertsData?.year, alertsData?.month);
  const { waiting: staleSources } = useStaleSources();

  const items = useMemo<NeedsYouItem[]>(() => {
    const list: NeedsYouItem[] = [];

    const untagged = uncategorized?.count ?? 0;
    if (untagged > 0) {
      list.push({
        id: "uncategorized",
        icon: Tags,
        tone: "amber",
        count: untagged,
        label: t("dashboard.needsYou.uncategorized"),
        detail: t("dashboard.needsYou.uncategorizedDetail"),
        action: { dialog: "uncategorized" },
      });
    }

    const pendingRecurring = recurring?.pending_count ?? 0;
    if (pendingRecurring > 0) {
      list.push({
        id: "recurring",
        icon: Repeat,
        tone: "blue",
        count: pendingRecurring,
        label: t("dashboard.needsYou.recurring"),
        detail: (
          <>
            <span dir="ltr">{formatCurrency(recurring?.pending_monthly ?? 0)}</span>{" "}
            {t("dashboard.needsYou.recurringDetail")}
          </>
        ),
        action: { to: dashboardCardLink("recurring") },
      });
    }

    const repriced = (recurring?.items ?? []).filter((item) => item.needs_price_answer);
    if (repriced.length > 0) {
      const [first] = repriced;
      list.push({
        id: "recurring-price",
        icon: Repeat,
        tone: "amber",
        count: repriced.length,
        label: t("dashboard.needsYou.recurringPrice"),
        detail: (
          <>
            <span>
              <span dir="ltr">{formatCurrency(first.previous_amount)}</span> <ForwardArrow />{" "}
              <span dir="ltr">{formatCurrency(first.last_amount)}</span>
            </span>{" "}
            · <span dir="auto">{first.label}</span>
          </>
        ),
        action: { to: dashboardCardLink("recurring") },
      });
    }

    const alerts = (alertsData?.alerts ?? []).filter((a) => !isDismissed(a.rule_id));
    if (alerts.length > 0) {
      const worst = alerts.reduce((a, b) => (b.percentage > a.percentage ? b : a));
      list.push({
        id: "budgets",
        icon: BellRing,
        tone: "rose",
        count: alerts.length,
        label: t("dashboard.needsYou.budgets"),
        detail: (
          <>
            <span dir="auto">{worst.name}</span> ·{" "}
            <span dir="ltr">{Math.round(worst.percentage * 100)}%</span>
          </>
        ),
        action: { dialog: "budgets" },
      });
    }

    const openRefunds = (refunds ?? []).filter(
      (r) => r.status === "pending" || r.status === "partial",
    );
    if (openRefunds.length > 0) {
      const owed = openRefunds.reduce(
        (sum, r) => sum + (r.remaining ?? r.expected_amount - (r.total_refunded ?? 0)),
        0,
      );
      list.push({
        id: "refunds",
        icon: Undo2,
        tone: "amber",
        count: openRefunds.length,
        label: t("dashboard.needsYou.refunds"),
        detail: (
          <>
            <span dir="ltr">{formatCurrency(owed)}</span> {t("dashboard.needsYou.refundsDetail")}
          </>
        ),
        action: { dialog: "refunds" },
      });
    }

    if (staleSources.length > 0) {
      list.push({
        id: "sources",
        icon: Database,
        tone: "rose",
        count: staleSources.length,
        label: t("dashboard.needsYou.sources"),
        detail: t(
          isPensionOnly(staleSources)
            ? "dashboard.needsYou.sourcesDetailPension"
            : "dashboard.needsYou.sourcesDetail",
        ),
        action: { dialog: "sources" },
      });
    }

    return list;
  }, [uncategorized, recurring, alertsData, isDismissed, refunds, staleSources, t]);

  const rowClass =
    "group flex w-full min-w-0 items-center gap-3 rounded-lg border border-[var(--surface-light)] bg-[var(--background)]/40 px-3 py-2.5 text-start transition-colors hover:border-[var(--primary)]/50 hover:bg-[var(--surface-light)]/40";

  return (
    <>
      {items.length > 0 && (
        <section
          data-testid="needs-you"
          aria-label={t("dashboard.needsYou.title")}
          className="rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] p-3 sm:p-4"
        >
          <div className="mb-2.5 flex items-baseline justify-between gap-2">
            <h2 className="type-card-title">{t("dashboard.needsYou.title")}</h2>
            <p className="hidden text-xs text-[var(--text-muted)] sm:block">{t("dashboard.needsYou.subtitle")}</p>
          </div>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
            {items.map((item) => {
              const { action } = item;
              const body = (
                <>
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TONE_CLASS[item.tone]}`}>
                    <item.icon size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span dir="ltr" className="text-base font-bold tabular-nums">{item.count}</span>
                      <span className="truncate text-sm font-semibold">{item.label}</span>
                    </span>
                    <span className="block truncate text-xs text-[var(--text-muted)]">{item.detail}</span>
                  </span>
                  <Chevron size={16} className="shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--primary-text)]" />
                </>
              );
              return (
                <li key={item.id} data-testid={`needs-you-${item.id}`} className="min-w-0">
                  {"to" in action ? (
                    <Link to={action.to} className={rowClass}>{body}</Link>
                  ) : (
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setOpenDialog(action.dialog)}
                      className={rowClass}
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {/* Boxless, so the page's row spacing never pads a full-screen overlay. */}
      <div className="contents">
        {openDialog === "uncategorized" && <TagReviewDialog onClose={closeDialog} />}
        {openDialog === "refunds" && <RefundsDialog onClose={closeDialog} />}
        {openDialog === "sources" && <StaleSourcesDialog onClose={closeDialog} />}
        <BudgetAlertsPopup isOpen={openDialog === "budgets"} onClose={closeDialog} />
      </div>
    </>
  );
}

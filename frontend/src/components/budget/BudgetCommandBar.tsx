import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import i18n from "../../i18n";

interface PeriodNavProps {
  /** Rendered inside the `h2` — "July 2026" for a month, "2026" for a year. */
  label: React.ReactNode;
  isCurrent: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  todayTitle: string;
  /** Year labels are numerals only and need an explicit LTR run under RTL. */
  ltr?: boolean;
  /**
   * The label's fixed width from `md:` up. Below it the stepper fills what
   * its row leaves — constant within the page, so the arrows still don't
   * jump between months, and wide enough for the full month name whatever
   * font the platform renders it in.
   */
  widthClass?: string;
}

/**
 * One height for every control in the bar.
 *
 * They were each sized by their own padding, so a row of five controls came
 * out at five heights — the period stepper 38px (its border sat outside the
 * arrows' 36), "Today" 27, the freshness chip 25, against 36px tabs and
 * primary action. Pin the height and let padding only set the width.
 *
 * Height ONLY — deliberately no `shrink-0`. The period stepper has to be able
 * to shrink (its label truncates); pinning it un-shrinkable pushes the whole
 * page sideways on a phone, which `budget.spec.ts` guards against.
 */
export const BAR_CONTROL = "h-9";

const NAV_BUTTON =
  "h-full px-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-default)] hover:bg-[var(--surface-light)] transition-colors";

/** Prev / label / next, shared by the monthly and yearly command bars. */
export const PeriodNav: React.FC<PeriodNavProps> = ({
  label,
  isCurrent,
  onPrev,
  onNext,
  onToday,
  todayTitle,
  ltr = false,
  widthClass = "md:w-40",
}) => {
  const { t } = useTranslation();
  const isRtl = i18n.language === "he";

  return (
    /* Below `md:` the stepper keeps room for the longest month name and lets
       its neighbours (Closed, the freshness chip) wrap to the next line;
       with `min-w-0` it gave them its room instead and shrank the month to
       its first letter. */
    <div className="flex flex-1 md:flex-none items-center gap-1 md:gap-2 md:min-w-0">
      <div
        className={`flex flex-1 md:flex-none items-center min-w-[12.5rem] md:min-w-0 rounded-xl border border-[var(--surface-light)] bg-[var(--surface-light)]/30 ${BAR_CONTROL}`}
      >
        <button
          onClick={onPrev}
          aria-label={t("common.previous")}
          className={`${NAV_BUTTON} shrink-0`}
        >
          {isRtl ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
        </button>
        <h2
          // Fixed width keeps the arrows from jumping between months, but it
          // must still be able to shrink: at a narrow width the whole nav
          // group is otherwise un-shrinkable and pushes the page sideways.
          className={`flex-1 md:flex-none min-w-0 px-1 text-center text-sm md:text-base font-semibold text-[var(--text-default)] select-none truncate max-w-full ${widthClass}`}
          {...(ltr ? { dir: "ltr" } : {})}
        >
          {label}
        </h2>
        <button
          onClick={onNext}
          aria-label={t("common.next")}
          className={`${NAV_BUTTON} shrink-0`}
        >
          {isRtl ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
        </button>
      </div>
      {!isCurrent && (
        <button
          onClick={onToday}
          title={todayTitle}
          className={`inline-flex items-center px-2.5 text-xs font-medium text-[var(--primary)] bg-[var(--primary)]/10 hover:bg-[var(--primary)]/20 rounded-lg transition-colors whitespace-nowrap ${BAR_CONTROL}`}
        >
          {t("common.today")}
        </button>
      )}
    </div>
  );
};

interface BudgetCommandBarProps {
  /** The Monthly / Yearly / Projects tab group, owned by the page. */
  tabs: React.ReactNode;
  /** Period navigation (monthly, yearly) or the project picker. */
  children?: React.ReactNode;
  /** Freshness chip, shown beside the primary action. */
  freshnessBadge?: React.ReactNode;
  /** Primary action(s) — "Add Rule", "New Project", … */
  actions?: React.ReactNode;
}

/**
 * One control row for the whole page: tabs, period navigation, freshness and
 * the primary action.
 *
 * Replaces the tab bar plus a per-tab header card (MonthHeader / YearHeader /
 * ProjectSelectorHeader), which between them cost three stacked full-width
 * blocks before any budget figure appeared.
 *
 * On mobile the bar stacks: tabs scroll on their own row (they must never
 * squish — see frontend_responsive.md → "Tab Bars & Button Groups"), controls
 * follow underneath.
 */
export const BudgetCommandBar: React.FC<BudgetCommandBarProps> = ({
  tabs,
  children,
  freshnessBadge,
  actions,
}) => {
  const tabStripRef = useRef<HTMLDivElement>(null);

  // On a phone the strip scrolls, and the tab you are on is not necessarily
  // inside the scrolled window: opening the page on the last tab — a `?tab=`
  // deep link from the dashboard's budget card, or a click on a tab that was
  // itself only half in view — left the active pill clipped at the edge, so
  // the bar showed every tab except the one being looked at. Each switch
  // mounts a different view, and with it a fresh bar, so bringing the pressed
  // tab into view on mount covers the deep link and the click alike.
  useEffect(() => {
    const strip = tabStripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    // `scrollBy` is absent under jsdom, where there is no layout to scroll.
    if (!strip || !active || typeof strip.scrollBy !== "function") return;

    const stripBox = strip.getBoundingClientRect();
    const tabBox = active.getBoundingClientRect();
    const margin = 8;
    // Physical deltas rather than `scrollLeft` arithmetic: `scrollLeft`'s
    // origin flips under RTL while `scrollBy`'s axis does not.
    // `scrollIntoView` is not an option either — it would also scroll the
    // page vertically, away from whatever the user was reading.
    const delta =
      tabBox.left < stripBox.left + margin
        ? tabBox.left - stripBox.left - margin
        : tabBox.right > stripBox.right - margin
          ? tabBox.right - stripBox.right + margin
          : 0;
    if (delta !== 0) strip.scrollBy({ left: delta });
  }, []);

  // A scrolling strip with its scrollbar hidden gives no sign that there is
  // more of it: on a phone the last tab was simply cut off mid-word. A fade
  // over the trailing edge says "this continues" for as long as it does.
  // `Math.abs` because `scrollLeft` runs negative under RTL.
  const [moreTabs, setMoreTabs] = useState(false);
  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setMoreTabs(Math.abs(strip.scrollLeft) + strip.clientWidth < strip.scrollWidth - 4);
    measure();
    strip.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => {
      strip.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);

  return (
    /* `flex-wrap` on the row layout as well as the column one: the bar packs
       tabs + period nav + actions onto a single line from `md:` up, and at the
       narrow end of that range (or while the sidebar margin animates after a
       resize) they don't fit. Without wrapping, the bar grows past `main` and
       scrolls the page sideways. */
    /* `md:items-start`, not `items-center`: every control is `BAR_CONTROL`
       tall, so a one-line bar looks the same either way, but when the
       controls wrap to a second line (a selected project's four actions) a
       centred tab strip slid down to the middle of the taller bar — the tabs
       moved every time the user switched to Projects. */
    <div className="bg-[var(--surface)] p-2 md:p-3 rounded-2xl shadow-sm border border-[var(--surface-light)] flex flex-col md:flex-row md:flex-wrap md:items-start gap-2 md:gap-3">
      {/* `max-w-full` matters as much as the scroll container: with `md:w-auto`
          alone the strip is content-sized, so at a width where the labels don't
          fit (including mid-transition, while the sidebar margin animates) it
          grows past its parent and scrolls the page instead of itself. */}
      {/* The strip carries the shared control height, not the tabs: its own
          padding used to sit outside them, so the segmented control stood 44px
          tall against every other control's 36. `p-0.5` keeps the active pill
          visibly inset; the tabs stretch to fill what's left. */}
      {/* The rounded background sits on the wrapper, not on the scroller: a
          scroll container paints its scrollbar in its border box, where the
          corner radius does not clip it, so the strip's own scrollbar rode
          over its rounded corners. */}
      <div className="relative w-full md:w-auto max-w-full min-w-0 bg-[var(--surface-light)]/40 rounded-xl overflow-hidden">
        <div
          ref={tabStripRef}
          data-testid="budget-tab-strip"
          className={`${BAR_CONTROL} flex w-full gap-1 p-0.5 overflow-x-auto scrollbar-auto-hide`}
        >
          {tabs}
        </div>
        {moreTabs && (
          <span
            aria-hidden
            data-testid="budget-tab-strip-more"
            className="pointer-events-none absolute inset-y-0 end-0 w-10 bg-gradient-to-l rtl:bg-gradient-to-r from-[var(--surface)] to-transparent"
          />
        )}
      </div>

      {/* `flex-wrap` is load-bearing: period nav + freshness chip + the primary
          action are all `whitespace-nowrap`, so without it they push the bar —
          and the whole page — past a 375px viewport. */}
      <div className="flex flex-wrap items-center justify-between md:justify-start gap-2 md:gap-3 flex-1 min-w-0">
        {children}
        {/* The actions wrap among themselves too: a selected project brings
            four `whitespace-nowrap` buttons (new, savings goal, close,
            delete), wider together than a phone, and an unwrappable group
            ran off the edge of the bar with the last ones out of reach. */}
        <div className="flex flex-wrap items-center gap-2 md:ms-auto shrink-0 max-w-full">
          {freshnessBadge}
          {actions}
        </div>
      </div>
    </div>
  );
};

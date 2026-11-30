import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatMonthCompact } from "../../utils/dateFormatting";
import { barCap } from "../dashboard/incomeExpensesScope";

export interface MonthTrendPoint {
  year: number;
  month: number;
  budget: number;
  actual: number;
}

interface MonthTrendStripProps {
  points: MonthTrendPoint[];
  year: number;
  month: number;
  onSelect: (year: number, month: number) => void;
}

const BAR_AREA = 56;
/** Height of the hatched tip a month past the scale is drawn with. */
const TIP = 12;

/**
 * Budget vs actual, one column per month, scrolled sideways through every
 * month that has a budget or spending. The viewed month is highlighted and
 * kept in view; tapping a column opens that month.
 *
 * One scale for the whole strip, so nothing rescales as it scrolls. It tops
 * out at the highest budget or 1.6× the median month's spend (`barCap`, the
 * dashboard ledger's rule), whichever is higher, rather than the biggest month, so a single wedding month cannot flatten every other
 * bar: a month past the scale is drawn full height with a hatched, dashed tip,
 * and its tooltip still carries the exact figure.
 */
export function MonthTrendStrip({ points, year, month, onSelect }: MonthTrendStripProps) {
  const { t } = useTranslation();
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const active = scroller?.querySelector<HTMLElement>('[aria-current="date"]');
    // `scrollBy` is absent under jsdom, where there is no layout to scroll.
    if (!scroller || !active || typeof scroller.scrollBy !== "function") return;
    const box = scroller.getBoundingClientRect();
    const column = active.getBoundingClientRect();
    // Physical deltas: `scrollLeft`'s origin flips under RTL, `scrollBy`'s does not.
    const delta = column.left + column.width / 2 - (box.left + box.width / 2);
    if (Math.abs(delta) > 1) scroller.scrollBy({ left: delta });
  }, [year, month, points.length]);

  if (points.length === 0) return null;

  const peak = Math.max(...points.map((p) => Math.max(p.budget, p.actual)), 1);
  // Budgets are set by hand and never the anomaly, so the ceiling always
  // clears the highest one and only spending can run past it.
  const ceiling = Math.min(
    peak,
    Math.max(Math.max(...points.map((p) => p.budget)), barCap(points.map((p) => p.actual))),
  );
  const scale = (value: number) =>
    (Math.min(Math.max(value, 0), ceiling) / ceiling) * BAR_AREA;

  return (
    <div className="mt-3 pt-3 border-t border-[var(--surface-light)]">
      <p className="text-[10px] sm:text-xs text-[var(--text-muted)] uppercase tracking-wide">
        {t("budget.trend.title")}
      </p>
      <div
        ref={scrollerRef}
        data-testid="month-trend-strip"
        className="mt-1.5 flex gap-1 overflow-x-auto scrollbar-auto-hide pb-1"
      >
        {points.map((point) => {
          const key = `${point.year}-${String(point.month).padStart(2, "0")}`;
          const isViewed = point.year === year && point.month === month;
          const over = point.budget > 0 && point.actual > point.budget;
          const capped = point.actual > ceiling;
          const barColor = over ? "#f43f5e" : "#10b981";
          const label = formatMonthCompact(`${key}-01`);
          const summary = t("budget.trend.monthSummary", {
            month: label,
            spent: formatCurrency(point.actual),
            budget: point.budget > 0 ? formatCurrency(point.budget) : "—",
          });
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelect(point.year, point.month)}
              aria-current={isViewed ? "date" : undefined}
              aria-label={summary}
              title={summary}
              data-over={over || undefined}
              className={`flex-1 shrink-0 min-w-9 flex flex-col items-center gap-1 rounded-lg pt-1 pb-0.5 transition-colors ${
                isViewed ? "bg-[var(--surface-light)]/60" : "hover:bg-[var(--surface-light)]/30"
              }`}
            >
              <span className="relative w-4 sm:w-6" style={{ height: BAR_AREA }}>
                <span
                  data-capped={capped || undefined}
                  className={`absolute inset-x-0 bottom-0 rounded-t-sm ${isViewed ? "" : "opacity-60"}`}
                  style={{
                    height: scale(point.actual),
                    background: capped
                      ? `linear-gradient(to top, ${barColor} calc(100% - ${TIP}px), transparent calc(100% - ${TIP}px)), repeating-linear-gradient(-45deg, ${barColor} 0 1.5px, transparent 1.5px 4.5px)`
                      : barColor,
                    borderTop: capped ? `1px dashed ${barColor}` : undefined,
                  }}
                />
                {point.budget > 0 && (
                  <span
                    data-testid="month-budget-mark"
                    className="absolute -inset-x-1 border-t border-dashed border-[var(--text-muted)]"
                    style={{ bottom: scale(point.budget) }}
                  />
                )}
              </span>
              <span
                className={`text-[10px] leading-none whitespace-nowrap ${
                  isViewed ? "font-bold text-[var(--text-default)]" : "text-[var(--text-muted)]"
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

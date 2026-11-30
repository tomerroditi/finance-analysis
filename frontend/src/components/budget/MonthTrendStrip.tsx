import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatCurrency } from "../../utils/numberFormatting";
import { formatMonthCompact } from "../../utils/dateFormatting";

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

/**
 * Budget vs actual, one column per month, scrolled sideways through every
 * month that has a budget or spending. The viewed month is highlighted and
 * kept in view; tapping a column opens that month.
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
  const scale = (value: number) => (Math.max(value, 0) / peak) * BAR_AREA;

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
              className={`shrink-0 w-9 flex flex-col items-center gap-1 rounded-lg pt-1 pb-0.5 transition-colors ${
                isViewed ? "bg-[var(--surface-light)]/60" : "hover:bg-[var(--surface-light)]/30"
              }`}
            >
              <span className="relative w-4" style={{ height: BAR_AREA }}>
                <span
                  className={`absolute inset-x-0 bottom-0 rounded-t-sm ${
                    over ? "bg-rose-500" : "bg-emerald-500"
                  } ${isViewed ? "" : "opacity-60"}`}
                  style={{ height: scale(point.actual) }}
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

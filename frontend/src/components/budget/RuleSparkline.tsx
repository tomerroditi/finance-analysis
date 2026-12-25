import React from "react";
import { useTranslation } from "react-i18next";
import { formatCompactCurrency } from "../../utils/numberFormatting";
import { cumulative, lastActivePeriod } from "../../utils/budgetTrends";

const GREEN = "#10b981";
const AMBER = "#f59e0b";
const ROSE = "#f43f5e";
const NEUTRAL = "#64748b";
const REFERENCE = "#94a3b8";

interface RuleSparklineProps {
  /** Spend per period, oldest first. */
  series: number[];
  /** Short labels for each period (e.g. "Feb"), used for the hover summary. */
  labels: string[];
  /** The rule's allocation ceiling. */
  budget: number;
  width?: number;
  height?: number;
  /**
   * Periods the rule spans (12 for a yearly rule). The line stops at the
   * last active period, so the empty tail reads as "time left".
   */
  totalPeriods: number;
  /** Draw the diagonal "you should be here by now" line (yearly only). */
  showPace?: boolean;
  /**
   * Periods already gone by (months elapsed, for a yearly rule). Pace is
   * measured against the calendar, so a caller that knows it passes it;
   * without it the last period with a charge stands in.
   */
  elapsedPeriods?: number;
}

function colorFor(spent: number, budget: number): string {
  if (budget <= 0) return NEUTRAL;
  if (spent > budget) return ROSE;
  if (spent > budget * 0.9) return AMBER;
  return GREEN;
}

/**
 * Burn-down for a yearly or project rule: a fixed pot spent down once, so the
 * question is "will it hold?".
 *
 * Cumulative spend against the ceiling, optionally with a pace diagonal: a row
 * can sit well under its ceiling and still be spending too fast for the year,
 * which the percentage column cannot express.
 *
 * The line takes its colour from `colorFor`, the same share-of-ceiling
 * thresholds the ledger row's dot, bar and percentage use. Pace gets its own
 * mark — the diagonal turns amber when the burn line is above it — rather than
 * the status colour: a rule at 85% of its ceiling is on track by every other
 * surface on the page (the year's health count included), and the trend must
 * not disagree with them.
 */
export const RuleSparkline: React.FC<RuleSparklineProps> = ({
  series,
  labels,
  budget,
  width = 74,
  height = 22,
  totalPeriods,
  showPace = false,
  elapsedPeriods,
}) => {
  const { t } = useTranslation();

  if (!series.length || series.every((v) => v === 0)) {
    return (
      <span
        className="inline-block text-[var(--text-muted)] text-2xs"
        aria-hidden="true"
      >
        —
      </span>
    );
  }

  const totals = cumulative(series);
  const last = lastActivePeriod(series);
  const finalValue = totals[last];
  const span = Math.max(totalPeriods, 2);
  const max = Math.max(budget, ...totals) * 1.1 || 1;
  const x = (i: number) => (i / (span - 1)) * width;
  const y = (value: number) => height - (value / max) * height;
  // Pace belongs to the calendar, not to the last charge: a rule whose last
  // spend was in May is not "on May's pace" once September is here.
  const elapsed = Math.min(Math.max(elapsedPeriods ?? last + 1, 1), span);
  const expected = budget * (elapsed / span);
  const aheadOfPace = showPace && budget > 0 && finalValue > expected;
  const stroke = colorFor(finalValue, budget);
  const points = totals
    .slice(0, last + 1)
    .map((value, i) => `${x(i)},${y(value)}`)
    .join(" ");
  const ceilingY = y(budget);

  // One entry per period plus the reference, so the mark is never the only
  // channel. This deliberately does NOT use the app's [data-tooltip] pattern:
  // that renders an absolutely-positioned, `white-space: nowrap` ::after, and
  // a summary this long inflates the document's scrollWidth — which is exactly
  // the horizontal-scroll-on-mobile regression budget.spec.ts guards against.
  // An in-SVG <title> has no layout box at all.
  const summary = [
    ...labels.map(
      (label, i) => `${label} ${formatCompactCurrency(totals[i] ?? 0)}`,
    ),
    `${t("budget.yearly.allocated")} ${formatCompactCurrency(budget)}`,
    ...(aheadOfPace ? [t("budget.trend.aheadOfPace")] : []),
  ].join(" · ");

  return (
    <span className="inline-block leading-none" data-testid="rule-sparkline">
      <svg width={width} height={height} role="img" aria-label={summary}>
        <title>{summary}</title>
        <polygon
          points={`0,${height} ${points} ${x(last)},${height}`}
          fill={stroke}
          opacity={0.16}
        />
        <line
          x1={0}
          y1={ceilingY}
          x2={width}
          y2={ceilingY}
          stroke={REFERENCE}
          strokeWidth={1}
          strokeDasharray="3 3"
          opacity={0.75}
        />
        {showPace && (
          <line
            x1={0}
            y1={height}
            x2={width}
            y2={ceilingY}
            stroke={aheadOfPace ? AMBER : REFERENCE}
            strokeWidth={1}
            strokeDasharray="2 3"
            opacity={aheadOfPace ? 0.9 : 0.45}
            data-testid="pace-line"
          />
        )}
        <polyline
          points={points}
          fill="none"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle
          cx={x(last)}
          cy={y(finalValue)}
          r={2.6}
          fill={stroke}
          stroke="var(--surface)"
          strokeWidth={1.5}
        />
      </svg>
    </span>
  );
};

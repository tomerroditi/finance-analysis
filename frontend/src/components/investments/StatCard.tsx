import type { ComponentType } from "react";
import { InfoTooltip } from "../common/InfoTooltip";

interface StatCardProps {
  title: string;
  value: string | number;
  icon: ComponentType<{ size: number }>;
  color: string;
  tooltip?: string;
  /**
   * For a row inside a dialog. The dialog's width is capped, so its four-up
   * tier gets ~196px per card however wide the screen is, and the amount steps
   * down a size there to stay on one line beside the icon.
   */
  compact?: boolean;
}

/** One headline figure of the portfolio or of a single investment. */
export function StatCard({
  title,
  value,
  icon: Icon,
  color,
  tooltip,
  compact = false,
}: StatCardProps) {
  return (
    <div
      data-testid="investment-kpi"
      className={`bg-[var(--surface)] rounded-xl p-4 border border-[var(--surface-light)] flex items-center justify-between gap-3 shadow-sm ${compact ? "lg:gap-2" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[var(--text-muted)] text-[10px] uppercase tracking-widest font-bold flex items-center gap-1.5">
          <span className="min-w-0">{title}</span>
          {tooltip && (
            <InfoTooltip text={tooltip} iconSize={12} width={220} className="shrink-0" />
          )}
        </p>
        {/* `break-words` over `truncate`: a card too narrow for the amount wraps
            it, never hides digits or spills it under the icon. */}
        <p
          data-testid="investment-kpi-value"
          className={`text-xl font-black mt-1 text-white break-words ${compact ? "lg:text-lg" : ""}`}
          dir="ltr"
        >
          {value}
        </p>
      </div>
      <div data-testid="investment-kpi-icon" className={`p-2.5 rounded-xl shrink-0 ${color}`}>
        <Icon size={20} />
      </div>
    </div>
  );
}

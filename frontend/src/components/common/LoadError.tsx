import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";

interface LoadErrorProps {
  /** Asks again; the query goes back to pending, so its spinner takes over. */
  onRetry: () => unknown;
  /** Inline variant for a row or a card section. Default fills a panel. */
  size?: "panel" | "inline";
  className?: string;
}

/**
 * Shown in place of a region whose data could not be read, with a way to ask
 * again. Without it a failed read is indistinguishable from "nothing here", a
 * zero, or a load that never ends.
 *
 * Gate it on the query's `isLoadingError`, not `isError`: a failed *refetch*
 * still has the last good data, which stays on screen.
 */
export function LoadError({ onRetry, size = "panel", className = "" }: LoadErrorProps) {
  const { t } = useTranslation();
  const sizing = size === "inline" ? "py-3 text-xs" : "py-8 md:py-12 text-sm";
  return (
    <div
      role="alert"
      data-testid="load-error"
      className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[var(--text-muted)] ${sizing} ${className}`}
    >
      <span className="flex items-center gap-2">
        <AlertTriangle size={16} className="shrink-0 text-amber-400" />
        {t("common.loadFailed")}
      </span>
      <button
        type="button"
        onClick={() => onRetry()}
        className="rounded-lg border border-[var(--surface-light)] px-3 py-2 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-light)]"
      >
        {t("errorBoundary.tryAgain")}
      </button>
    </div>
  );
}

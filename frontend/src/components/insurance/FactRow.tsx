import type { ReactNode } from "react";

/** One plain "what it is — how much" line, with room for a short explanation. */
export function FactRow({
  label,
  value,
  hint,
  testId,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex items-baseline justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-sm text-[var(--text-muted)]">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{hint}</p>}
      </div>
      <p className="shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums text-[var(--text)]">
        {value}
      </p>
    </div>
  );
}

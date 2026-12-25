/**
 * The hairline that sets a destructive action apart from the ones beside it,
 * so a slip of the finger off Edit does not land on Delete. Goes right before
 * Delete, which comes last in its row.
 */
export function ActionDivider() {
  return (
    <span
      aria-hidden="true"
      data-testid="action-divider"
      className="mx-1 h-4 w-px shrink-0 self-center bg-[var(--text-muted)]/30"
    />
  );
}

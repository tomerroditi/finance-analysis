import { AlertTriangle, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TaggingRule } from "../../services/api";

interface Props {
  /** Rules a future charge is likely to match together with the one being saved. */
  rules: TaggingRule[];
  /** The rules already match one of this rule's transactions: saving is refused. */
  conflict?: boolean;
  className?: string;
}

/**
 * The non-blocking half of conflict detection: nothing matches both rules
 * today, so the rule saves, but their filters are close enough that a future
 * charge may. With `conflict` it is the blocking half instead, said before the
 * save is refused. Renders nothing when there is no such rule.
 */
export function PossibleOverlapNote({ rules, conflict = false, className = "" }: Props) {
  const { t } = useTranslation();
  if (rules.length === 0) return null;
  return (
    <p
      data-testid={conflict ? "rule-current-conflict" : "rule-possible-overlap"}
      className={`flex items-start gap-1.5 text-xs ${conflict ? "text-amber-400" : "text-[var(--text-muted)]"} ${className}`}
    >
      {conflict ? (
        <AlertTriangle size={13} className="mt-px shrink-0" />
      ) : (
        <Info size={13} className="mt-px shrink-0" />
      )}
      <span>
        {t(conflict ? "transactions.review.currentConflict" : "transactions.review.possibleOverlap", { count: rules.length })}{" "}
        <span dir="auto">
          {rules
            .slice(0, 3)
            .map((rule) => `${rule.category} / ${rule.tag}`)
            .join(", ")}
          {rules.length > 3 ? "…" : ""}
        </span>
      </span>
    </p>
  );
}

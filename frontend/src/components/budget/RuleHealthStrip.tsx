import { useTranslation } from "react-i18next";

interface HealthRule {
  name: string;
  /** Signed net: a negative value is a net refund, i.e. nothing spent. */
  spent: number;
  total: number;
}

type Health = "over" | "near" | "ok";

const HEALTH_ORDER: Record<Health, number> = { over: 0, near: 1, ok: 2 };
const HEALTH_COLOR: Record<Health, string> = {
  over: "bg-rose-500",
  near: "bg-amber-500",
  ok: "bg-emerald-500",
};

function healthOf(rule: HealthRule): Health {
  const spent = Math.max(rule.spent, 0);
  if (spent > rule.total) return "over";
  if (spent > rule.total * 0.9) return "near";
  return "ok";
}

/**
 * One segment per budgeted rule, worst first, coloured like the rows below
 * (over / near the limit / fine) — "2 of 5" at a glance, and which kind of 5.
 * Each segment names its rule, so the colour is never the only signal.
 */
export function RuleHealthStrip({ rules }: { rules: HealthRule[] }) {
  const { t } = useTranslation();
  if (rules.length === 0) return null;
  const segments = rules
    .map((rule) => ({ rule, health: healthOf(rule) }))
    .sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health]);
  return (
    <span className="mt-1.5 flex gap-0.5 w-full max-w-xs" data-testid="rule-health-strip">
      {segments.map(({ rule, health }, index) => {
        const label = t(`budget.health.${health}`, { name: rule.name });
        return (
          <span
            key={`${rule.name}-${index}`}
            data-health={health}
            title={label}
            aria-label={label}
            role="img"
            className={`h-1.5 flex-1 rounded-full ${HEALTH_COLOR[health]}`}
          />
        );
      })}
    </span>
  );
}

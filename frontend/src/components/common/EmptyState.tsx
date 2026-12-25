import { Fragment, useState, type ComponentType, type ReactNode } from "react";
import { type LucideProps } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useIsDemoMode } from "../../context/DemoModeContext";
import { DemoModeConfirmPopover } from "./DemoModeConfirmPopover";
import { ForwardArrow } from "./ForwardArrow";

interface EmptyStateProps {
  /** Lucide icon component shown above the title. Omit for icon-less variant. */
  icon?: ComponentType<LucideProps>;
  /** Headline — short, sentence case. Already-translated string. */
  title: string;
  /** Optional supporting copy. Already-translated string. */
  description?: string;
  /**
   * Optional 2–4 step cards rendered between the description and the CTA
   * buttons. Use for onboarding flows where the user needs a sequence of
   * actions to get data flowing (connect → scrape → analyse).
   */
  steps?: Array<{ title: string; description: string }>;
  /**
   * Primary call-to-action. Use a single CTA per empty state — the goal
   * is to give the user one obvious next step.
   */
  cta?: {
    label: string;
    onClick: () => void;
  };
  /**
   * Secondary supporting action (e.g. "Try demo mode"). Render only when
   * the primary CTA is present and a true alternative exists.
   */
  secondary?: {
    label: string;
    onClick: () => void;
  };
  /**
   * Offer "Try demo mode" as the secondary action, confirmed under the
   * buttons. Hidden while this browser is already in Demo Mode — an empty demo
   * page offering demo mode is a dead end. Ignored when `secondary` is given.
   */
  demoOffer?: boolean;
  /**
   * Optional fully-rendered footer slot for cases where the action isn't
   * a single button (e.g. inline confirmation dialogs).
   */
  footer?: ReactNode;
  /** Compact variant for inline / in-card usage. Default is page-level. */
  size?: "page" | "inline";
  className?: string;
}

/**
 * Per-page empty-state placeholder with an optional 3-step onboarding flow
 * and a single primary CTA.
 *
 * Callers translate every string prop before passing it in; the one label
 * the component supplies itself is the demo offer's.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  steps,
  cta,
  secondary: secondaryProp,
  demoOffer,
  footer,
  size = "page",
  className = "",
}: EmptyStateProps) {
  const { t } = useTranslation();
  const isDemoMode = useIsDemoMode();
  const [confirmingDemo, setConfirmingDemo] = useState(false);
  const secondary =
    secondaryProp ??
    (demoOffer && !isDemoMode
      ? { label: t("emptyStates.tryDemoMode"), onClick: () => setConfirmingDemo(true) }
      : undefined);
  const isPage = size === "page";

  const containerClasses = isPage
    ? "bg-[var(--surface)] border border-dashed border-[var(--surface-light)] rounded-3xl p-8 md:p-16 text-center"
    : "bg-[var(--surface-light)]/40 border border-dashed border-[var(--surface-light)] rounded-2xl p-6 md:p-8 text-center";

  const iconClasses = isPage
    ? "p-4 bg-[var(--surface-light)] rounded-2xl w-fit mx-auto mb-6 text-[var(--text-muted)]"
    : "p-3 bg-[var(--surface-light)] rounded-xl w-fit mx-auto mb-4 text-[var(--text-muted)]";

  const titleClasses = isPage
    ? "type-section-title mb-2"
    : "type-card-title mb-2";

  return (
    <div role="status" className={`${containerClasses} ${className}`}>
      {Icon && (
        <div className={iconClasses}>
          <Icon size={isPage ? 32 : 24} />
        </div>
      )}
      <h2 className={titleClasses}>{title}</h2>
      {description && (
        <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
          {description}
        </p>
      )}
      {steps && steps.length > 0 && (
        <div className="flex items-start gap-2 justify-center mt-6 max-w-sm mx-auto">
          {steps.map((step, i) => (
            <Fragment key={i}>
              <div className="flex-1 min-w-0 bg-[var(--surface-light)] rounded-xl p-3 text-center">
                <p className="text-sm font-semibold text-[var(--text)]">
                  {step.title}
                </p>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  {step.description}
                </p>
              </div>
              {i < steps.length - 1 && (
                <ForwardArrow className="text-[var(--primary-text)] text-base shrink-0 mt-3" />
              )}
            </Fragment>
          ))}
        </div>
      )}
      {(cta || secondary) && (
        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
          {cta && (
            <button
              type="button"
              onClick={cta.onClick}
              className="px-4 py-2 rounded-lg bg-[var(--primary-solid)] text-white font-medium hover:bg-[var(--primary-solid-hover)] transition-colors w-full sm:w-auto"
            >
              {cta.label}
            </button>
          )}
          {secondary && (
            <button
              type="button"
              onClick={secondary.onClick}
              className="px-4 py-2 rounded-lg bg-transparent text-[var(--text)] font-medium border border-[var(--surface-light)] hover:bg-[var(--surface-light)]/40 transition-colors w-full sm:w-auto"
            >
              {secondary.label}
            </button>
          )}
        </div>
      )}
      {footer && <div className="mt-4">{footer}</div>}
      {confirmingDemo && (
        <div className="mt-4">
          <DemoModeConfirmPopover onClose={() => setConfirmingDemo(false)} />
        </div>
      )}
    </div>
  );
}

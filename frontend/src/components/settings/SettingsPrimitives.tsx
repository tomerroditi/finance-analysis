import { useId, type ReactNode } from "react";

const BUTTON =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50";

/** The action a settings row is there for ("Create backup"). */
export const SETTINGS_BUTTON_PRIMARY = `${BUTTON} bg-[var(--primary-solid)] text-white hover:bg-[var(--primary-solid-hover)]`;

/** Any other action in a settings row. */
export const SETTINGS_BUTTON = `${BUTTON} bg-[var(--surface-light)] text-[var(--text)] hover:bg-[var(--surface-light)]/70`;

interface SettingsGroupProps {
  title: string;
  description: string;
  children: ReactNode;
  "data-testid"?: string;
}

/**
 * Settings that belong together: the group's name and what it covers, beside
 * one card holding its rows on a wide screen and above it on a narrow one.
 */
export function SettingsGroup({ title, description, children, ...rest }: SettingsGroupProps) {
  const titleId = useId();
  return (
    <section
      {...rest}
      aria-labelledby={titleId}
      className="grid grid-cols-1 gap-3 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8"
    >
      <div className="self-start px-2 lg:sticky lg:top-4 lg:pt-4">
        <h2 id={titleId} className="type-section-title">
          {title}
        </h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{description}</p>
      </div>
      <div className="min-w-0 divide-y divide-[var(--surface-light)] rounded-xl border border-[var(--surface-light)] bg-[var(--surface)]">
        {children}
      </div>
    </section>
  );
}

interface SettingRowProps {
  label: string;
  description?: ReactNode;
  /** What changes the setting: beside its name, or under it on a phone. */
  control?: ReactNode;
  /** Anything that needs the row's full width, under both. */
  children?: ReactNode;
  "data-testid"?: string;
}

/** One setting: its name, what it does, and the control that changes it. */
export function SettingRow({ label, description, control, children, ...rest }: SettingRowProps) {
  return (
    <div {...rest} className="p-4 md:px-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <h3 className="type-item-title">{label}</h3>
          {description && (
            <div className="mt-1 max-w-prose text-xs leading-relaxed text-[var(--text-muted)]">
              {description}
            </div>
          )}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

interface SettingSwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  onColor?: string;
  children?: ReactNode;
  "data-testid"?: string;
}

/** A setting that is on or off: its whole first line is the switch. */
export function SettingSwitchRow({
  label,
  description,
  checked,
  onToggle,
  onColor = "bg-[var(--primary)]",
  children,
  ...rest
}: SettingSwitchRowProps) {
  const descriptionId = useId();
  return (
    <div {...rest} className="p-4 md:px-5">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={descriptionId}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 text-start"
      >
        <span className="type-item-title">{label}</span>
        <span
          className={`relative block h-5 w-9 shrink-0 rounded-full transition-colors ${
            checked ? onColor : "bg-[var(--surface-light)]"
          }`}
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all ${
              checked ? "start-[calc(100%-18px)]" : "start-0.5"
            }`}
          />
        </span>
      </button>
      <p
        id={descriptionId}
        className="mt-1 max-w-prose pe-12 text-xs leading-relaxed text-[var(--text-muted)]"
      >
        {description}
      </p>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

interface SegmentedChoiceProps<T extends string> {
  /** Names the group for assistive tech; the row shows the visible name. */
  label: string;
  options: { value: T; label: string; icon?: ReactNode; lang?: string }[];
  value: string;
  onChange: (value: T) => void;
  "data-testid"?: string;
}

/** Pick one of a few options, all of them in view. */
export function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  ...rest
}: SegmentedChoiceProps<T>) {
  return (
    <div
      {...rest}
      role="group"
      aria-label={label}
      className="flex rounded-lg bg-[var(--surface-light)] p-1 sm:w-64"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          lang={option.lang}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md py-1.5 text-sm font-medium transition-colors ${
            value === option.value
              ? "bg-[var(--primary-solid)] text-white shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text)]"
          }`}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

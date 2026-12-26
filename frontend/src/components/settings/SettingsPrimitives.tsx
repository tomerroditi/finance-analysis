import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

const BUTTON =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50";

/** The action a settings row is there for ("Create backup"). */
export const SETTINGS_BUTTON_PRIMARY = `${BUTTON} bg-[var(--primary-solid)] text-white hover:bg-[var(--primary-solid-hover)]`;

/** Any other action in a settings row. */
export const SETTINGS_BUTTON = `${BUTTON} bg-[var(--surface-light)] text-[var(--text)] hover:bg-[var(--surface-light)]/70`;

interface SettingsTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

interface SettingsTabsProps<T extends string> {
  /** Names the strip for assistive tech. */
  label: string;
  tabs: SettingsTab<T>[];
  active: T;
  onSelect: (tab: T) => void;
  /** Shared with {@link SettingsPanel}, which the open tab names. */
  baseId: string;
}

/**
 * The strip that switches between groups of settings. Only the open tab is in
 * the Tab order; the arrow keys, Home and End move between them.
 */
export function SettingsTabs<T extends string>({
  label,
  tabs,
  active,
  onSelect,
  baseId,
}: SettingsTabsProps<T>) {
  const stripRef = useRef<HTMLDivElement>(null);

  // On a narrow phone the strip scrolls, and the open tab may be past its end.
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !tab) return;
    const outer = strip.getBoundingClientRect();
    const inner = tab.getBoundingClientRect();
    if (inner.left < outer.left) strip.scrollLeft += inner.left - outer.left;
    else if (inner.right > outer.right) strip.scrollLeft += inner.right - outer.right;
  }, [active]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = document.documentElement.dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const current = tabs.findIndex((tab) => tab.id === active);
    let next: number;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
      next = (current + (event.key === forward ? 1 : -1) + tabs.length) % tabs.length;
    else return;
    event.preventDefault();
    onSelect(tabs[next].id);
    stripRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className="scrollbar-auto-hide flex w-full gap-1 overflow-x-auto bg-[var(--surface)] p-1"
    >
      {tabs.map(({ id, label: name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${baseId}-tab-${id}`}
          aria-selected={active === id}
          aria-controls={active === id ? `${baseId}-panel` : undefined}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onSelect(id)}
          className={`flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-bold transition-colors md:px-3.5 md:text-sm ${
            active === id
              ? "bg-[var(--primary-solid)] text-white shadow-sm"
              : "text-[var(--text-muted)] hover:text-[var(--text)]"
          }`}
        >
          <Icon size={16} className="max-sm:hidden" />
          {name}
        </button>
      ))}
    </div>
  );
}

interface SettingsPanelProps {
  /** The open tab's id, and the id its strip was given. */
  tab: string;
  baseId: string;
  description: string;
  children: ReactNode;
}

/** The open tab's settings: a line on what they cover, over one card of rows. */
export function SettingsPanel({ tab, baseId, description, children }: SettingsPanelProps) {
  return (
    <div
      role="tabpanel"
      id={`${baseId}-panel`}
      aria-labelledby={`${baseId}-tab-${tab}`}
      data-testid={`settings-${tab}`}
      className="space-y-3"
    >
      <p className="px-2 text-sm text-[var(--text-muted)]">{description}</p>
      <div className="divide-y divide-[var(--surface-light)] rounded-xl border border-[var(--surface-light)] bg-[var(--surface)]">
        {children}
      </div>
    </div>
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
          <h2 className="type-item-title">{label}</h2>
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

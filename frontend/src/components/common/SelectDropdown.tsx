import React, { useState, useRef, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { ChevronDown, Check, Search, Plus, X } from "lucide-react";
import { isTouchDevice } from "../../utils/chartStyle";
import { useAnchoredPanel } from "../../hooks/useAnchoredPanel";
import { useBackToClose } from "../../hooks/useBackToClose";
import { PendingButton } from "./PendingButton";

interface SelectDropdownOption {
  label: string;
  value: string;
  /** Shown before the label, in the list and on the trigger. */
  icon?: React.ReactNode;
}

interface SelectDropdownProps {
  options: SelectDropdownOption[];
  /** Ties the trigger to its `<label id={`${id}-label`} htmlFor={id}>`. */
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  size?: "default" | "sm";
  /** Extra classes for the trigger button — e.g. to match a control row's height. */
  triggerClassName?: string;
  onCreateNew?: (value: string) => Promise<void> | void;
  /**
   * Open the panel across this element (e.g. the card the trigger sits in),
   * capped at `panelMaxWidth`, with labels shown whole and the list scrolling
   * sideways when one is still longer — instead of a trigger-wide panel that
   * truncates them.
   */
  panelAlignTo?: React.RefObject<HTMLElement | null>;
  panelMaxWidth?: number;
}

export const SelectDropdown: React.FC<SelectDropdownProps> = ({
  options,
  id,
  value,
  onChange,
  placeholder = "Select...",
  required,
  disabled,
  size = "default",
  triggerClassName = "",
  onCreateNew,
  panelAlignTo,
  panelMaxWidth,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Only scroll the highlighted item into view when keyboard nav moved it —
  // mouse hover already implies the item is visible, and scrolling on hover
  // creates a feedback loop (items shift under the cursor → new mouseenter).
  const scrollOnNextHighlight = useRef(false);
  const [isCreating, setIsCreating] = useState(false);
  const [createValue, setCreateValue] = useState("");
  const [isSavingNew, setIsSavingNew] = useState(false);
  const createInputRef = useRef<HTMLInputElement>(null);

  const showSearch = options.length > 5;

  const filteredOptions = search
    ? options.filter((o) =>
        o.label.toLowerCase().includes(search.toLowerCase()),
      )
    : options;

  const panelStyle = useAnchoredPanel(buttonRef, isOpen && !disabled, {
    maxHeight: 256,
    // On mobile, ensure a usable width; the hook clamps it to the screen.
    minWidth: onCreateNew ? 260 : 180,
    maxWidth: panelMaxWidth,
    alignTo: panelAlignTo,
  });
  // On a phone the panel is most of the screen: Back closes it, not the page.
  useBackToClose(isOpen && !disabled, () => setIsOpen(false));
  const fullLabels = !!panelAlignTo;

   
  useEffect(() => {
    if (!isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearch("");
      setHighlightIndex(-1);
      setIsCreating(false);
      setCreateValue("");
      return;
    }
    // No keyboard on a phone until the user taps the search box: popping it
    // on every open shoved the screen around before anything was chosen.
    const frame = requestAnimationFrame(() => {
      if (showSearch && !isTouchDevice) {
        searchRef.current?.focus({ preventScroll: true });
      } else {
        dropdownRef.current?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, showSearch]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        buttonRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      )
        return;
      setIsOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [isOpen]);

  // Reset highlight when filtered options change
   
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHighlightIndex(-1);
  }, [search]);

  // Scroll highlighted item into view — only for keyboard nav (Arrow keys).
  // Mouse hover sets highlightIndex too, but scrolling then creates a feedback
  // loop: the listbox scrolls, items shift under the cursor, a new mouseenter
  // fires on the now-hovered item, and the list keeps walking to the bottom.
  useEffect(() => {
    if (!scrollOnNextHighlight.current) return;
    scrollOnNextHighlight.current = false;
    if (highlightIndex < 0 || !listRef.current) return;
    const items = listRef.current.children;
    if (items[highlightIndex]) {
      (items[highlightIndex] as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, [highlightIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!isOpen) return;

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          scrollOnNextHighlight.current = true;
          setHighlightIndex((prev) =>
            prev < filteredOptions.length - 1 ? prev + 1 : 0,
          );
          break;
        case "ArrowUp":
          e.preventDefault();
          scrollOnNextHighlight.current = true;
          setHighlightIndex((prev) =>
            prev > 0 ? prev - 1 : filteredOptions.length - 1,
          );
          break;
        case "Enter": {
          // A focused button ("Create new", or an option reached with Tab) is
          // pressed by Enter itself; the highlight is for the arrow keys.
          const button = (e.target as HTMLElement).closest("button");
          if (button && (highlightIndex < 0 || button.getAttribute("role") !== "option")) return;
          e.preventDefault();
          if (highlightIndex >= 0 && filteredOptions[highlightIndex]) {
            onChange(filteredOptions[highlightIndex].value);
            setIsOpen(false);
          }
          break;
        }
        case "Escape":
          e.preventDefault();
          setIsOpen(false);
          buttonRef.current?.focus();
          break;
      }
    },
    [isOpen, highlightIndex, filteredOptions, onChange],
  );

  const handleStartCreate = () => {
    setCreateValue(search);
    setIsCreating(true);
    requestAnimationFrame(() => createInputRef.current?.focus());
  };

  const handleConfirmCreate = async () => {
    const trimmed = createValue.trim();
    if (!trimmed || isSavingNew) return;
    setIsSavingNew(true);
    try {
      await onCreateNew?.(trimmed);
      setIsCreating(false);
      setCreateValue("");
      setIsOpen(false);
    } catch {
      // Stay in creation mode so user can retry
    } finally {
      setIsSavingNew(false);
    }
  };

  const handleCancelCreate = () => {
    setIsCreating(false);
    setCreateValue("");
    // The box that had the focus is going; the panel keeps the keyboard.
    dropdownRef.current?.focus({ preventScroll: true });
  };

  const selectedOption = options.find((o) => o.value === value);
  const selectedLabel = selectedOption?.label;

  const sizeClasses =
    size === "sm"
      ? "px-3 py-1.5 text-sm rounded-lg"
      : "px-4 py-2.5 text-sm rounded-xl";

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        id={id}
        aria-labelledby={id && `${id}-label ${id}-value`}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        onKeyDown={(e) => {
          // Focus moves into the panel a frame after it opens, so an Escape
          // pressed in between lands here and must still close it.
          if (isOpen && e.key === "Escape") {
            handleKeyDown(e);
            return;
          }
          if (!isOpen && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setIsOpen(true);
          }
        }}
        type="button"
        className={`w-full flex items-center justify-between bg-[var(--surface-base)] border border-[var(--surface-light)] outline-none transition-all text-start ${sizeClasses} ${triggerClassName} ${
          disabled
            ? "opacity-50 cursor-not-allowed"
            : "hover:border-[var(--primary)] focus:border-[var(--primary)] cursor-pointer"
        }`}
      >
        <span
          id={id && `${id}-value`}
          className={`truncate ${
            selectedLabel
              ? "text-[var(--text-default)]"
              : "text-[var(--text-muted)]"
          }`}
          title={selectedLabel || placeholder}
        >
          {selectedOption?.icon && (
            <span className="inline-flex align-[-2px] me-1.5">{selectedOption.icon}</span>
          )}
          {selectedLabel || placeholder}
        </span>
        <ChevronDown
          size={size === "sm" ? 14 : 16}
          className={`text-[var(--text-muted)] transition-transform shrink-0 ms-2 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {required && (
        <input
          type="text"
          value={value}
          required
          onChange={() => {}}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />
      )}

      {isOpen &&
        !disabled &&
        createPortal(
          <div
            ref={dropdownRef}
            tabIndex={-1}
            onKeyDown={handleKeyDown}
            className="fixed bg-[var(--surface)] border border-[var(--surface-light)] rounded-xl shadow-xl flex flex-col outline-none overflow-hidden"
            style={{ ...panelStyle, zIndex: 9999 }}
          >
            {showSearch && (
              <div className="p-1.5 border-b border-[var(--surface-light)]">
                <div className="relative">
                  <Search
                    size={12}
                    className="absolute start-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    ref={searchRef}
                    type="text"
                    inputMode="search"
                    enterKeyHint="search"
                    autoComplete="off"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("common.search") + "..."}
                    className="w-full ps-7 pe-2 py-1.5 text-sm bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-lg outline-none focus:border-[var(--primary)] text-[var(--text-default)] placeholder:text-[var(--text-muted)]"
                  />
                </div>
              </div>
            )}
            <div
              ref={listRef}
              role="listbox"
              className={`overscroll-contain flex-1 min-h-0 ${
                fullLabels
                  ? "overflow-auto grid content-start grid-cols-[minmax(100%,max-content)]"
                  : "overflow-y-auto"
              }`}
            >
              {filteredOptions.map((opt, idx) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={value === opt.value}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-4 py-2.5 text-sm transition-colors text-start ${
                    idx === highlightIndex
                      ? "bg-[var(--surface-light)]"
                      : "hover:bg-[var(--surface-light)]"
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {opt.icon && (
                      <span className="shrink-0 text-[var(--text-muted)]">{opt.icon}</span>
                    )}
                    <span
                      className={`text-[var(--text-default)] ${fullLabels ? "whitespace-nowrap" : "truncate"}`}
                      title={opt.label}
                    >
                      {opt.label}
                    </span>
                  </span>
                  {value === opt.value && (
                    <Check
                      size={14}
                      className="text-[var(--primary-text)] shrink-0"
                    />
                  )}
                </button>
              ))}
              {filteredOptions.length === 0 && (
                <div className="px-4 py-3 text-sm text-[var(--text-muted)] text-center">
                  {search ? t("common.noMatchesFound") : t("common.noOptionsAvailable")}
                </div>
              )}
              {onCreateNew && (
                <>
                  {(filteredOptions.length > 0 || isCreating) && (
                    <div className="border-t border-[var(--surface-light)]" />
                  )}
                  {isCreating ? (
                    <div className="p-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={createInputRef}
                          type="text"
                          value={createValue}
                          readOnly={isSavingNew}
                          onChange={(e) => setCreateValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleConfirmCreate();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              handleCancelCreate();
                            }
                            e.stopPropagation();
                          }}
                          placeholder={t("common.enterName")}
                          className="flex-1 min-w-0 px-3 py-2 text-sm bg-[var(--surface-base)] border border-[var(--surface-light)] rounded-lg outline-none focus:border-[var(--primary)] text-[var(--text-default)] placeholder:text-[var(--text-muted)]"
                        />
                        <PendingButton
                          pending={isSavingNew}
                          onClick={handleConfirmCreate}
                          aria-label={t("common.save")}
                          className="p-2 text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition-colors shrink-0"
                          icon={<Check size={16} />}
                          spinnerSize={16}
                        />
                        <button
                          type="button"
                          onClick={handleCancelCreate}
                          aria-label={t("common.cancel")}
                          className="p-2 text-[var(--text-muted)] hover:bg-[var(--surface-light)] rounded-lg transition-colors shrink-0"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartCreate}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-[var(--primary-text)] hover:bg-[var(--surface-light)] transition-colors"
                    >
                      <Plus size={14} />
                      {t("common.createNew")}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAnchoredPanel } from "../../hooks/useAnchoredPanel";
import { SavingSpinner } from "../common/PendingButton";

/** Class list for a labelled entry of a {@link RowActionsMenu}. */
export const ROW_MENU_ITEM =
  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm text-[var(--text-default)] transition-colors hover:bg-[var(--surface-light)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Added to a menu's Delete: a line above it, clear of the entry before. */
export const ROW_MENU_ITEM_DELETE =
  "relative mt-2 text-red-400 before:absolute before:inset-x-0 before:-top-1 before:h-px before:bg-[var(--surface-light)]";

/** A labelled button in a card's action row, beside its {@link RowActionsMenu}. */
export const CARD_ACTION =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--surface-light)] px-2.5 py-2 text-xs font-bold text-[var(--text)] transition-colors hover:bg-[var(--surface-light)]/70 disabled:cursor-not-allowed disabled:opacity-50";

interface RowMenuItemProps {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  /** Red, with a line above it: the menu's Delete, which comes last. */
  destructive?: boolean;
  disabled?: boolean;
}

/** One labelled entry of a {@link RowActionsMenu}. */
export function RowMenuItem({ icon, label, onClick, destructive, disabled }: RowMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`${ROW_MENU_ITEM} ${destructive ? ROW_MENU_ITEM_DELETE : ""}`}
    >
      <span className={`shrink-0 ${destructive ? "" : "text-[var(--text-muted)]"}`}>{icon}</span>
      <span>{label}</span>
    </button>
  );
}

interface RowActionsMenuProps {
  /**
   * The menu's entries, given a `close` to call once one has been chosen.
   * An entry that opens its own dialog inside the menu (the goal link) simply
   * does not call it — the dialog lives as long as the menu does.
   */
  children: (close: () => void) => ReactNode;
  /** A roomier trigger, for a card that is tapped rather than a dense table row. */
  size?: "row" | "card";
  /** An action chosen here is waiting for the server: the trigger spins. */
  busy?: boolean;
}

/**
 * The "More actions" menu at the end of a transactions-table row: the
 * occasional actions, each with its name beside its icon, behind one button —
 * so the row shows two or three icons instead of six look-alikes.
 *
 * The panel is portaled and positioned against the button, because the table
 * scrolls sideways inside a clipping card and would cut an absolutely
 * positioned panel off at its edge. It carries no enter animation: a
 * transform on it would become the containing block of a dialog an entry
 * opens inside it, shrinking that dialog to the menu's footprint. It sits above
 * the dialogs' layer, since the Refunds view's cards also open in one.
 */
export function RowActionsMenu({ children, size = "row", busy = false }: RowActionsMenuProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const style = useAnchoredPanel(buttonRef, open, {
    maxHeight: 280,
    minHeight: 80,
    minWidth: 230,
    maxWidth: 260,
  });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // The first Escape is the menu's; the dialog it may sit in stays open.
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={busy}
        aria-label={t("tooltips.moreActions")}
        title={t("tooltips.moreActions")}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`${size === "card" ? "p-2.5 rounded-lg" : "p-1.5 rounded-md"} transition-colors ${
          open
            ? "bg-[var(--surface-light)] text-[var(--text-default)]"
            : "text-[var(--text-muted)] hover:bg-[var(--surface-light)] hover:text-[var(--text-default)]"
        }`}
      >
        {busy ? (
          <SavingSpinner size={size === "card" ? 18 : 14} />
        ) : (
          <MoreHorizontal size={size === "card" ? 18 : 14} />
        )}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            data-testid="row-actions-menu"
            style={style}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-[var(--surface-light)] bg-[var(--surface)] shadow-2xl"
          >
            <div className="min-h-0 overflow-y-auto overscroll-contain p-1">
              {children(() => setOpen(false))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

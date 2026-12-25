import { useEffect, useRef, type RefObject } from "react";

const MODAL_DIALOG = '[aria-modal="true"]';

/** The layer a dialog is painted on: its overlay's, but never below the dialog holding it. */
function layerOf(dialog: Element): number {
  const own =
    Number(getComputedStyle(dialog.closest(".modal-overlay") ?? dialog).zIndex) || 0;
  const holder = dialog.parentElement?.closest(MODAL_DIALOG);
  return holder ? Math.max(own, layerOf(holder)) : own;
}

/**
 * True when no other modal dialog is painted over this one. The layout's own
 * dialogs (the command palette, the sync's code prompt) come before the page
 * in the document, so only their layer says they are on top; on one layer the
 * later dialog is.
 */
function isTopmostDialog(dialog: HTMLElement | null): boolean {
  if (!dialog) return false;
  let topmost: Element | null = null;
  for (const candidate of document.querySelectorAll(MODAL_DIALOG)) {
    if (!topmost || layerOf(candidate) >= layerOf(topmost)) topmost = candidate;
  }
  return topmost === dialog;
}

/**
 * Escape closes a hand-rolled dialog, unless another one is open over it.
 *
 * Whether it is on top is read as the key goes down (the capture phase): a
 * confirm or a nested dialog closes itself on the same press and is gone from
 * the document by the time the event reaches the window, and one Escape would
 * then close both. A control inside the dialog that uses Escape itself (an
 * inline rename, an open dropdown) stops the event or prevents its default.
 *
 * `dialogRef` is the element carrying `role="dialog"` and `aria-modal`.
 */
export function useEscapeToClose(
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    let wasTopmost = false;
    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === "Escape") wasTopmost = isTopmostDialog(dialogRef.current);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && wasTopmost && !e.defaultPrevented) onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dialogRef]);
}

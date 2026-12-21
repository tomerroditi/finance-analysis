import { useEffect, useState, type RefObject } from "react";
import { isTouchDevice } from "../utils/chartStyle";

/**
 * Focus follows a dialog: into it as it opens, back to what opened it as it closes.
 *
 * Without the first half the keyboard stays on the page behind, so Tab walks
 * controls the dialog covers; without the second it falls to the top of the
 * document, and the next Tab starts the page over. A dialog that focuses a
 * field of its own keeps that focus, and nothing is handed back when the user
 * (or the next dialog) has already moved on. On a phone a text box is not
 * focused again, because that would bring the keyboard up.
 *
 * `dialogRef` is the element carrying `role="dialog"`; it needs `tabIndex={-1}`.
 */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>, isOpen: boolean) {
  const [wasOpen, setWasOpen] = useState(false);
  const [opener, setOpener] = useState<Element | null>(null);
  // Read while rendering: by the time an effect runs, a field inside the
  // dialog may have focused itself.
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setOpener(document.activeElement);
  }

  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true });
    }
    return () => {
      // Still up: React re-ran the effect, the dialog did not close.
      if (dialog?.isConnected) return;
      const focused = document.activeElement;
      if (focused && focused !== document.body) return;
      if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
      if (isTouchDevice && opener.matches("input, textarea")) return;
      opener.focus({ preventScroll: true });
    };
  }, [isOpen, opener, dialogRef]);
}

import { useEffect, useRef, type RefObject } from "react";

/** True when no other modal dialog comes after this one in the document. */
function isTopmostDialog(dialog: HTMLElement | null): boolean {
  if (!dialog) return false;
  const dialogs = document.querySelectorAll('[aria-modal="true"]');
  return dialogs[dialogs.length - 1] === dialog;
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

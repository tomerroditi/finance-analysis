import { useEffect } from "react";

/** How many open overlays hold the page still, and where it was when the first one opened. */
let holders = 0;
let heldAt = 0;

/**
 * Locks body scroll when a modal/overlay is open.
 * Preserves scroll position and restores it on close.
 *
 * One lock is shared by every overlay that is open: a dialog over a dialog
 * must not let the page go, or lose its place, when only the inner one closes.
 */
export function useScrollLock(isOpen: boolean) {
  useEffect(() => {
    if (!isOpen) return;

    if (holders === 0) {
      heldAt = window.scrollY;
      document.body.style.setProperty("--scroll-y", `-${heldAt}px`);
      document.body.classList.add("modal-open");
    }
    holders += 1;

    return () => {
      holders -= 1;
      if (holders > 0) return;
      document.body.classList.remove("modal-open");
      document.body.style.removeProperty("--scroll-y");
      window.scrollTo(0, heldAt);
    };
  }, [isOpen]);
}

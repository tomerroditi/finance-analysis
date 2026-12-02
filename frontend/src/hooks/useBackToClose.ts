import { useEffect, useRef } from "react";

/**
 * The phone's back gesture (and the browser's Back button) closes the
 * topmost open overlay instead of leaving the page under it.
 *
 * An overlay — a dialog, a full-screen sheet, the command palette — is not a
 * route, so without help Back skipped straight past it: the page behind
 * navigated away and a half-filled form was lost with it. Every open overlay
 * therefore pushes one history entry of its own, with the URL unchanged and
 * the router's state copied (so React Router sees the same location, key and
 * index). Back pops that entry, and the overlay closes.
 *
 * The model is positional: the n-th open overlay owns the entry at overlay
 * depth n (`history.state[DEPTH_KEY]`). That keeps three paths consistent:
 *
 * - **Back / swipe:** a `popstate` landing on depth d closes every overlay
 *   above d, topmost first.
 * - **Closed in the app** (✕, Escape, Save): the overlay rewinds history to
 *   the depth of what is still open, so Back afterwards is not a dead press.
 * - **Navigated away from inside an overlay** (a link in the command
 *   palette): the router has already pushed the next page on top, so there is
 *   nothing to rewind. The overlay's entry stays behind it, and a later
 *   `popstate` that lands on such an orphan skips over it in the direction
 *   the user was travelling.
 */

const DEPTH_KEY = "fadOverlay";

interface OverlayEntry {
  close: () => void;
}

const stack: OverlayEntry[] = [];
/** Where history will stand once the traversal we started lands. */
let pendingDepth: number | null = null;
let last = { idx: null as number | null, depth: 0 };
let listening = false;

function stateDepth(state: unknown): number {
  const value = (state as Record<string, unknown> | null)?.[DEPTH_KEY];
  return typeof value === "number" ? value : 0;
}

function stateIdx(state: unknown): number | null {
  const value = (state as Record<string, unknown> | null)?.idx;
  return typeof value === "number" ? value : null;
}

function remember(state: unknown) {
  last = { idx: stateIdx(state), depth: stateDepth(state) };
}

function onPopState(event: PopStateEvent) {
  pendingDepth = null;
  const depth = stateDepth(event.state);
  const idx = stateIdx(event.state);

  if (depth > stack.length) {
    // An orphan: an overlay's entry whose overlay is gone. Keep travelling
    // the way the user was going, or Back would seem to do nothing. An
    // orphan shares its page's index, so the only way to arrive going
    // forward is from that page itself; anything else was a Back.
    const wentForward = idx !== null && idx === last.idx && depth > last.depth;
    remember(event.state);
    if (wentForward) window.history.forward();
    else window.history.back();
    return;
  }

  remember(event.state);
  if (depth < stack.length) {
    const closing = stack.splice(depth);
    for (const entry of closing.reverse()) entry.close();
  }
}

function ensureListening() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  remember(window.history.state);
  window.addEventListener("popstate", onPopState);
}

function open(entry: OverlayEntry) {
  ensureListening();
  stack.push(entry);
  const state = { ...(window.history.state ?? {}), [DEPTH_KEY]: stack.length };
  window.history.pushState(state, "");
  pendingDepth = null;
  remember(state);
}

function release(entry: OverlayEntry) {
  const index = stack.indexOf(entry);
  // Already gone: Back closed it, so its entry is popped already.
  if (index === -1) return;
  stack.splice(index, 1);

  const current = pendingDepth ?? stateDepth(window.history.state);
  // Only rewind our own entries. A depth of 0 here means the router pushed a
  // page on top (the overlay navigated), and going back would undo that.
  if (current > stack.length && stateDepth(window.history.state) > 0) {
    pendingDepth = stack.length;
    window.history.go(stack.length - current);
  } else {
    remember(window.history.state);
  }
}

/**
 * Close this overlay on Back while it is open.
 *
 * Call it unconditionally (before any early return) with the same open flag
 * the overlay renders from. `onClose` may change identity every render; the
 * latest one is used.
 */
export function useBackToClose(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!isOpen) return;
    const entry: OverlayEntry = { close: () => onCloseRef.current() };
    open(entry);
    return () => release(entry);
  }, [isOpen]);
}

/** Test-only: forget every open overlay and stop listening. */
export function resetBackToCloseForTests() {
  stack.length = 0;
  pendingDepth = null;
  last = { idx: null, depth: 0 };
  if (listening) window.removeEventListener("popstate", onPopState);
  listening = false;
}

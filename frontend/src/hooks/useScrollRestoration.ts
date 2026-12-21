import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";
import { entryIdOf, readEntry, writeEntry } from "../utils/entryState";

/** Give up waiting for the page to grow back to the saved position. */
const GIVE_UP_MS = 15_000;
/** Once there, keep the position through this long without a layout change. */
const SETTLE_MS = 3_000;
const SCROLL_NAME = "scroll";
/** Anything the user does to the page ends the restore: it is theirs now. */
const USER_EVENTS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

interface SavedScroll {
  y: number;
  /** The dashboard card at the top of the screen, and where its top was. */
  card?: { id: string; top: number };
}

/** The page is fixed in place behind a dialog; `scrollY` reads 0 meanwhile. */
const isScrollLocked = () => document.body.classList.contains("modal-open");

/** Whether this history entry has a position to go back to. */
export function hasSavedScroll(entryId: string): boolean {
  return readEntry(entryId, SCROLL_NAME) !== undefined;
}

function measure(): SavedScroll {
  const saved: SavedScroll = { y: window.scrollY };
  if (saved.y <= 0) return saved;
  // Cards above the screen load lazily and change height, so a pixel offset
  // alone would land on a different card.
  for (const element of document.querySelectorAll<HTMLElement>("[data-card-id]")) {
    const { top, bottom } = element.getBoundingClientRect();
    if (top <= 0 && bottom > 0) {
      saved.card = { id: element.dataset.cardId!, top };
      break;
    }
  }
  return saved;
}

/**
 * Hold the page at `saved` while its data arrives. Returns the stop function;
 * `onStop` runs once, however it ends.
 */
function restoreScroll(saved: SavedScroll, onStop: () => void): () => void {
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    clearTimeout(settleTimer);
    clearTimeout(giveUpTimer);
    for (const type of USER_EVENTS) window.removeEventListener(type, stop);
    onStop();
  };

  const apply = () => {
    if (stopped || isScrollLocked()) return;
    clearTimeout(settleTimer);
    const card =
      saved.card && document.querySelector(`[data-card-id="${saved.card.id}"]`);
    const wanted =
      card && saved.card
        ? Math.max(0, window.scrollY + card.getBoundingClientRect().top - saved.card.top)
        : saved.y;
    if (Math.abs(window.scrollY - wanted) > 1) {
      window.scrollTo({ top: wanted, behavior: "instant" });
    }
    if (Math.abs(window.scrollY - wanted) <= 1) settleTimer = setTimeout(stop, SETTLE_MS);
  };

  const observer = new ResizeObserver(apply);
  const giveUpTimer = setTimeout(stop, GIVE_UP_MS);
  for (const type of USER_EVENTS) window.addEventListener(type, stop, { passive: true });
  observer.observe(document.body);
  apply();
  return stop;
}

/**
 * Where the page is scrolled to after a navigation, for the whole app:
 *
 * - **a refresh, Back, Forward** — where that history entry was left;
 * - **a link** — the top, also when it leads to the page already open;
 * - **a tab switch** (a replace on the same page) — unchanged.
 *
 * The browser's own restoration runs once, before the data is in and the page
 * is tall enough, so it is turned off and the position is held while the page
 * fills in — until it settles or the user touches anything.
 */
export function useScrollRestoration() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const { pathname } = location;
  const id = entryIdOf(location);
  const previousPath = useRef<string | null>(null);
  // Paused from the moment a new page is in the DOM until it is positioned,
  // so the jumps in between are not recorded as the user's own scrolling.
  const recording = useRef({ id, paused: true });

  useLayoutEffect(() => {
    recording.current = { id, paused: true };
  }, [id]);

  useEffect(() => {
    window.history.scrollRestoration = "manual";
    const record = () => {
      const { id: entryId, paused } = recording.current;
      if (!paused && !isScrollLocked()) writeEntry(entryId, SCROLL_NAME, measure());
    };
    window.addEventListener("scroll", record, { passive: true });
    return () => window.removeEventListener("scroll", record);
  }, []);

  useEffect(() => {
    const samePage = previousPath.current === pathname;
    previousPath.current = pathname;
    const resume = () => {
      if (recording.current.id === id) recording.current.paused = false;
    };

    const saved =
      navigationType === "POP" ? readEntry<SavedScroll>(id, SCROLL_NAME) : undefined;
    if (saved && saved.y > 0) {
      recording.current.paused = true;
      return restoreScroll(saved, resume);
    }

    if (samePage && navigationType === "REPLACE") {
      if (!isScrollLocked()) writeEntry(id, SCROLL_NAME, measure());
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    resume();
  }, [id, pathname, navigationType]);
}

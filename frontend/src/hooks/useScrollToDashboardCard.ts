import { useEffect } from "react";
import { useSearchParams } from "react-router";
import {
  DASHBOARD_CARDS,
  useDashboardLayout,
  type DashboardCardId,
} from "./useDashboardLayout";

/**
 * How long the scroll keeps following the card while the page settles.
 *
 * Generous on purpose: the cards above the target grow as their reads land,
 * and against a cold hosted backend those take many seconds — at 4 s the
 * follow had already given up when they arrived, and the card slid back out
 * of view. Holding the position costs nothing while the reader is not
 * scrolling, and their first scroll ends it at once.
 */
const FOLLOW_MS = 20_000;

/** Build a dashboard link that lands on one card. */
export function dashboardCardLink(id: DashboardCardId): string {
  return `/?card=${id}`;
}

/**
 * Land the dashboard on the card a `?card=` link names.
 *
 * A link from another page ("review recurring charges") that only opened the
 * dashboard left the reader to find the card among a dozen. Two things stand
 * between a link and its card, and both are handled here:
 *
 * - the card may be hidden in this browser's layout — it is shown, because a
 *   link to a card that is not on the page is a dead end;
 * - the cards above it load after first paint and change height as they do,
 *   so one scroll lands short — and the layout's own scroll-to-top on a new
 *   page can land after it. The scroll is re-applied for a few seconds, or
 *   until the reader scrolls for themselves.
 *
 * The param is dropped once handled, so going back and forward does not
 * drag the page to the card again.
 */
export function useScrollToDashboardCard(): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const { layout, toggleHidden } = useDashboardLayout();
  const requested = searchParams.get("card");
  const target = DASHBOARD_CARDS.find((card) => card.id === requested)?.id;
  const isHidden = target !== undefined && layout.hidden.includes(target);

  useEffect(() => {
    if (!target) return;
    if (isHidden) {
      toggleHidden(target);
      return;
    }
    const element = document.querySelector<HTMLElement>(`[data-card-id="${target}"]`);
    if (!element) return;

    // Scroll only when the card is not already where a scroll would put it,
    // so the follow below never fights a page that has settled.
    const scroll = () => {
      const top = element.getBoundingClientRect().top;
      const wanted = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      if (Math.abs(top - wanted) > 4 && !(top > wanted && atBottom)) {
        element.scrollIntoView({ block: "start" });
      }
    };
    scroll();

    const stopEvents = ["wheel", "touchmove", "keydown"];
    const stop = () => {
      observer?.disconnect();
      window.clearInterval(poll);
      window.clearTimeout(timer);
      for (const type of stopEvents) window.removeEventListener(type, stop);
    };
    const observer =
      typeof ResizeObserver === "undefined" || !element.parentElement
        ? null
        : new ResizeObserver(scroll);
    if (observer && element.parentElement) observer.observe(element.parentElement);
    // The resize observer alone is not enough. `Layout` scrolls every new
    // page to the top from its own effect, and a parent's effect runs after
    // its children's — so when the dashboard is already loaded it lands on
    // top of the scroll above. On a phone the cards above are fixed-height
    // placeholders, nothing resizes afterwards, and the page stayed at the
    // top. Re-checking on a short interval covers any reset, whatever its
    // source.
    const poll = window.setInterval(scroll, 150);
    const timer = window.setTimeout(stop, FOLLOW_MS);
    for (const type of stopEvents) {
      window.addEventListener(type, stop, { passive: true, once: true });
    }

    const next = new URLSearchParams(searchParams);
    next.delete("card");
    setSearchParams(next, { replace: true });
    // The follow outlives this effect on purpose: clearing the param re-runs
    // it with no target, and tearing the observer down there would stop the
    // scroll before the cards above had finished loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, isHidden]);
}

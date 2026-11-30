import { useEffect } from "react";
import { useSearchParams } from "react-router";
import {
  DASHBOARD_CARDS,
  useDashboardLayout,
  type DashboardCardId,
} from "./useDashboardLayout";

/** How long the scroll keeps following the card while the page settles. */
const FOLLOW_MS = 4000;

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
 *   so one scroll lands short. The scroll is repeated while the grid resizes,
 *   for a few seconds or until the reader scrolls for themselves.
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

    const scroll = () => element.scrollIntoView({ block: "start" });
    scroll();

    const stop = () => {
      observer?.disconnect();
      window.clearTimeout(timer);
      for (const type of ["wheel", "touchstart", "keydown"]) {
        window.removeEventListener(type, stop);
      }
    };
    const observer =
      typeof ResizeObserver === "undefined" || !element.parentElement
        ? null
        : new ResizeObserver(scroll);
    if (observer && element.parentElement) observer.observe(element.parentElement);
    const timer = window.setTimeout(stop, FOLLOW_MS);
    for (const type of ["wheel", "touchstart", "keydown"]) {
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

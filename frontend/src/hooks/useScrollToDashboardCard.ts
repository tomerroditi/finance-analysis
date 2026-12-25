import { useEffect } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router";
import { DASHBOARD_CARDS, type DashboardCardId } from "./useDashboardLayout";
import { hasSavedScroll } from "./useScrollRestoration";
import { entryIdOf } from "../utils/entryState";

/** How long the scroll keeps following the card while the header above it loads. */
const FOLLOW_MS = 6000;

/** Build a dashboard link that lands on one card. */
export function dashboardCardLink(id: DashboardCardId): string {
  return `/?card=${id}`;
}

/**
 * The card a `?card=` link names, which the dashboard shows first.
 *
 * A link from another page ("review recurring charges") that only opened the
 * dashboard left the reader to find the card among a dozen. Scrolling down to
 * it was tried first and was not dependable: on a phone every card is stacked
 * above the target and keeps growing as its reads land, so the scroll had to
 * chase a moving position for as long as a slow backend took — and on real
 * devices it still ended at the top of the page.
 *
 * So the page comes to the reader instead: for a visit that names a card, the
 * dashboard renders that card first (`Dashboard` puts the returned id at the
 * head of its order, including a card this browser's layout hides — without
 * touching the stored layout). Only the pinned KPI header sits above it, and
 * the short follow below brings the card up under the top bar once that
 * header has its height. The param stays in the URL, so a reload or the back
 * button shows the same thing — at the position the reader left it, which
 * `useScrollRestoration` brings back, so the follow stands aside then.
 */
export function useScrollToDashboardCard(): DashboardCardId | undefined {
  const [searchParams] = useSearchParams();
  const entryId = entryIdOf(useLocation());
  const navigationType = useNavigationType();
  const requested = searchParams.get("card");
  const target = DASHBOARD_CARDS.find((card) => card.id === requested)?.id;

  useEffect(() => {
    if (!target) return;
    if (navigationType === "POP" && hasSavedScroll(entryId)) return;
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
        window.scrollTo(0, window.scrollY + top - wanted);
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
    // `Layout` scrolls every new page to the top from its own effect, and a
    // parent's effect runs after its children's, so it can land on top of the
    // scroll above. Re-checking on a short interval covers any such reset.
    const poll = window.setInterval(scroll, 150);
    const timer = window.setTimeout(stop, FOLLOW_MS);
    for (const type of stopEvents) {
      window.addEventListener(type, stop, { passive: true, once: true });
    }
    return stop;
  }, [target, entryId, navigationType]);

  return target;
}

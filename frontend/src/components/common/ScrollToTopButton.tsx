import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { useTranslation } from "react-i18next";

const DURATION_MS = 800;
/** Anything the user does to the page takes the scroll back from the animation. */
const USER_EVENTS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** Scroll to the top, fastest at the start and slowing into place. Returns the stop function. */
function glideToTop(scroller: Element): () => void {
  // "instant" overrides the CSS smooth scrolling phones put on capped lists,
  // which would lag behind every frame.
  const moveTo = (top: number) => scroller.scrollTo({ top, behavior: "instant" });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    moveTo(0);
    return () => {};
  }

  const from = scroller.scrollTop;
  const startedAt = performance.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of USER_EVENTS) window.removeEventListener(type, stop);
  };
  const step = (now: number) => {
    const left = 1 - Math.min(1, Math.max(0, now - startedAt) / DURATION_MS);
    moveTo(from * left ** 4);
    if (left > 0) frame = requestAnimationFrame(step);
    else stop();
  };
  for (const type of USER_EVENTS) window.addEventListener(type, stop, { passive: true });
  frame = requestAnimationFrame(step);
  return stop;
}

interface ScrollToTopButtonProps {
  /** The scroll region the button sits in; the page itself when left out. */
  scrollerRef?: RefObject<HTMLElement | null>;
  className?: string;
}

/**
 * A "Back to top" button on a soft shade along the bottom of a long list,
 * shown once the list is scrolled by more than half of what fits on screen.
 *
 * Render it as the last child of what scrolls. It is sticky rather than
 * fixed: it floats over the rows while there are more below, and settles
 * under the last one at the end instead of covering it.
 */
export function ScrollToTopButton({ scrollerRef, className = "bottom-0" }: ScrollToTopButtonProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const scroller = scrollerRef ? scrollerRef.current : document.documentElement;
    if (!scroller) return;
    const source = scrollerRef ? scroller : window;
    const update = () => {
      // Behind a dialog the page is fixed in place and reads as scrolled to 0.
      if (document.body.classList.contains("modal-open")) return;
      setVisible(scroller.scrollTop > scroller.clientHeight / 2);
    };
    update();
    source.addEventListener("scroll", update, { passive: true });
    return () => {
      source.removeEventListener("scroll", update);
      stopRef.current?.();
    };
  }, [scrollerRef]);

  if (!visible) return null;

  return (
    <div
      data-testid="scroll-to-top"
      className={`pointer-events-none sticky z-20 flex h-16 items-end justify-center bg-gradient-to-t rounded-b-xl from-[var(--background)]/75 to-transparent pb-2 animate-in fade-in duration-200 ${className}`}
    >
      <button
        type="button"
        onClick={() => {
          stopRef.current?.();
          stopRef.current = glideToTop(scrollerRef?.current ?? document.documentElement);
        }}
        className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-[var(--surface-light)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-default)] shadow-lg transition-colors hover:bg-[var(--surface-light)]"
      >
        <ArrowUp size={14} />
        {t("common.backToTop")}
      </button>
    </div>
  );
}

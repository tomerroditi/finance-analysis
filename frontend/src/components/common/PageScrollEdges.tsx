import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";

/** How far in from each side of the screen a drag scrolls the page: about a thumb. */
const EDGE_PX = 60;

/** Fields a tap has to focus; a forwarded click alone would not. */
const FIELDS = "input, textarea, select";

/**
 * Hand an event on a strip to whatever the strip covers.
 *
 * The strip's own event is stopped, so listeners outside (a dropdown closing
 * on a press elsewhere) only see the one aimed at the element underneath.
 */
function passThrough(event: MouseEvent<HTMLDivElement>): Element | null {
  event.stopPropagation();
  const strip = event.currentTarget;
  strip.style.pointerEvents = "none";
  const target = document.elementFromPoint(event.clientX, event.clientY);
  strip.style.pointerEvents = "";
  target?.dispatchEvent(
    new window.MouseEvent(event.type, {
      bubbles: true,
      cancelable: true,
      clientX: event.clientX,
      clientY: event.clientY,
    }),
  );
  return target;
}

/**
 * Two invisible strips over the sides of a tall scrolling list, so a finger
 * placed there scrolls the page while the middle still scrolls the list.
 *
 * Render it beside the scroll region, inside a `relative isolate` wrapper: a
 * drag scrolls the nearest scroller *around* the element it starts on, and
 * for the strips that is the page. Taps go through to the row beneath. The
 * strips are measured from the screen's edge rather than the list's, so they
 * are equally easy to hit however deeply the list is nested. Phones only.
 */
export function PageScrollEdges() {
  const isTouchPhone = useMediaQuery("(max-width: 767px) and (pointer: coarse)");
  const ref = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState({ left: 0, right: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const left = Math.max(0, EDGE_PX - box.left);
      const right = Math.max(0, EDGE_PX - (document.documentElement.clientWidth - box.right));
      setWidths((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isTouchPhone]);

  if (!isTouchPhone) return null;

  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 z-20">
      {(["left", "right"] as const).map((side) => (
        <div
          key={side}
          data-testid={`page-scroll-edge-${side}`}
          className="pointer-events-auto absolute inset-y-0"
          style={{ [side]: 0, width: widths[side] }}
          onMouseDown={passThrough}
          onClick={(event) => {
            passThrough(event)?.closest<HTMLElement>(FIELDS)?.focus();
          }}
        />
      ))}
    </div>
  );
}

import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

/** Sizing for a panel that hangs off a trigger (a dropdown, a picker). */
export interface AnchoredPanelOptions {
  /** Tallest the panel grows, in px. */
  maxHeight: number;
  /** Shortest it is allowed to shrink to, however little room is left. */
  minHeight?: number;
  /** Narrowest it is drawn, before clamping to the screen. */
  minWidth?: number;
  /** Widest it is drawn; the screen clamps it further. */
  maxWidth?: number;
  /**
   * Take the panel's width and side from this element instead of the trigger
   * (e.g. the whole card), starting from its reading edge. The panel still
   * hangs below or above the trigger.
   */
  alignTo?: RefObject<HTMLElement | null>;
  /** Gap between the trigger and the panel. */
  gap?: number;
  /** Room kept between the panel and the edge of what is visible. */
  margin?: number;
}

/**
 * Position a `position: fixed` panel against its trigger, keyboard included.
 *
 * A dropdown's search box summons the on-screen keyboard, and the keyboard is
 * what made these panels jump. Three things go wrong without care:
 *
 * - **Measuring the wrong screen.** `innerHeight` is the layout viewport; the
 *   keyboard only shrinks the *visual* viewport, and on iOS that one also
 *   scrolls inside the layout viewport. Room is measured in the visible area
 *   (`visualViewport.offsetTop` .. `+ height`, in the same layout-viewport
 *   coordinates `getBoundingClientRect` and fixed positioning use), and the
 *   panel follows it as it resizes *and* scrolls.
 * - **Flipping under the finger.** Re-deciding the direction on every resize
 *   meant tapping the search box at the top of a downward panel shrank the
 *   room below, and the whole panel jumped above the trigger — taking the
 *   search box away from the finger that had just tapped it. The direction is
 *   chosen once, when the panel opens; after that the panel only shrinks to
 *   fit.
 * - **Anchoring an upward panel to the visible height.** Its `bottom` is set
 *   from the layout viewport (`innerHeight`), the frame fixed positioning is
 *   relative to, so it stays glued to the trigger when the visible area moves.
 *
 * @param anchorRef - The trigger the panel hangs off.
 * @param open - Whether the panel is showing; closing resets the direction.
 * @param options - Sizing; see {@link AnchoredPanelOptions}.
 * @returns The panel's inline style: `top` or `bottom`, `left`, `width`,
 *   `maxHeight`.
 */
export function useAnchoredPanel(
  anchorRef: RefObject<HTMLElement | null>,
  open: boolean,
  {
    maxHeight,
    minHeight = 120,
    minWidth = 0,
    maxWidth = Infinity,
    alignTo,
    gap = 4,
    margin = 8,
  }: AnchoredPanelOptions,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({});
  const direction = useRef<"up" | "down" | null>(null);
  const measuredTop = useRef<number | null>(null);

  const update = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    measuredTop.current = rect.top;
    const viewport = window.visualViewport;
    const visibleTop = viewport ? viewport.offsetTop : 0;
    const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const below = visibleBottom - rect.bottom - gap - margin;
    const above = rect.top - visibleTop - gap - margin;
    if (direction.current === null) {
      direction.current = below < maxHeight && above > below ? "up" : "down";
    }
    const up = direction.current === "up";
    const screenWidth = window.innerWidth;
    const along = alignTo ? alignTo.current : null;
    const side = along ? along.getBoundingClientRect() : rect;
    const width = Math.min(
      Math.max(side.width, minWidth),
      maxWidth,
      screenWidth - 2 * margin,
    );
    const rtl = !!along && getComputedStyle(along).direction === "rtl";
    const start = rtl ? side.right - width : side.left;
    const left = Math.max(margin, Math.min(start, screenWidth - width - margin));
    const next: CSSProperties = {
      ...(up
        ? { bottom: window.innerHeight - rect.top + gap }
        : { top: rect.bottom + gap }),
      left,
      width,
      maxHeight: Math.max(minHeight, Math.min(maxHeight, up ? above : below)),
    };
    // Scrolling fires constantly; re-render only when the panel actually moves.
    setStyle((current) => (sameStyle(current, next) ? current : next));
  }, [alignTo, anchorRef, gap, margin, maxHeight, maxWidth, minHeight, minWidth]);

  // Before paint, not after: a plain effect let the browser draw one frame of
  // the panel with no position (below the whole page) or its previous one.
  useLayoutEffect(() => {
    if (!open) {
      direction.current = null;
      return;
    }
    update();
    // Keyboard animations and scrolling fire these many times a frame; one
    // measurement per frame is all the panel can show anyway.
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };
    const viewport = window.visualViewport;
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      viewport?.removeEventListener("resize", schedule);
      viewport?.removeEventListener("scroll", schedule);
    };
  }, [open, update]);

  // The trigger also moves when the page around it changes (a row above it
  // goes away), which fires no event, so look again after every render. The
  // panel follows it, on the other side if this one has no room left. When
  // the trigger was pushed out of sight the panel stays put: following it
  // would take the open menu off the screen.
  useLayoutEffect(() => {
    const rect = open ? anchorRef.current?.getBoundingClientRect() : undefined;
    if (!rect || rect.top === measuredTop.current) return;
    const viewport = window.visualViewport;
    const visibleTop = viewport ? viewport.offsetTop : 0;
    const visibleBottom = visibleTop + (viewport ? viewport.height : window.innerHeight);
    if (rect.top < visibleTop || rect.bottom > visibleBottom) return;
    const room = direction.current === "up" ? rect.top - visibleTop : visibleBottom - rect.bottom;
    if (room - gap - margin < minHeight) direction.current = null;
    update();
  });

  return style;
}

/** Whether two panel styles place the panel identically. */
function sameStyle(one: CSSProperties, other: CSSProperties): boolean {
  const keys = ["top", "bottom", "left", "width", "maxHeight"] as const;
  return keys.every((key) => one[key] === other[key]);
}

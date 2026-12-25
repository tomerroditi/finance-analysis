/** The edges of a node card a connection can touch, in one coordinate space. */
export interface CardBox {
  left: number;
  right: number;
  top: number;
  height: number;
}

/** How far a line's ends tuck under the card they touch. */
const OVERLAP_PX = 2;

/**
 * The curve from one node card to another.
 *
 * It leaves a card by the side the next column is on and enters by the side
 * facing it. The columns run in reading order, so under RTL that is the left
 * edge and then the right one; drawn from the right edge there, every line
 * crossed its own card first.
 */
export function connectionPath(from: CardBox, to: CardBox, isRtl: boolean): string {
  const startX = isRtl ? from.left + OVERLAP_PX : from.right - OVERLAP_PX;
  const endX = isRtl ? to.right - OVERLAP_PX : to.left + OVERLAP_PX;
  const startY = from.top + from.height / 2;
  const endY = to.top + to.height / 2;
  const bend = (endX - startX) * 0.4;
  return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
}

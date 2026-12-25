/** How near its end a chat counts as being read there. */
const END_DISTANCE = 20;

/**
 * Runs a change to a chat's text. If the chat is at its end it stays there, because a
 * longer translation would push the newest message out of sight. Further up, the
 * browser's own scroll anchoring holds the screen still.
 */
export function keepAtEnd(inside: Element, change: () => void): void {
  const scroller = findScroller(inside);
  const distance = scroller ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop : Infinity;
  change();
  if (scroller && distance <= END_DISTANCE) {
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distance;
  }
}

function findScroller(inside: Element): Element | null {
  for (let el = inside.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

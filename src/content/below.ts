import { BLOCK_MARK, captureText, readText, sameText, type CaptureOptions, type Replacement } from "./inplace";
import { isEditable } from "./safety";

/**
 * A translation standing below the text it belongs to, for chats whose client reads its
 * own page: Telegram builds a quote reply out of the message's DOM text.
 *
 * The message keeps its original. The block next to it hides its words in a shadow root
 * and cannot be selected, so quoting, copying and editing never pick them up.
 */

const BELOW_ATTR = "data-social-translator-below";

const BELOW_STYLES = `
:host { display: block; user-select: none; -webkit-user-select: none; }
p {${BLOCK_MARK}
  margin-block: 2px 4px;
  font: inherit;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
`;

/** Same contract as `createReplacement`, adding one element after `body` and changing nothing in it. */
export function createBelowReplacement(body: HTMLElement, options: CaptureOptions): Replacement {
  const capture = captureText(body, options);
  let block: HTMLElement | null = null;
  let reverted = false;

  const removeBlock = (): void => {
    reverted = true;
    const gone = block;
    block = null;
    if (gone?.isConnected) holdScroll(gone, () => gone.remove());
    else gone?.remove();
  };

  return {
    segments: capture.segments,
    body,
    markPending() {},
    clearPending() {},
    apply(translations) {
      // Edited, removed or opened for editing while the request was in flight.
      if (!body.isConnected || isEditable(body)) return;
      if (!sameText(body, options, capture.nodes, capture.originals)) return;
      const next = capture.rebuild(translations);
      const translated = new Map(capture.nodes.map((node, index) => [node, next[index] ?? ""]));
      block = createBlock(readText(body, translated, options.ignore), body);
      const added = block;
      holdScroll(body, () => {
        // A client may have copied the message together with an earlier block.
        while (body.nextElementSibling?.hasAttribute(BELOW_ATTR)) body.nextElementSibling.remove();
        body.after(added);
      });
    },
    isApplied: () => block !== null,
    isStale: () =>
      reverted ||
      !body.isConnected ||
      (block !== null && body.nextElementSibling !== block) ||
      !sameText(body, options, capture.nodes, capture.originals),
    revert: removeBlock,
  };
}

function createBlock(text: string, body: HTMLElement): HTMLElement {
  const block = document.createElement("div");
  block.setAttribute(BELOW_ATTR, "");
  const style = document.createElement("style");
  style.textContent = BELOW_STYLES;
  const paragraph = document.createElement("p");
  paragraph.dir = "auto";
  paragraph.textContent = text;
  // In line with the message, whose padding is its own and not its parent's.
  const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(body);
  paragraph.style.marginInline = `${paddingInlineStart} ${paddingInlineEnd}`;
  block.attachShadow({ mode: "open" }).append(style, paragraph);
  return block;
}

/** How near its end a chat counts as being read there. */
const END_DISTANCE = 20;

/**
 * Changes a chat's height without moving what is being read: the newest message when the
 * chat is at its end, or else a message further down that already has its translation, as
 * when older ones come in above it. Anything else is left to the browser, whose own
 * scroll anchoring only ever holds the topmost message.
 */
function holdScroll(at: Element, change: () => void): void {
  const scroller = findScroller(at);
  if (!scroller) return change();
  const distance = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  if (distance <= END_DISTANCE) {
    change();
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distance;
    return;
  }
  const { top, bottom } = scroller.getBoundingClientRect();
  const reading = [...scroller.querySelectorAll(`[${BELOW_ATTR}]`)].find((block) => {
    if (block === at || !(at.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    const rect = block.getBoundingClientRect();
    return rect.top < bottom && rect.bottom > top;
  });
  const before = reading?.getBoundingClientRect().top ?? 0;
  change();
  if (reading) scroller.scrollTop += reading.getBoundingClientRect().top - before;
}

function findScroller(inside: Element): Element | null {
  for (let el = inside.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
  }
  return null;
}

import {
  BLOCK_MARK,
  captureText,
  sameText,
  TOGGLE_ICON,
  TOGGLE_LOOK,
  type CaptureOptions,
  type Replacement,
} from "./inplace";
import { isFormField, isText } from "./safety";

/**
 * Everything shown outside the page's own HTML. It hangs off <html>, beside <body>,
 * so it can neither break the page's markup nor be saved into a document.
 *
 * It holds the page-wide buttons and, for pages whose text must not be touched at
 * all, the translations themselves, marked the way swapped text is.
 */

export const LAYER_ID = "social-translator-layer";

const LAYER_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset-block-end: 16px;
  inset-inline-end: 16px;
  z-index: 2147483647;
  color-scheme: light dark;
}
section {
  box-sizing: border-box;
  max-width: min(340px, calc(100vw - 32px));
  max-height: 50vh;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  border-radius: 8px;
  background: Canvas;
  color: CanvasText;
  box-shadow: 0 1px 4px rgb(0 0 0 / 35%);
  font: 14px/1.5 system-ui, sans-serif;
}
nav { display: flex; gap: 12px; }
button {
  padding: 0;${TOGGLE_LOOK}
  color: light-dark(rgb(83, 100, 113), rgb(139, 152, 165));
}
button:hover { text-decoration: underline; }
ol { margin: 0; padding: 0; overflow-y: auto; list-style: none; }
li {${BLOCK_MARK}
  margin: 0 0 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
:empty { display: none; }
`;

/** Translated blocks by the page element they describe. */
const entries = new Map<HTMLElement, string>();
let controls: readonly LayerControl[] = [];
let layer: { host: HTMLElement; nav: HTMLElement; list: HTMLElement } | null = null;

export interface LayerControl {
  title: string;
  onClick: () => void;
}

/** Sets the page-wide buttons, which look like the one on a post. */
export function setControls(next: readonly LayerControl[]): void {
  controls = next;
  renderLayer();
}

/** Whether an element is on screen, or within `margin` screens of it. */
export function isOnScreen(el: HTMLElement, margin = 0): boolean {
  let { top, left } = el.getBoundingClientRect();
  const { width, height } = el.getBoundingClientRect();
  // Rects inside a frame count from the frame's own corner.
  for (let frame = frameOf(el); frame; frame = frameOf(frame)) {
    const outer = frame.getBoundingClientRect();
    if (top >= outer.height || top + height <= 0) return false;
    top += outer.top;
    left += outer.left;
  }
  const y = innerHeight * margin;
  const x = innerWidth * margin;
  return (
    width > 0 &&
    height > 0 &&
    top + height > -y &&
    left + width > -x &&
    top < innerHeight + y &&
    left < innerWidth + x
  );
}

function frameOf(el: Element): Element | null {
  return el.ownerDocument === document ? null : (el.ownerDocument.defaultView?.frameElement ?? null);
}

/** Reading order, with a frame's content where the frame is. */
function byPosition(a: Element, b: Element): number {
  if (a.ownerDocument !== b.ownerDocument) {
    for (let frame = frameOf(a); frame; frame = frameOf(frame)) a = frame;
    for (let frame = frameOf(b); frame; frame = frameOf(frame)) b = frame;
  }
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

/** Draws the buttons and the translations of the blocks on screen, in reading order. */
export function renderLayer(): void {
  for (const body of entries.keys()) if (!body.isConnected) entries.delete(body);
  const visible = [...entries]
    .filter(([body]) => isOnScreen(body))
    .sort(([a], [b]) => byPosition(a, b))
    .map(([, text]) => text);

  if (visible.length === 0 && controls.length === 0) {
    layer?.host.remove();
    return;
  }
  layer ??= createLayer();
  if (!layer.host.isConnected) document.documentElement.append(layer.host);
  // Rebuilt only on change, so a scan does not steal keyboard focus or scroll position.
  syncChildren(layer.nav, controls.map(({ title }) => `${TOGGLE_ICON} ${title}`), "button");
  syncChildren(layer.list, visible, "li");
}

function syncChildren(parent: HTMLElement, texts: readonly string[], tag: "button" | "li"): void {
  const shown = [...parent.children].map((child) => child.textContent);
  if (shown.length === texts.length && shown.every((text, index) => text === texts[index])) return;
  parent.replaceChildren(
    ...texts.map((text) => {
      const child = document.createElement(tag);
      child.textContent = text;
      return child;
    }),
  );
}

function createLayer(): { host: HTMLElement; nav: HTMLElement; list: HTMLElement } {
  const host = document.createElement("div");
  host.id = LAYER_ID;
  const style = document.createElement("style");
  style.textContent = LAYER_STYLES;
  const section = document.createElement("section");
  section.setAttribute("aria-label", "번역 (읽기 전용)");
  const nav = document.createElement("nav");
  nav.addEventListener("click", ({ target }) => {
    controls[[...nav.children].indexOf(target as Element)]?.onClick();
  });
  const list = document.createElement("ol");
  section.append(nav, list);
  host.attachShadow({ mode: "open" }).append(style, section);
  return { host, nav, list };
}

/** Same contract as `createReplacement`, but the page's own DOM is only read. */
export function createOverlayReplacement(body: HTMLElement, options: CaptureOptions): Replacement {
  const capture = captureText(body, options);
  return {
    segments: capture.segments,
    body,
    markPending() {},
    clearPending() {},
    apply(translations) {
      const next = capture.rebuild(translations);
      const translated = new Map(capture.nodes.map((node, index) => [node, next[index] ?? ""]));
      entries.set(body, readText(body, translated, options.ignore));
      renderLayer();
    },
    isApplied: () => entries.has(body),
    isStale: () => !body.isConnected || !sameText(body, options, capture.nodes, capture.originals),
    revert() {
      entries.delete(body);
      renderLayer();
    },
  };
}

/** The block's whole text with translations substituted, so names and links stay in place. */
function readText(body: HTMLElement, translated: Map<Text, string>, ignore?: string): string {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let out = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === "BR") out += "\n";
    if (!isText(node)) continue;
    if (isFormField(node) || (ignore && node.parentElement?.closest(ignore))) continue;
    out += translated.get(node) ?? node.data;
  }
  return out.trim();
}

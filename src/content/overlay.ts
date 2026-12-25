import { captureText, sameText, type CaptureOptions, type Replacement } from "./inplace";
import { isFormField } from "./safety";

/**
 * Read-only panel for pages whose text must not be touched: documents, mail and
 * messengers. The panel hangs off <html>, outside <body>, so nothing it shows can
 * be saved into a document or quoted into a reply.
 */

export const PANEL_ID = "social-translator-panel";

const PANEL_STYLES = `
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
  width: min(340px, calc(100vw - 32px));
  max-height: 50vh;
  display: flex;
  flex-direction: column;
  border: 1px solid color-mix(in srgb, CanvasText 25%, transparent);
  border-radius: 8px;
  background: Canvas;
  color: CanvasText;
  font: 14px/1.5 system-ui, sans-serif;
}
button {
  padding: 8px 12px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 600;
  text-align: start;
  cursor: pointer;
}
ol { margin: 0; padding: 0 12px 8px; overflow-y: auto; list-style: none; }
li {
  padding: 6px 0;
  border-top: 1px solid color-mix(in srgb, CanvasText 12%, transparent);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
[hidden] { display: none; }
`;

/** Translated blocks by the page element they describe. */
const entries = new Map<HTMLElement, string>();
let panel: { host: HTMLElement; list: HTMLElement } | null = null;

export function isOnScreen(el: HTMLElement): boolean {
  const { top, bottom, left, right, width, height } = el.getBoundingClientRect();
  return width > 0 && height > 0 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;
}

/** Shows the translations of the blocks currently on screen, in reading order. */
export function renderOverlay(): void {
  for (const body of entries.keys()) if (!body.isConnected) entries.delete(body);
  const visible = [...entries]
    .filter(([body]) => isOnScreen(body))
    .sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([, text]) => text);

  if (visible.length === 0) {
    panel?.host.remove();
    return;
  }
  panel ??= createPanel();
  if (!panel.host.isConnected) document.documentElement.append(panel.host);
  const shown = [...panel.list.children].map((item) => item.textContent);
  if (shown.length === visible.length && shown.every((text, index) => text === visible[index])) return;
  panel.list.replaceChildren(
    ...visible.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }),
  );
}

function createPanel(): { host: HTMLElement; list: HTMLElement } {
  const host = document.createElement("div");
  host.id = PANEL_ID;
  const style = document.createElement("style");
  style.textContent = PANEL_STYLES;
  const section = document.createElement("section");
  section.setAttribute("aria-label", "번역 (읽기 전용)");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "\u{1F310} 번역 (읽기 전용)";
  button.setAttribute("aria-expanded", "true");
  const list = document.createElement("ol");
  button.addEventListener("click", () => {
    list.hidden = !list.hidden;
    button.setAttribute("aria-expanded", String(!list.hidden));
  });
  section.append(button, list);
  host.attachShadow({ mode: "open" }).append(style, section);
  return { host, list };
}

export const PRESS_ID = "social-translator-press";

/** The manual mode's button. It sits opposite the panel and outside <body>, like it. */
export function showPressButton(onPress: (() => void) | null): void {
  document.getElementById(PRESS_ID)?.remove();
  if (!onPress) return;
  const host = document.createElement("div");
  host.id = PRESS_ID;
  const style = document.createElement("style");
  style.textContent = `${PANEL_STYLES}
:host { inset-inline: 16px auto; }
section { width: auto; }`;
  const section = document.createElement("section");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "\u{1F310} 화면 번역";
  button.addEventListener("click", onPress);
  section.append(button);
  host.attachShadow({ mode: "open" }).append(style, section);
  document.documentElement.append(host);
}

/** Same contract as `createReplacement`, but the page's own DOM is only read. */
export function createOverlayReplacement(body: HTMLElement, options: CaptureOptions): Replacement {
  const capture = captureText(body, options);
  return {
    segments: capture.segments,
    markPending() {},
    clearPending() {},
    apply(translations) {
      const next = capture.rebuild(translations);
      const translated = new Map(capture.nodes.map((node, index) => [node, next[index] ?? ""]));
      entries.set(body, readText(body, translated, options.ignore));
      renderOverlay();
    },
    isStale: () => !body.isConnected || !sameText(body, options, capture.nodes, capture.originals),
    revert() {
      entries.delete(body);
      renderOverlay();
    },
  };
}

/** The block's whole text with translations substituted, so names and links stay in place. */
function readText(body: HTMLElement, translated: Map<Text, string>, ignore?: string): string {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let out = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) out += "\n";
    if (!(node instanceof Text)) continue;
    if (isFormField(node) || (ignore && node.parentElement?.closest(ignore))) continue;
    out += translated.get(node) ?? node.data;
  }
  return out.trim();
}

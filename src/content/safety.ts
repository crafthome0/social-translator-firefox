/**
 * The one place that decides what page DOM this extension may write to.
 *
 * Text swapped inside an editor becomes part of the user's document or of the
 * message they are about to send. `inplace.ts` asks here before every write, so
 * no adapter can opt out.
 */

/** The attributes that can turn existing text into an editor. */
export const EDITOR_ATTRIBUTES = ["contenteditable", "role", "data-slate-editor", "data-lexical-editor"];

const EDITOR_SELECTOR = [
  '[contenteditable]:not([contenteditable="false" i])',
  '[role="textbox"]',
  '[role="searchbox"]',
  "[data-slate-editor]",
  "[data-lexical-editor]",
  ".ProseMirror",
  // Quill switched off is how a finished article is shown.
  '.ql-editor:not([contenteditable="false" i])',
  ".CodeMirror",
  ".cm-editor",
  ".monaco-editor",
  ".cke_editable",
].join(",");

/** Holds text that is no part of what a page says. */
export const NOT_TEXT = "script, style, noscript, template, svg, textarea, select, title";

/** Form fields: a textarea's draft is a text node, so these are never even read. */
const FIELD_SELECTOR = 'input, textarea, select, option, [autocomplete="one-time-code"]';

/** Editors and fields at or inside a node the page has just added. */
export function editorsIn(node: Node): Element[] {
  if (!isElement(node)) return [];
  const selector = `${EDITOR_SELECTOR},${FIELD_SELECTOR}`;
  return [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)];
}

/** Whether this very element is an editor, not merely inside one. */
export const isEditor = (node: Node): boolean => isElement(node) && node.matches(EDITOR_SELECTOR);

/** A node from a frame belongs to another window's classes, so `instanceof` is no use. */
export function isElement(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE;
}

export function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}

export function isShadowRoot(node: Node | null): node is ShadowRoot {
  return node?.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in node;
}

/** `closest` that keeps climbing through open shadow roots. */
function closestAcrossShadow(node: Node, selector: string): boolean {
  let el: Element | null = isElement(node) ? node : hostOrParent(node);
  while (el) {
    if (el.closest(selector)) return true;
    const root = el.getRootNode();
    el = isShadowRoot(root) ? root.host : null;
  }
  return false;
}

function hostOrParent(node: Node): Element | null {
  const parent = node.parentNode;
  return isShadowRoot(parent) ? parent.host : node.parentElement;
}

export function isFormField(node: Node): boolean {
  return closestAcrossShadow(node, FIELD_SELECTOR);
}

/** Anything the user can type into, including a read-only island inside an editor. */
export function isEditable(node: Node): boolean {
  return node.ownerDocument?.designMode === "on" || isFormField(node) || closestAcrossShadow(node, EDITOR_SELECTOR);
}

/** Whether an editor sits between this text and the document block it is read from. */
export function isInNestedEditor(node: Node, body: HTMLElement): boolean {
  const editor = node.parentElement?.closest(EDITOR_SELECTOR);
  return !!editor && editor !== body && body.contains(editor);
}

/** Whether the caret, or either end of what is selected, is in it. */
export function holdsSelection(body: HTMLElement): boolean {
  const selection = body.ownerDocument.getSelection();
  return [selection?.anchorNode, selection?.focusNode].some((end) => !!end && body.contains(end));
}

/** Whether the caret is in this editable block, i.e. its text is still being typed. */
export function isBeingEdited(body: HTMLElement): boolean {
  const caret = body.ownerDocument.getSelection()?.anchorNode;
  return !!caret && body.contains(caret) && body.isContentEditable;
}

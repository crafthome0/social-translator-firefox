/**
 * The one place that decides what page DOM this extension may write to.
 *
 * Text swapped inside an editor becomes part of the user's document or of the
 * message they are about to send. `inplace.ts` asks here before every write, so
 * no adapter can opt out.
 */

const EDITOR_SELECTOR = [
  '[contenteditable]:not([contenteditable="false" i])',
  '[role="textbox"]',
  '[role="searchbox"]',
  "[data-slate-editor]",
  "[data-lexical-editor]",
  ".ProseMirror",
  ".ql-editor",
  ".CodeMirror",
  ".cm-editor",
  ".monaco-editor",
  ".cke_editable",
].join(",");

/** Form fields: a textarea's draft is a text node, so these are never even read. */
const FIELD_SELECTOR = 'input, textarea, select, option, [autocomplete="one-time-code"]';

/** `closest` that keeps climbing through open shadow roots. */
function closestAcrossShadow(node: Node, selector: string): boolean {
  let el: Element | null = node instanceof Element ? node : hostOrParent(node);
  while (el) {
    if (el.closest(selector)) return true;
    const root = el.getRootNode();
    el = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}

function hostOrParent(node: Node): Element | null {
  const parent = node.parentNode;
  return parent instanceof ShadowRoot ? parent.host : node.parentElement;
}

export function isFormField(node: Node): boolean {
  return closestAcrossShadow(node, FIELD_SELECTOR);
}

/** Anything the user can type into, including a read-only island inside an editor. */
export function isEditable(node: Node): boolean {
  return document.designMode === "on" || isFormField(node) || closestAcrossShadow(node, EDITOR_SELECTOR);
}

/** Whether the caret is in this editable block, i.e. its text is still being typed. */
export function isBeingEdited(body: HTMLElement): boolean {
  const caret = document.getSelection()?.anchorNode;
  return !!caret && body.contains(caret) && isEditable(body);
}

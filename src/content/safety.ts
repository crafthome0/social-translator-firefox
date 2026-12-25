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
  ".ql-editor",
  ".CodeMirror",
  ".cm-editor",
  ".monaco-editor",
  ".cke_editable",
].join(",");

/** Form fields: a textarea's draft is a text node, so these are never even read. */
const FIELD_SELECTOR = 'input, textarea, select, option, [autocomplete="one-time-code"]';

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

/** Whether the caret is in this editable block, i.e. its text is still being typed. */
export function isBeingEdited(body: HTMLElement): boolean {
  const caret = body.ownerDocument.getSelection()?.anchorNode;
  return !!caret && body.contains(caret) && body.isContentEditable;
}

const PRIVATE_FIELD_SELECTOR =
  'input[type="password"], input[type="email"], input[type="tel"], input[autocomplete="one-time-code"], input[autocomplete^="cc-"]';
const PRIVATE_HEADING =
  /backup codes?|two-factor|authenticat|authoriz|password|billing|payment|백업 ?코드|2단계|인증|승인|비밀번호|결제|备用码|两步|双重|授权|密码|付款|バックアップコード|二要素|認証|パスワード|支払|резервн|двухфактор|авториз|парол|оплат/i;

/** A dialog or form about the user's password, account or payment, told by its fields and heading. */
export function isPrivateDialog(el: HTMLElement): boolean {
  const dialog = el.closest('[role="dialog"], dialog, form, [class*="modal" i]');
  if (!dialog) return false;
  return (
    dialog.querySelector(PRIVATE_FIELD_SELECTOR) !== null ||
    [...dialog.querySelectorAll("h1, h2")].some((heading) => PRIVATE_HEADING.test(heading.textContent ?? ""))
  );
}

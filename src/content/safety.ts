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

/** Whether the caret is in this editable block, i.e. its text is still being typed. */
export function isBeingEdited(body: HTMLElement): boolean {
  const caret = body.ownerDocument.getSelection()?.anchorNode;
  return !!caret && body.contains(caret) && body.isContentEditable;
}

const ADDRESS_OR_CARD_FIELD =
  '[autocomplete*="cc-" i], [autocomplete*="address" i]:not([autocomplete*="email" i]), [autocomplete*="postal" i]';
const PRIVATE_FIELD_SELECTOR = `input[type="password"], input[type="email"], input[type="tel"], input[autocomplete="one-time-code"], ${ADDRESS_OR_CARD_FIELD}`;
const PRIVATE_HEADING =
  /backup codes?|two-factor|authenticat|authoriz|password|billing|payment|\baccounts?\b|\baddress|shipping|credit card|백업 ?코드|2단계|인증|승인|비밀번호|결제|계정|주소|배송|신용 ?카드|备用码|两步|双重|授权|密码|付款|支付|[账帐][号户]|地址|银行卡|信用卡|バックアップコード|二要素|認証|パスワード|支払|アカウント|住所|お届け先|クレジットカード|резервн|двухфактор|авториз|парол|оплат|аккаунт|уч[её]тн|адрес|банковск/i;
const HEADING = 'h1, h2, h3, [role="heading"]';

/** A dialog or form about the user's password, account, address or payment, told by its fields and heading. */
export function isPrivateDialog(el: HTMLElement): boolean {
  // A form's heading may stand outside it, in the dialog around it.
  for (let box = closestDialog(el); box; box = closestDialog(box.parentElement)) {
    if (box.querySelector(PRIVATE_FIELD_SELECTOR)) return true;
    if ([...box.querySelectorAll(HEADING)].some((heading) => PRIVATE_HEADING.test(heading.textContent ?? ""))) return true;
  }
  return false;
}

const closestDialog = (el: Element | null): Element | null =>
  el?.closest('[role="dialog"], dialog, form, [class*="modal" i]') ?? null;

const PRIVATE_PATH =
  /\/(?:accounts?|settings?|billing|payments?|pay|checkout|address(?:es)?|orders?|wallet|security|passwords?)(?:[/.]|$)/i;

/** Whether the address of the page says it is about the user's account, address or payments. */
export const isPrivatePath = (path: string): boolean => PRIVATE_PATH.test(path);

/** Longer than this, a page's main heading is a headline about such things and not the name of the screen. */
const MAX_SCREEN_NAME = 24;

/** The same for the main part of a whole page. What is in a dialog over it says nothing about the page. */
export function isPrivateScreen(main: Element): boolean {
  const find = (selector: string): Element[] =>
    [...main.querySelectorAll(selector)].filter((el) => !el.closest('[role="dialog"], dialog, [class*="modal" i]'));
  return (
    find(ADDRESS_OR_CARD_FIELD).some((field) => field.checkVisibility()) ||
    find('h1, [role="heading"][aria-level="1"]').some((heading) => {
      const name = (heading.textContent ?? "").trim();
      return name.length <= MAX_SCREEN_NAME && PRIVATE_HEADING.test(name);
    })
  );
}

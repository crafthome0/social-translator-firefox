import { CONTROL, type PlatformAdapter, type Target } from "./platforms/types";
import { isPrivateDialog, isPrivatePath, isPrivateScreen } from "./safety";

/**
 * Finds the labels of a site's own controls: navigation, tabs, buttons, menus, sidebars.
 *
 * One way for every site. What a control is follows from its element, role or the plain
 * words sites put in class names, so nothing here names a site. A site's rules come first:
 * text they claim, of any kind and even with that kind off, is content and not a label.
 */

const byClass = (words: readonly string[]): string =>
  words.map((word) => `[class*="${word}" i]:not([class*="table" i])`).join(", ");

/** What a press is aimed at. */
export const PRESSABLE = `a, ${CONTROL}`;
const BAR = 'nav, [role="navigation"], [role="menu"], [role="menubar"], [role="tablist"], [role="toolbar"], footer';
/** Only a hint: any of these can wrap a whole page or a post, so it must not hold content. */
const NAMED = `a, header, aside, ${byClass([
  "nav", "menu", "header", "sidebar", "side-bar", "side_bar", "toolbar", "btn", "button", "tabs", "tab-", "tab_", "-tab", "_tab",
])}`;

/** Conversations and people, which sites like to list in a sidebar, and the user's own account. */
const PRIVATE = [
  '[role="treeitem"], [role="row"], [role="log"], [data-list-item-id^="private-channels"]',
  '[data-testid*="account" i], [class*="account" i], [class*="payment" i], [class*="billing" i]',
  '[class*="username" i], [class*="user-name" i], [class*="user_name" i], [class*="nickname" i]',
  '[class*="address" i], [class*="checkout" i], [data-testid*="conversation" i], [class*="convo" i], [class*="dialogs" i]',
  '[class*="chatlist" i], [class*="chat-list" i], [class*="chat_list" i], [class*="conversation" i], [class*="history" i]',
  '[href^="mailto:"], [data-social-translator-toggle]',
].join(", ");
/** On the label, its control or right around that: a wider wrapper also holds the buttons beside a name. */
const PERSON = '[class*="nick" i], [class*="author" i], [class*="user" i]';
/** Links around which "user" in a class name means the reader's own corner, not a person. */
const OWN_CORNER = /log-?in|sign-?(?:in|up)|regist|passport|\/(?:self|me)\b/i;
const PROFILE_LINK = /\/(?:u|n|user|users|profile|people|space)\/(?!(?:self|me|index|issue|service|custom)\b)[^/?]+|^\/@|^\/(?:id|club|public)?\d{5,}\/?(?:\?|$)|\/home\/main\?(?:.*&)?id=/;
/** In an app of private things, a link with an id in it leads to one document, folder or conversation. */
const OBJECT_LINK = /[/-](?:\d[\d:]*|(?=\w*\d)\w{8,})(?:[/?]|$)/;

const MAX_LABEL = 50;

/**
 * `isNear` comes first because it is the cheapest test, and a long feed is mostly far away.
 * `grown` is how much longer elements are for the translations in them: a label is told by
 * the length the site gave it, or one that is long in translation would come and go.
 */
export function findMenus(
  adapter: PlatformAdapter,
  roots: readonly ParentNode[],
  content: readonly Target[],
  isNear: (el: HTMLElement) => boolean,
  grown: ReadonlyMap<Node, number>,
): Target[] {
  if (!adapter.isPersonal && isPrivatePath(new URL(location.href).pathname)) return [];
  // Where a sidebar can hold private conversations or documents, its class name is not enough.
  const selector = adapter.privateSidebar ? `${CONTROL}, ${BAR}` : `${CONTROL}, ${BAR}, ${NAMED}`;
  const claimed = new Map(content.map((target) => [target.body as Node, target]));
  const holding = new Set<Node>();
  for (const { body } of content) hold(body.parentNode, holding);
  const mains = roots.flatMap((root) => [...root.querySelectorAll<HTMLElement>('main, [role="main"]')]);
  for (const el of mains) if (el.localName === "main") hold(el, holding);
  const screens = (mains.length > 0 ? mains : [document.body]).filter(isPrivateScreen);
  // Where a site tells personal texts one by one, each is left out when its label is read.
  const isPrivate = (owner: HTMLElement): boolean =>
    adapter.isPersonal ? adapter.isPrivate?.(owner) === true : isPrivateHere(owner);
  const isPrivateHere = (owner: HTMLElement): boolean =>
    owner.closest(PRIVATE) !== null ||
    isPerson(owner) ||
    leadsToPrivate(owner.closest("a"), adapter) ||
    adapter.isPrivate?.(owner) === true ||
    isPrivateDialog(owner) ||
    screens.some((screen) => screen.contains(owner));
  const isLabel = (el: HTMLElement): boolean => (el.textContent ?? "").trim().length - (grown.get(el) ?? 0) <= MAX_LABEL;

  const owners: [owner: HTMLElement, menu: HTMLElement][] = [];
  /** Everything around private text: a label there would take that text along. */
  const guarded = new Set<Node>();
  const seen = new Set<Node>();
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (!owner || seen.has(owner) || !/\p{L}/u.test(node.nodeValue ?? "")) continue;
      seen.add(owner);
      if (!isNear(owner)) continue;
      const menu = owner.closest<HTMLElement>(selector);
      if (!menu) continue;
      if (isPrivate(owner)) hold(owner, guarded);
      else owners.push([owner, menu]);
    }
  }

  const found = new Set<HTMLElement>();
  for (const [owner, menu] of owners) {
    if (menu.matches(CONTROL) ? holding.has(menu) || !isLabel(menu) : !menu.matches(BAR) && isContent(owner, menu, holding)) continue;
    // Text on both sides of a badge is one label, as is a word beside its icon.
    let body = owner;
    for (let up = owner.parentElement; up && menu.contains(up); up = up.parentElement) {
      if (ownsText(up) && isLabel(up) && !guarded.has(up)) body = up;
    }
    if (!isLabel(body) || guarded.has(body) || holding.has(body) || isClaimed(body, claimed)) continue;
    found.add(body);
  }
  return [...found].map((body) => ({ kind: "menu", container: body, body, toggleable: false }));
}

function hold(from: Node | null, holding: Set<Node>): void {
  for (let node = from; node && !holding.has(node); node = node.parentNode) holding.add(node);
}

const ownsText = (el: HTMLElement): boolean =>
  [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && /\p{L}/u.test(node.nodeValue ?? ""));

function isContent(owner: HTMLElement, menu: HTMLElement, holding: ReadonlySet<Node>): boolean {
  const link = owner.closest("a");
  // Or a link in the middle of a sentence.
  return holding.has(menu) || (link === menu && !!link.parentElement && ownsText(link.parentElement));
}

function leadsToPrivate(link: HTMLElement | null, adapter: PlatformAdapter): boolean {
  const href = link?.getAttribute("href");
  if (!link || !href || !URL.canParse(href, location.href)) return false;
  const { pathname, search } = new URL(href, location.href);
  return (
    PROFILE_LINK.test(pathname + search) ||
    (adapter.privateSidebar === true && OBJECT_LINK.test(pathname + search)) ||
    adapter.isProfileLink?.(link, pathname) === true
  );
}

function isPerson(owner: HTMLElement): boolean {
  const control = owner.closest<HTMLElement>(PRESSABLE);
  const end = control ?? owner.parentElement;
  for (let el: HTMLElement | null = owner; el; el = el === end ? null : el.parentElement) if (el.matches(PERSON)) return true;
  if (!control?.parentElement?.matches(PERSON)) return false;
  // Around a control it may also be the place to sign in, or to follow the person.
  return control.localName === "a" ? !OWN_CORNER.test(control.getAttribute("href") ?? "") : control.hasAttribute("aria-haspopup");
}

/** Inside a post, only what its rule leaves out, such as "show more", is a control. */
function isClaimed(body: HTMLElement, claimed: ReadonlyMap<Node, Target>): boolean {
  for (let node: Node | null = body; node; node = node.parentNode) {
    const target = claimed.get(node);
    if (target) return !target.ignore || !body.closest(target.ignore);
  }
  return false;
}

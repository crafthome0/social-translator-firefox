import type { PlatformAdapter, Target } from "./platforms/types";
import { isPrivateDialog } from "./safety";

/**
 * Finds the labels of a site's own controls: navigation, tabs, buttons, menus, sidebars.
 *
 * One way for every site. What a control is follows from its element, role or the plain
 * words sites put in class names, so nothing here names a site. A site's rules come first:
 * text they claim, of any kind and even with that kind off, is content and not a label.
 */

const byClass = (words: readonly string[]): string =>
  words.map((word) => `[class*="${word}" i]:not([class*="table" i])`).join(", ");

/** A single control. One holding much text is a card that can be pressed, not a label. */
const CONTROL = 'button, [role="button"], [role="tab"], [role^="menuitem"], summary';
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
  '[class*="chatlist" i], [class*="chat-list" i], [class*="chat_list" i], [class*="conversation" i], [class*="history" i]',
  '[href^="mailto:"], [data-social-translator-toggle]',
].join(", ");
/** On the label itself or right around it: a wider wrapper also holds the buttons beside a name. */
const PERSON = '[class*="nick" i], [class*="author" i], [class*="user" i]';
const PROFILE_LINK = /\/(?:u|user|users|profile|people|space)\/(?!(?:self|me)\b)[^/?#]+/;

const MAX_LABEL = 50;

/** `isNear` comes first because it is the cheapest test, and a long feed is mostly far away. */
export function findMenus(
  adapter: PlatformAdapter,
  roots: readonly ParentNode[],
  content: readonly Target[],
  isNear: (el: HTMLElement) => boolean,
): Target[] {
  // Where a sidebar can hold private conversations or documents, its class name is not enough.
  const selector = adapter.privateSidebar ? `${CONTROL}, ${BAR}` : `${CONTROL}, ${BAR}, ${NAMED}`;
  const claimed = new Map(content.map((target) => [target.body as Node, target]));
  const holding = new Set<Node>();
  for (const { body } of content) hold(body.parentNode, holding);
  for (const root of roots) for (const el of root.querySelectorAll("main")) hold(el, holding);

  const found = new Set<HTMLElement>();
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
      if (menu.matches(CONTROL) ? holding.has(menu) || !isLabel(menu) : !menu.matches(BAR) && isContent(owner, menu, holding)) {
        continue;
      }
      // Text on both sides of a badge is one label, as is a word beside its icon.
      let body = owner;
      for (let up = owner.parentElement; up && menu.contains(up); up = up.parentElement) {
        if (ownsText(up) && isLabel(up)) body = up;
      }
      if (found.has(body) || !isLabel(body) || holding.has(body) || isClaimed(body, claimed)) continue;
      if (body.closest(PRIVATE) || isPerson(body)) continue;
      if (adapter.isPrivate?.(body) || isPrivateDialog(body)) continue;
      found.add(body);
    }
  }
  return [...found].map((body) => ({ kind: "menu", container: body, body, toggleable: false }));
}

function hold(from: Node | null, holding: Set<Node>): void {
  for (let node = from; node && !holding.has(node); node = node.parentNode) holding.add(node);
}

const isLabel = (el: HTMLElement): boolean => (el.textContent ?? "").trim().length <= MAX_LABEL;

const ownsText = (el: HTMLElement): boolean =>
  [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && /\p{L}/u.test(node.nodeValue ?? ""));

function isContent(owner: HTMLElement, menu: HTMLElement, holding: ReadonlySet<Node>): boolean {
  const link = owner.closest("a");
  return (
    holding.has(menu) ||
    PROFILE_LINK.test(link?.getAttribute("href") ?? "") ||
    // A link in the middle of a sentence.
    (link === menu && !!link.parentElement && ownsText(link.parentElement))
  );
}

const isPerson = (body: HTMLElement): boolean =>
  body.matches(PERSON) || (!body.matches(`a, ${CONTROL}`) && !!body.parentElement?.matches(PERSON));

/** Inside a post, only what its rule leaves out, such as "show more", is a control. */
function isClaimed(body: HTMLElement, claimed: ReadonlyMap<Node, Target>): boolean {
  for (let node: Node | null = body; node; node = node.parentNode) {
    const target = claimed.get(node);
    if (target) return !target.ignore || !body.closest(target.ignore);
  }
  return false;
}

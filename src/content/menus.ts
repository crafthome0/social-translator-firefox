import { CONTROL, type PlatformAdapter, type Target } from "./platforms/types";
import { originalText } from "./personal";
import { NOT_TEXT } from "./safety";
import { PROFILE_PATH, type Region } from "./screens";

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

/** Where everything is read anyway, a box named after a menu may as well hold a form. */
const PLAIN = `${CONTROL}, ${BAR}, a, ${byClass(["btn", "button"])}`;

/** Conversations, which sites like to list in a sidebar. */
const CONVERSATIONS = [
  '[data-list-item-id^="private-channels"], [data-testid*="conversation" i], [class*="convo" i], [class*="dialogs" i]',
  '[class*="chatlist" i], [class*="chat-list" i], [class*="chat_list" i], [class*="conversation" i]',
].join(", ");
const PRIVATE = '[href^="mailto:"], [data-social-translator-toggle]';
/** Rows of a list may be conversations too, unless they are on a page about the user. */
const ROW = '[role="treeitem"], [role="row"], [role="log"]';
/** On the label, its control or right around that: a wider wrapper also holds the buttons beside a name. */
const PERSON = '[class*="nick" i], [class*="author" i], [class*="user" i]';
/** Links around which "user" in a class name means the reader's own corner, not a person. */
const OWN_CORNER = /log-?in|sign-?(?:in|up)|regist|passport|\/(?:self|me)\b/i;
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
  regionOf: (el: Element) => Region | null,
): Target[] {
  // Where a sidebar can hold private conversations or documents, its class name is not enough.
  const selector = adapter.privateSidebar ? `${CONTROL}, ${BAR}` : `${CONTROL}, ${BAR}, ${NAMED}`;
  const claimed = new Map(content.map((target) => [target.body as Node, target]));
  const holding = new Set<Node>();
  for (const { body } of content) hold(body.parentNode, holding);
  for (const root of roots) for (const el of root.querySelectorAll("main")) if (regionOf(el) !== "text") hold(el, holding);
  const isPrivate = (owner: HTMLElement, region: Region | null): boolean =>
    owner.closest(PRIVATE) !== null ||
    // A chat with a shop is read like the rest of what a shop shows its customer.
    (!(region === "text" && adapter.watchesValues) && owner.closest(CONVERSATIONS) !== null) ||
    leadsToPrivate(owner.closest("a"), adapter) ||
    adapter.isPrivate?.(owner) === true ||
    // On pages about the user each text is judged by itself when it is read, see `personal.ts`.
    (region === null && isPerson(owner)) ||
    (region !== "text" && owner.closest(ROW) !== null);
  const isLabel = (el: HTMLElement): boolean => (el.textContent ?? "").trim().length - (grown.get(el) ?? 0) <= MAX_LABEL;

  const owners: [owner: HTMLElement, menu: HTMLElement | null, region: Region | null][] = [];
  /** Everything around private text: a label there would take that text along. */
  const guarded = new Set<Node>();
  const seen = new Set<Node>();
  const far: HTMLElement[] = [];
  const menuOf = (owner: HTMLElement, region: Region | null) => owner.closest<HTMLElement>(region === "text" ? PLAIN : selector);
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (!owner || seen.has(owner) || !/\p{L}/u.test(node.nodeValue ?? "")) continue;
      seen.add(owner);
      if (!isNear(owner)) {
        far.push(owner);
        continue;
      }
      const region = regionOf(owner);
      const menu = menuOf(owner, region);
      if ((!menu && region !== "text") || owner.closest(NOT_TEXT)) continue;
      if (isPrivate(owner, region)) hold(owner, guarded);
      else owners.push([owner, menu, region]);
    }
  }

  const found = new Map<HTMLElement, Target>();
  const add = (body: HTMLElement, kind: "menu" | "post", region: Region | null, label = false): void => {
    if (!found.has(body)) found.set(body, { kind, container: body, body, toggleable: false, ...(label ? { label } : {}), ...(region ? { region } : {}) });
  };
  /** The label a text is in, if it is one. */
  const labelAround = (owner: HTMLElement, menu: HTMLElement | null): HTMLElement | null => {
    const isControl = menu?.matches(CONTROL) === true;
    if (!menu || !(isControl ? !holding.has(menu) && isLabel(menu) : menu.matches(BAR) || !isContent(owner, menu, holding))) return null;
    // Text on both sides of a badge is one label, as is a word beside its icon.
    let body = owner;
    for (let up = owner.parentElement; up && menu.contains(up); up = up.parentElement) {
      if (ownsText(up) && isLabel(up) && !guarded.has(up) && !holding.has(up)) body = up;
    }
    return isLabel(body) ? body : null;
  };
  for (const [owner, menu, region] of owners) {
    if (isClaimed(owner, claimed) || guarded.has(owner) || holding.has(owner)) continue;
    const body = labelAround(owner, menu);
    if (body) {
      add(body, "menu", region);
      continue;
    }
    if (region !== "text") continue;
    // The block around it, unless that holds more than one text should, or has no height around a floating link.
    let block = owner.closest<HTMLElement>(`:not(${INLINE})`) ?? owner;
    const holdsMore = block === document.body || guarded.has(block) || holding.has(block) || (block.childElementCount > 0 && originalText(block).length > MAX_BLOCK);
    if (holdsMore || block.getBoundingClientRect().height === 0) block = owner;
    // The panel is for documents, which these screens are not.
    const label = adapter.display === "overlay" || originalText(block).length <= MAX_LABEL;
    if (block !== document.body) add(block, "post", region, label);
  }
  // The setting for menus decides about a control, also about one inside such a text.
  const parts = new Map<Node, Set<Node>>();
  for (const { kind, body } of found.values()) if (kind === "post" && body.childElementCount > 0) parts.set(body, new Set());
  const keepApart = (part: HTMLElement): void => {
    for (let at = part.parentNode; at; at = at.parentNode) parts.get(at)?.add(part);
  };
  if (parts.size > 0) {
    for (const { kind, body } of found.values()) if (kind === "menu") keepApart(body);
    // One that is hidden or far away is no target yet, but the text around it can be.
    for (const owner of far) {
      let block: Node | null = owner.parentNode;
      while (block && !parts.has(block)) block = block.parentNode;
      if (!block) continue;
      const region = regionOf(owner);
      const part = isPrivate(owner, region) ? owner : labelAround(owner, menuOf(owner, region));
      if (part) keepApart(part);
    }
  }
  return [...found.values()].map((target) => {
    const without = parts.get(target.body);
    return without && without.size > 0 ? { ...target, without } : target;
  });
}

/** Not `label`: it names one field, not the form around it. */
const INLINE = "a, b, em, font, i, s, small, span, strong, sub, sup, u";
/** A box with more text than this is part of the page's frame. */
const MAX_BLOCK = 300;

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
  // The tabs of the page the reader is on lead to that person as well, and are titled by what they show.
  const current = new URL(location.href);
  const own = PROFILE_PATH.exec(current.pathname + current.search)?.[0] ?? (adapter.hasProfileAt?.(current.pathname) ? current.pathname : undefined);
  if (own && (pathname + search).startsWith(own)) return false;
  return (
    PROFILE_PATH.test(pathname + search) ||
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

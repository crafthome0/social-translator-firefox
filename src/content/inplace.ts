import { PROCESSED_ATTR, type PlatformAdapter } from "./platforms/types";
import { holdsSelection, isEditable, isFormField, isInNestedEditor, isShadowRoot, isText, NOT_TEXT } from "./safety";
import { splitSecrets, type Piece } from "./secrets";

/**
 * Swaps translated text in place of the original, rather than appending it.
 *
 * The hard requirement is that links keep working: X and Discord render mentions,
 * hashtags, and link cards as real `<a>` children inside the text body, so
 * replacing the subtree with `textContent = translated` would turn them into dead
 * text. So the swap works on individual text nodes and never touches element
 * children — an `<a href>` stays the same node with the same handlers.
 *
 * Anchor text is NOT excluded wholesale. Measured on x.com: a post author's
 * display name and a link card's title both live inside `<a>`, so skipping every
 * anchor left them untranslated. Only identifiers are skipped — `@mention`,
 * `#hashtag`, and anything shaped like a URL — because translating those breaks
 * what they refer to.
 *
 * Originals are retained so the swap can be reverted, which is needed because a
 * React re-render can restore the original strings under us.
 *
 * A translation changes the `data` of existing text nodes and nothing else, so every
 * element, link and handler is the same object before, during and after. The one
 * element ever added is the original/translation button on Discord and X.
 *
 * Nothing here writes to editable content: `captureText` skips it, and every write
 * re-checks because an element can turn into an editor after it was translated.
 */

const REPLACED_ATTR = "data-social-translator-replaced";
const PENDING_ATTR = "data-social-translator-pending";
const TOGGLE_ATTR = "data-social-translator-toggle";
export const CAPTION_ATTR = "data-social-translator-caption";
const STYLE_ID = "social-translator-style";

/** The accent beside translated blocks, shared with the panel outside the page. */
export const BLOCK_MARK = `
  border-inline-start: 2px solid color-mix(in srgb, currentColor 22%, transparent);
  padding-inline-start: 7px;`;

/** The original/translation button's look, shared with the controls outside the page. */
export const TOGGLE_LOOK = `
  color: rgb(83, 100, 113);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  background: none;
  border: 0;
  cursor: pointer;`;

/**
 * Marks swapped text as a translation without shifting layout.
 *
 * A background fill was tried first and rejected: the elements we mark are block
 * level, so the tint painted the entire row rather than hugging the words — on a
 * one-word Discord message ("로그인") that is a full-width grey bar. A left accent
 * spans only the text's own height, so it reads as a marker at any line count.
 *
 * The pending state has to be legible while the ORIGINAL text is still showing,
 * so it animates rather than replacing or hiding the text — the user can keep
 * reading, and a re-render that reverts our swap is visually obvious.
 * `prefers-reduced-motion` falls back to a static accent.
 */
const STYLES = `
[${REPLACED_ATTR}="block"] {${BLOCK_MARK}
}
[${REPLACED_ATTR}="inline"] {
  text-decoration: underline dotted color-mix(in srgb, currentColor 55%, transparent);
  text-underline-offset: 0.2em;
  text-underline-offset: 3px;
}
[${PENDING_ATTR}="block"] {
  border-inline-start: 2px solid currentColor;
  padding-inline-start: 7px;
  animation: social-translator-pending 1.1s ease-in-out infinite;
}
[${PENDING_ATTR}="inline"] {
  animation: social-translator-pending-inline 1.1s ease-in-out infinite;
}
@keyframes social-translator-pending-inline {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
@keyframes social-translator-pending {
  0%, 100% { border-inline-start-color: color-mix(in srgb, currentColor 15%, transparent); }
  50% { border-inline-start-color: color-mix(in srgb, currentColor 55%, transparent); }
}
@media (prefers-reduced-motion: reduce) {
  [${PENDING_ATTR}="block"], [${PENDING_ATTR}="inline"] {
    animation: none;
  }
  [${PENDING_ATTR}="block"] {
    border-inline-start-color: color-mix(in srgb, currentColor 40%, transparent);
  }
  [${PENDING_ATTR}="inline"] { opacity: 0.7; }
}
[${TOGGLE_ATTR}] {
  display: flex;
  align-items: center;
  gap: 4px;
  /* A flex/grid parent would otherwise stretch this to the column width. */
  flex: 0 0 auto;
  align-self: flex-start;
  margin: 0 0 2px;
  padding: 0;${TOGGLE_LOOK}
}
[${TOGGLE_ATTR}]:hover { text-decoration: underline; }
[${CAPTION_ATTR}] {
  /* Hugs its text so the translation marker does not span the whole column. */
  width: fit-content;
  align-self: flex-start;
  margin: 2px 0 0 16px;
  color: rgb(83, 100, 113);
  font-size: 13px;
  line-height: 1.3;
}
`;

/** What our translations stand for, so a label is still known by the site's own word. */
const written = new WeakMap<Text, { original: string; shown: string }>();

/** The same by the elements around a text, up to its editor, which may put it into a new node when it undoes. */
const writtenIn = new WeakMap<Element, Map<string, string>>();

/** Elements we have exempted from the page's own guard, see `PlatformAdapter.exemption`. */
const exempted = new WeakMap<HTMLElement, string>();

/** Roots whose guard we pause, with the latest reason to. */
const paused = new WeakMap<Element, object>();

/** Makes a change without the page's guard undoing it: that looks once the change is made, and not at the root's own attributes. */
function pauseGuard({ root: selector, attribute }: NonNullable<PlatformAdapter["guardPause"]>, body: HTMLElement, change: () => void): void {
  const root = body.closest(selector);
  // The page's own mark stays.
  if (!root || (root.hasAttribute(attribute) && !paused.has(root))) return change();
  const reason = {};
  paused.set(root, reason);
  root.setAttribute(attribute, "");
  try {
    change();
  } finally {
    // Behind the guard, which the change has called by now.
    queueMicrotask(() => {
      if (paused.get(root) !== reason) return;
      paused.delete(root);
      root.removeAttribute(attribute);
    });
  }
}

export function originalOf(node: Text): string {
  const text = written.get(node);
  return text?.shown === node.data ? text.original : node.data;
}

/** The elements around a text, from the nearest to its editor, which may be off. None outside of one. */
function upToEditor(node: Text): Element[] {
  const editor = node.parentElement?.closest("[contenteditable]");
  const path: Element[] = [];
  for (let el = editor ? node.parentElement : null; el; el = el === editor ? null : el.parentElement) path.push(el);
  return path;
}

function textsInEditors(): Text[] {
  return [...document.querySelectorAll('[contenteditable="true"]')].flatMap((editor) => {
    const texts: Text[] = [];
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    return texts;
  });
}

/**
 * An editor may have recorded our words while it was off, and undoing brings them back.
 * Called right before that. What reads so already was typed by the user, and stays.
 */
export function takeBackUndone(): void {
  const before = new Map(textsInEditors().map((node) => [node, node.data]));
  // After the page has handled it.
  setTimeout(() => {
    for (const node of textsInEditors()) {
      if (before.get(node) === node.data) continue;
      // The nearest element knows best: two texts can have one translation.
      const known = written.get(node)?.shown === node.data ? undefined : upToEditor(node).find((el) => writtenIn.get(el)?.has(node.data));
      const original = known ? writtenIn.get(known)!.get(node.data)! : originalOf(node);
      if (node.data !== original) node.data = original;
    }
  });
}

export interface Replacement {
  /** Translatable fragments in document order; may be empty. */
  readonly segments: readonly string[];
  /** Marks the text as awaiting a translation, leaving the original readable. */
  markPending(): void;
  /**
   * Clears the pending indicator without changing the text. Must be called on
   * every path that ends without `apply()` — a same-language skip or a failed
   * request — or the animation keeps running on finished content.
   */
  clearPending(): void;
  apply(translations: readonly string[]): void;
  /** Puts the original back while the page handles a click, which may read the label. */
  lendOriginal?(): void;
  /** The element whose text this replaces. */
  readonly body: HTMLElement;
  /** Whether any of its texts stands in this element, outside what is excepted. */
  covers?(el: HTMLElement, except: Pick<CaptureOptions, "ignore" | "without">): boolean;
  /** How much longer the text is than the site made it. */
  growth?(): number;
  /** Whether a translation is on the page, or behind its original/translation button. */
  isApplied(): boolean;
  /**
   * True when the DOM text no longer matches what this replacement was built
   * from — either it reverted to the original, or new text appeared.
   *
   * Expanding a truncated post is the latter case: measured on x.com, "Show more"
   * keeps the SAME text node and grows it (235 -> 286 chars), appending untranslated
   * content, which has to be translated too.
   */
  isStale(): boolean;
  revert(): void;
}

export const TOGGLE_ICON = "\u{1F310}";
export const ORIGINAL_TITLE = "원문 보기";
export const TRANSLATION_TITLE = "번역 보기";

/** Whether translated text gets an original/translation toggle beneath it. */
let showToggle = true;

export function setToggleVisible(visible: boolean): void {
  showToggle = visible;
}

/** Whether hashtag labels are translated along with the surrounding prose. */
let translateHashtags = true;

export function setHashtagsEnabled(enabled: boolean): void {
  translateHashtags = enabled;
}

export function hashtagsEnabled(): boolean {
  return translateHashtags;
}

/** Whether text inside `code`/`pre` is translated along with ordinary prose. */
let translateCode = false;

export function setCodeEnabled(enabled: boolean): void {
  translateCode = enabled;
}

let shadowSheet: CSSStyleSheet | undefined;
const styledRoots = new Set<WeakRef<ShadowRoot>>();

/** Document styles stop at a shadow root. A constructed sheet gets in without adding an element. */
function installShadowStyles(root: ShadowRoot): void {
  if (!shadowSheet) {
    shadowSheet = new CSSStyleSheet();
    shadowSheet.replaceSync(STYLES);
  }
  if (root.adoptedStyleSheets.includes(shadowSheet)) return;
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, shadowSheet];
  styledRoots.add(new WeakRef(root));
}

export function uninstallStyles(): void {
  document.getElementById(STYLE_ID)?.remove();
  for (const ref of styledRoots) {
    const root = ref.deref();
    if (root) root.adoptedStyleSheets = [...root.adoptedStyleSheets].filter((sheet) => sheet !== shadowSheet);
  }
  styledRoots.clear();
}

export function installStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLES;
  // documentElement rather than head: this survives React re-rendering the app
  // root, and X mounts before <head> is settled.
  document.documentElement.append(style);
}

/**
 * How a swapped element is marked as a translation.
 *
 * `block` gets a left accent bar, `inline` a dotted underline. A bar only works
 * on text that owns its own lines: mid-sentence it would split the words around
 * it, and inside a chip or button it reads as clutter.
 */
function markKind(body: HTMLElement): "inline" | "block" {
  // Controls take the underline, never the bar: a chip or button is already a
  // bounded box, and an accent rule inside it reads as clutter — seen on the
  // forum tag chips, where every pill gained a vertical line.
  if (body.closest('button, [role="button"], [class*="chip" i], [class*="pill" i]')) {
    return "inline";
  }
  return getComputedStyle(body).display.startsWith("inline") ? "inline" : "block";
}

function setToggleLabel(button: HTMLElement, title: string): void {
  button.textContent = `${TOGGLE_ICON} ${title}`;
  button.title = title;
  button.setAttribute("aria-label", title);
}

/**
 * Members of a shared toggle group, keyed by the element that scopes them.
 *
 * A group's button flips every member, so an embed's title, fields and component
 * buttons return to the original together rather than one leaf at a time. Weak
 * so a message leaving the virtualized scroller is collectable.
 */
const toggleGroups = new WeakMap<HTMLElement, ToggleGroup>();

interface ToggleGroup {
  /** Only translated members, so an empty group means its button has nothing to do. */
  readonly members: Map<HTMLElement, GroupMember>;
  showingOriginal: boolean;
}

interface GroupMember {
  showOriginal(): void;
  showTranslation(): void;
}

/**
 * Display names get no toggle. Measured on x.com, adding one per name put the
 * control inline in the middle of a sentence and produced 20 buttons on a single
 * profile; a name is also short enough to recognise without the original.
 */
export function createReplacement(
  container: HTMLElement,
  body: HTMLElement,
  options: { toggle?: boolean; toggleGroup?: HTMLElement; toggleAnchor?: HTMLElement; ignore?: string; without?: ReadonlySet<Node>; menu?: boolean; verbatim?: readonly RegExp[]; isPersonal?: (node: Text) => boolean; exemption?: PlatformAdapter["exemption"]; guardPause?: PlatformAdapter["guardPause"] } = {},
): Replacement {
  const { nodes, originals, segments, rebuild } = captureText(body, options);
  let applied: string[] | null = null;
  let reverted = false;
  let showingOriginal = false;
  /** The original is back only until the next frame. */
  let lending = false;
  let toggle: HTMLButtonElement | null = null;

  /** Whether the page would take a change of the text for the user's. */
  const isHeld = (): boolean => options.exemption?.(body) === false;
  const exempt = (attribute: string): void => {
    body.setAttribute(attribute, "");
    exempted.set(body, attribute);
  };
  /** Only once the page has seen the original come back, or it would undo that. */
  const endExemption = (): void => {
    const attribute = exempted.get(body);
    if (attribute === undefined) return;
    queueMicrotask(() => {
      if (body.hasAttribute(REPLACED_ATTR)) return;
      if (options.guardPause) pauseGuard(options.guardPause, body, () => body.removeAttribute(attribute));
      else body.removeAttribute(attribute);
      exempted.delete(body);
    });
  };

  const write = (values: readonly string[]): void => {
    nodes.forEach((node, index) => {
      // Only over the text that was translated, never over what the site wrote since.
      if (isEditable(node) || node.data !== originals[index]) return;
      const original = originals[index]!;
      const shown = values[index] ?? original;
      node.data = shown;
      written.set(node, { original, shown });
      for (const el of upToEditor(node)) writtenIn.set(el, (writtenIn.get(el) ?? new Map<string, string>()).set(shown, original));
    });
  };

  /**
   * The only write allowed in an editor: taking our own text back out. A node that
   * no longer holds our translation belongs to the page or the user, so it stays.
   */
  const restore = (): void => {
    nodes.forEach((node, index) => {
      if (applied && node.data === applied[index]) node.data = originals[index] ?? "";
    });
  };

  /**
   * An inline run (an author name, a hashtag) gets no accent bar: the border
   * would sit mid-sentence between neighbouring words. Only block-level text,
   * which owns its own lines, is marked.
   */
  const markReplaced = (): void => {
    installStyles();
    body.setAttribute(REPLACED_ATTR, options.menu ? "inline" : markKind(body));
  };

  const showTranslation = (): void => {
    const current = applied;
    if (!current || isEditable(body)) return;
    write(current);
    showingOriginal = false;
    markReplaced();
    if (toggle) setToggleLabel(toggle, ORIGINAL_TITLE);
  };

  const showOriginal = (): void => {
    restore();
    showingOriginal = true;
    body.removeAttribute(REPLACED_ATTR);
    if (toggle) setToggleLabel(toggle, TRANSLATION_TITLE);
  };

  const group = options.toggleGroup;
  const member: GroupMember = { showOriginal, showTranslation };
  /** Joins the group, and reports whether the user is looking at its original text. */
  const joinGroup = (): boolean => {
    if (!group) return false;
    const joined = toggleGroups.get(group) ?? { members: new Map(), showingOriginal: false };
    toggleGroups.set(group, joined);
    // Keyed by element, so rebuilding a target's replacement REPLACES its entry.
    // The mounted button outlives those rebuilds, and a stale member writes into
    // text nodes that are no longer in the document — the click then changed
    // nothing on screen while the label still flipped.
    joined.members.set(body, member);
    return joined.showingOriginal;
  };

  /** Flips every target in the group, or just this one when ungrouped. */
  const flip = (toOriginal: boolean): void => {
    const joined = group && toggleGroups.get(group);
    if (joined) joined.showingOriginal = toOriginal;
    for (const entry of joined ? [...joined.members.values()] : [member]) {
      if (toOriginal) entry.showOriginal();
      else entry.showTranslation();
    }
  };

  /**
   * The toggle is a sibling of the text, not a child: X owns the inside of its
   * text elements and a React re-render would drop anything placed there.
   *
   * It mounts ABOVE the text, where X puts its own "원문 언어 … / 원본 보기" banner,
   * so the control sits in the place the user already looks for it instead of
   * competing with the reply/repost row below.
   *
   * One per post. A post's body and its Article card are separate targets, so
   * without this guard the same post got two stacked buttons (seen on the home
   * timeline). The post element carries the marker, and whichever target mounts
   * first wins.
   */
  const mountToggle = (): void => {
    if (toggle?.isConnected) return;
    // An explicit group wins over the article scope: on Discord the message is the
    // group, and falling through to `article` let a whole message list share one
    // dedupe scope, so only the first message ever got a toggle.
    const scope = group ?? body.closest("article") ?? container;
    const anchor = options.toggleAnchor ?? body;
    if (scope.querySelector(`[${TOGGLE_ATTR}]`) || isEditable(anchor)) return;

    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute(TOGGLE_ATTR, "");
    setToggleLabel(button, showingOriginal ? TRANSLATION_TITLE : ORIGINAL_TITLE);
    button.addEventListener("click", (event) => {
      // The whole post is usually a link on X; without this the click navigates.
      event.preventDefault();
      event.stopPropagation();
      // Read off the button, which outlives the replacement that mounted it.
      const toOriginal = button.title === ORIGINAL_TITLE;
      flip(toOriginal);
      setToggleLabel(button, toOriginal ? TRANSLATION_TITLE : ORIGINAL_TITLE);
    });

    // The button must land INSIDE the scope it is deduped against, or the guard
    // above never sees it: mounting as a sibling of the group let all 19 of a bot
    // message's buttons mount their own, producing 47 toggles on one message.
    if (anchor !== group) anchor.insertAdjacentElement("beforebegin", button);
    else group.prepend(button);
    toggle = button;
  };

  const replacement: Replacement = {
    segments,
    body,

    markPending() {
      installStyles();
      body.setAttribute(PENDING_ATTR, options.menu ? "inline" : markKind(body));
    },

    clearPending() {
      body.removeAttribute(PENDING_ATTR);
    },

    apply(translations) {
      body.removeAttribute(PENDING_ATTR);
      // The block may have become an editor while the request was in flight.
      if (isEditable(body) || isHeld()) return;
      // Or been expanded: left alone, it is stale and the next scan takes all of it.
      if (nodes.some((node, index) => node.data !== originals[index])) return;
      const next = rebuild(translations);
      applied = next;
      if (joinGroup()) {
        // The user asked for this post's original; their button brings this in later.
        showingOriginal = true;
        container.setAttribute(PROCESSED_ATTR, "1");
        return;
      }
      // A translation identical to the source is not worth a toggle.
      const changed = next.some((value, index) => value !== originals[index]);
      const swap = (): void => {
        write(next);
        markReplaced();
        container.setAttribute(PROCESSED_ATTR, "1");
      };
      /** Once the page has undone it, if it does so at all. */
      const insist = (attribute: string | false | undefined): void =>
        queueMicrotask(() => {
          // An editor, a click or the user may have come first.
          if (reverted || isEditable(body) || isHeld() || showingOriginal || lending || applied !== next) return;
          if (nodes.every((node, index) => node.data === next[index])) return;
          if (attribute) {
            exempt(attribute);
            swap();
            insist(undefined);
            return;
          }
          // It would every time. Left as it is until the site writes something else.
          replacement.revert();
          reverted = false;
        });
      const attribute = options.exemption?.(body);
      if (attribute && holdsSelection(body)) exempt(attribute);
      swap();
      if (options.exemption) insist(attribute);
      if (changed && showToggle && options.toggle !== false) mountToggle();
      const root = body.getRootNode();
      if (isShadowRoot(root)) installShadowStyles(root);
    },

    lendOriginal() {
      if (!applied || lending) return;
      restore();
      lending = true;
      // Before the next paint, so nobody sees it.
      requestAnimationFrame(() => {
        lending = false;
        if (applied && !showingOriginal && !isHeld()) write(applied);
      });
    },

    covers: (el, { ignore, without }) => nodes.some((node) => el.contains(node) && !(ignore && node.parentElement?.closest(ignore)) && !isWithin(node, without)),

    growth: () => {
      const current = applied;
      if (!current) return 0;
      return nodes.reduce((sum, { data }, index) => (data === current[index] ? sum + data.length - originals[index]!.length : sum), 0);
    },

    isApplied: () => applied !== null && body.isConnected,

    isStale() {
      if (reverted || !body.isConnected) return true;
      // Text nodes are captured once; if the element now has different ones, the
      // post was expanded or re-rendered and this replacement no longer describes it.
      const live = collectTranslatableTextNodes(body, options);
      if (live.length !== nodes.length) return true;
      if (live.some((node, index) => node !== nodes[index])) return true;
      const current = applied;
      // Nothing applied yet (skipped or failed). Stale once the text changed —
      // how dismissing X's translation gets these posts a fresh attempt.
      if (!current) return nodes.some((node, index) => node.textContent !== originals[index]);
      // Deliberately showing the original is not staleness, or the sweep would
      // fight the user and swap the translation back in.
      if (showingOriginal) return false;
      const shown = lending ? originals : current;
      return nodes.some((node, index) => node.textContent !== shown[index]);
    },

    revert() {
      restore();
      reverted = true;
      applied = null;
      showingOriginal = false;
      body.removeAttribute(PENDING_ATTR);
      body.removeAttribute(REPLACED_ATTR);
      container.removeAttribute(PROCESSED_ATTR);
      endExemption();
      const joined = group && toggleGroups.get(group);
      if (joined?.members.get(body) === member) joined.members.delete(body);
      // A group's button stays for the members still translated; the last one out removes it.
      if (!joined) toggle?.remove();
      else if (joined.members.size === 0) {
        group.querySelector(`[${TOGGLE_ATTR}]`)?.remove();
        toggleGroups.delete(group);
      }
      toggle = null;
    },
  };
  return replacement;
}

export interface CaptureOptions {
  /** Site chrome inside a body, such as a message's own timestamp. */
  ignore?: string;
  /** Parts of a body that are translated on their own. */
  without?: ReadonlySet<Node>;
  /** Reads editable documents. Only for the overlay, which never writes to the page. */
  readEditable?: boolean;
  /** A control's label: short words count, and its badge and shortcut are kept. */
  menu?: boolean;
  /** Words with this shape are not sent, and stay in their place. */
  verbatim?: readonly RegExp[];
  /** Texts about a person, which are neither sent nor changed. */
  isPersonal?: (node: Text) => boolean;
}

export interface Capture {
  readonly nodes: readonly Text[];
  readonly originals: readonly string[];
  readonly segments: readonly string[];
  /** New text per node, with each translation back in its original line slot. */
  rebuild(translations: readonly string[]): string[];
}

export function captureText(body: HTMLElement, options: CaptureOptions = {}): Capture {
  const nodes = collectTranslatableTextNodes(body, options);
  const originals = nodes.map((node) => node.textContent ?? "");
  /**
   * One entry per non-blank line, not per text node.
   *
   * The translate endpoint silently drops `\n`: sending "A\n\nB\n\nC" as one string
   * came back as a single run-on sentence with zero newlines, while sending the
   * three lines as separate items came back correctly split (measured). X's own
   * translation keeps the paragraphs, so ours has to as well. Blank lines are not
   * sent at all — an empty string makes the endpoint reject the whole request with
   * HTTP 400 — they are restored from the original separators instead.
   */
  const layout = originals.map((text) => text.split(LINE_BREAKS).flatMap((line) => splitLine(line, options)));
  const slots = layout.flatMap((pieces, node) =>
    pieces.flatMap(({ secret, text }, piece) =>
      // A lone "in" between two file names says too little, as a lone word in an element does. So does "ID" before a number.
      !secret && /\p{L}/u.test(text) && !(pieces.some((other) => other.secret && other.text) && options.verbatim && BARE_TOKEN.test(text.trim()) && !(options.menu && LABEL_WORD.test(text.trim()))) ? [{ node, piece }] : [],
    ),
  );
  return {
    nodes,
    originals,
    segments: slots.map(({ node, piece }) => hashtagParts(layout[node]![piece]!.text).label),
    rebuild(translations) {
      // Translated lines are written back into their original slots, so blank
      // lines and separators survive exactly as the source had them.
      const rebuilt = layout.map((pieces) => pieces.map(({ text }) => text));
      slots.forEach(({ node, piece }, index) => {
        const translated = translations[index];
        if (!translated) return;
        rebuilt[node]![piece] = restoreLayout(layout[node]![piece]!.text, translated);
      });
      return rebuilt.map((pieces) => pieces.join(""));
    },
  };
}

/** The block's whole text with translations substituted, so names and links stay in place. */
export function readText(body: HTMLElement, translated: Map<Text, string>, ignore?: string): string {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let out = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === "BR") out += "\n";
    if (!isText(node)) continue;
    if (isFormField(node) || node.parentElement?.closest(NOT_TEXT) || (ignore && node.parentElement?.closest(ignore))) continue;
    out += translated.get(node) ?? node.data;
  }
  return out.trim();
}

/** Whether a body still holds exactly these text nodes with this text. */
export function sameText(
  body: HTMLElement,
  options: CaptureOptions,
  nodes: readonly Text[],
  texts: readonly string[],
): boolean {
  const live = collectTranslatableTextNodes(body, options);
  return (
    live.length === nodes.length &&
    live.every((node, index) => node === nodes[index] && node.textContent === texts[index])
  );
}

/**
 * X renders paragraph breaks as literal `\n` characters inside a single text node
 * under `white-space: pre-wrap` — measured: a 7-line post had zero `<br>` and 3
 * text nodes. So the newlines have to survive the round trip; trimming a segment
 * without restoring them collapses a whole post into one run-on paragraph.
 */
const LINE_BREAKS = /(\n+)/;

/** A line's translatable pieces, and the private details between them. */
function splitLine(line: string, { menu, verbatim }: CaptureOptions): Piece[] {
  if (line.startsWith("\n")) return [{ text: line, secret: false }];
  return splitSecrets(line, verbatim, menu);
}

/**
 * Keeps a single line's own leading/trailing whitespace, which carries the spacing
 * against neighbouring inline elements such as links and emoji. A hashtag's `#`
 * is re-attached here, since only its label was sent for translation.
 */
function restoreLayout(original: string, translated: string): string {
  const core = original.trim();
  if (core.length === 0) return original;
  const leading = /^\s*/.exec(original)?.[0] ?? "";
  const trailing = /\s*$/.exec(original)?.[0] ?? "";
  const { marker, end } = hashtagParts(core);
  return `${leading}${marker}${translated.trim()}${end}${trailing}`;
}

/** Splits a hashtag into its marker and label; non-tags yield an empty marker. */
function hashtagParts(line: string): { marker: string; label: string; end: string } {
  const trimmed = line.trim();
  const match = HASHTAG.exec(trimmed);
  if (!match) return { marker: "", label: trimmed, end: "" };
  return { marker: match[1] ?? "", label: match[2] ?? "", end: match[3] ?? "" };
}

/** Minimum characters worth sending to a translator. */
const MIN_SEGMENT_LENGTH = 2;

/** `@handle`, `$TICKER`, an email address, or anything shaped like a URL or bare domain. */
const IDENTIFIER = /^(?:[@$]\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?:https?:\/\/|www\.)\S*|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?)$/i;

/**
 * A slug: ASCII words joined by `-`, `_` or `|`, with no spaces — the shape of a
 * Discord channel name such as `demo|example-robot`.
 *
 * These are names, not prose, and translating them produced visibly inconsistent
 * output: measured, the same `robot` stayed verbatim in a channel heading (the
 * on-device model read the whole phrase) but became "기기인" in the body line
 * below it. Leaving the whole slug alone is the only self-consistent answer.
 */
const SLUG = /^[a-z0-9]+(?:[-_|][a-z0-9]+)+$/i;

/**
 * A bare ASCII token with no spaces: `GitHub`, `YouTube`, `CHATGPT`.
 *
 * Product and brand names, not prose. Measured with the on-device engine
 * selected, these alone accounted for most of 101 fallback HTTP requests on one
 * Discord channel — each one asking a translator what "GitHub" means in Korean,
 * for text that should never change. A word containing non-ASCII is excluded
 * from this rule, so real single-word prose in any other script still translates.
 */
const BARE_TOKEN = /^[a-z0-9]+$/i;

/** On a control, one plain word is a label such as "Settings", and one Chinese character can be too. */
const LABEL_WORD = /^(?:[A-Z]?[a-z]+|\p{Script=Han})$/u;

/** Text without a letter: counters, phone numbers, one-time codes. Never prose. */
const NO_LETTERS = /^\P{L}+$/u;

/** A labelled account id, as profile pages print it: `抖音号：abc123`. */
const ACCOUNT_ID = /^(?:抖音号|小红书号|微信号|QQ号?|UID|ID)\s*[:：]/i;

/**
 * A hashtag: `#` (or its fullwidth form) followed by its label.
 *
 * Hashtags are translated, unlike `@handles` and URLs — a tag like
 * `#架空のタグの例です` is a readable phrase, and measured on one profile
 * 7 of a post's 9 lines were tags, so skipping them left the post unreadable.
 * Only the visible label is swapped; the `<a href>` keeps pointing at the
 * original tag, which is the only search page that exists. Weibo and Tieba close
 * the tag with a second `#`.
 */
const HASHTAG = /^([#＃])(\S.*?)([#＃]?)$/s;

/**
 * The logged-in SPA splits a link's visible text across sibling spans — measured:
 * `http://` and `example.com/abc` are separate text nodes inside one `<a>`. Neither
 * fragment is prose, so anything inside an anchor whose own text is not a full
 * sentence is left alone. Anchor text that IS prose (a post author's display
 * name, a link card title) still gets translated because it has no URL shape and
 * contains word characters.
 */
function isLinkFragment(text: string, parent: HTMLElement): boolean {
  if (!parent.closest("a")) return false;
  if (translateHashtags && HASHTAG.test(text)) return false;
  return IDENTIFIER.test(text) || /^[\s/:.\-–—|·]+$/.test(text);
}

/** Keys are written in Latin letters. In another script it is a label in a bar of shortcuts to pages. */
const LATIN_ONLY = /^[\P{L}\p{Script=Latin}]*$/u;
const SHORTCUT_SELECTOR = 'kbd, [class*="shortcut" i], [class*="hotkey" i]';

/** An icon font draws a word such as "home" as a picture, which another word would break. */
const isIcon = (text: string, parent: HTMLElement): boolean =>
  /^\p{Co}/u.test(text) || (/^[\w ]+$/.test(text) && /^[^,]*(?:icon|symbol|glyph)/i.test(getComputedStyle(parent).fontFamily));

function isWithin(node: Node, parts: ReadonlySet<Node> | undefined): boolean {
  if (parts) for (let at: Node | null = node; at; at = at.parentNode) if (parts.has(at)) return true;
  return false;
}

function collectTranslatableTextNodes(root: HTMLElement, options: CaptureOptions): Text[] {
  const blocked = options.readEditable
    ? (node: Node) => isFormField(node) || isInNestedEditor(node, root)
    : isEditable;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = (node.textContent ?? "").trim();
      const isLabel = options.menu === true && LABEL_WORD.test(text);
      if (text.length < MIN_SEGMENT_LENGTH && !isLabel) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      // Our own toggle is a button we injected: its label is already in the
      // target language, so translating it is at best a no-op and at worst
      // rewrites the control the user clicks. The caption is NOT excluded — it
      // exists precisely to carry source text through this pipeline.
      if (parent.closest(`[${TOGGLE_ATTR}]`)) return NodeFilter.FILTER_REJECT;
      // Timestamps are locale-formatted by the site, so they are never ours to
      // rewrite. Code is opt-in: verbatim by default, translatable when the user
      // has said their chats use code blocks for prose.
      if (parent.closest("time, address")) return NodeFilter.FILTER_REJECT;
      if (options.ignore && parent.closest(options.ignore)) return NodeFilter.FILTER_REJECT;
      if (isWithin(node, options.without) || parent.closest(NOT_TEXT)) return NodeFilter.FILTER_REJECT;
      if (blocked(node)) return NodeFilter.FILTER_REJECT;
      // WeChat renders every plain chat message as a <pre>.
      if (!translateCode && parent.closest("code, pre:not(.js_message_plain)")) return NodeFilter.FILTER_REJECT;
      if (options.menu && ((parent.closest(SHORTCUT_SELECTOR) && LATIN_ONLY.test(text)) || isIcon(text, parent))) return NodeFilter.FILTER_REJECT;
      if (isLabel) return options.isPersonal?.(node as Text) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      // Identifiers stay verbatim whether or not they sit inside an anchor.
      if ([IDENTIFIER, SLUG, BARE_TOKEN, NO_LETTERS, ACCOUNT_ID].some((shape) => shape.test(text))) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!translateHashtags && HASHTAG.test(text)) return NodeFilter.FILTER_REJECT;
      if (options.isPersonal?.(node as Text)) return NodeFilter.FILTER_REJECT;
      if (isLinkFragment(text, parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    if (isText(current)) nodes.push(current);
    current = walker.nextNode();
  }
  return nodes;
}

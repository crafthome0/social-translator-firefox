import {
  CAPTION_ATTR,
  createReplacement,
  ORIGINAL_TITLE,
  setCodeEnabled,
  setHashtagsEnabled,
  setToggleVisible,
  takeBackUndone,
  TRANSLATION_TITLE,
  uninstallStyles,
  type Replacement,
} from "./inplace";
import { findMenus, PRESSABLE } from "./menus";
import { isPersonal, valuePatterns } from "./personal";
import { DIALOG, findRegions, isAccountPage, isProfilePage, type Region } from "./screens";
import { keepAtEnd } from "./scroll";
import { createOverlayReplacement, isOnScreen, renderLayer, setControls } from "./overlay";
import { EDITOR_ATTRIBUTES, editorsIn, isBeingEdited, isEditable, isEditor, isElement } from "./safety";
import {
  dropWaiting,
  Dropped,
  forgetRequests,
  isOverload,
  lastAnswerAt,
  lookUp,
  resume,
  retryDelay,
  scopeOf,
  translate,
  type Job,
  type Output,
} from "./translator";
import { discordAdapter } from "./platforms/discord";
import { dismissNativeTranslation, readLangHint, sourceShown, xAdapter } from "./platforms/x";
import { SITE_ADAPTERS } from "./platforms/sites";
import { CONTROL, type PlatformAdapter, type Target, type TargetKind } from "./platforms/types";
import { onCacheCleared, primeCache } from "../lib/cache";
import { loadSettings, onSettingsChanged, type Settings } from "../lib/settings";

/**
 * Content script: finds translatable content and swaps the translation in place.
 *
 * It does no translation itself. Network providers live in the background page,
 * which has permission to contact their endpoints.
 *
 * Most sites virtualize their lists — elements are destroyed and recreated
 * while scrolling — so state is keyed by container element in a `WeakMap`, and a
 * periodic sweep catches in-place mutations the observer misses and re-applies
 * translations that a React re-render reverted.
 */

const ADAPTERS: PlatformAdapter[] = [discordAdapter, xAdapter, ...SITE_ADAPTERS];
const SWEEP_INTERVAL_MS = 3000;
/** Coalesces the observer's mutation bursts into one scan. */
const SCAN_DEBOUNCE_MS = 250;
/** How far ahead of the reader to translate, in screens. */
const NEAR_MARGIN = 1;
/** Over about ten minutes. */
const MAX_TRIES = 8;

let adapter: PlatformAdapter;
let settings: Settings;

let replacements = new WeakMap<HTMLElement, Replacement>();
/** The same replacements, listable, so undoing does not depend on finding targets again. */
const live = new Map<WeakRef<Replacement>, Shown>();
type Shown = Pick<Target, "kind" | "label" | "readEditable">;
const isLabel = ({ kind, label }: Shown): boolean => kind === "menu" || label === true;
interface Failure {
  text: string;
  tries: number;
  /** The tries that were not refused for overload, so may have failed because of the text. */
  refusals: number;
  overload: boolean;
  at: number;
}
let failures = new WeakMap<HTMLElement, Failure>();
/** The user switched the whole page back to its original text. */
let showingOriginal = false;

async function main(): Promise<void> {
  // The page around a same-origin frame reads it, see `innerRoots`.
  if (window.frameElement) return;
  const matched = ADAPTERS.find((candidate) => candidate.matches(new URL(location.href)));
  if (!matched) {
    // Discord opens on /login or /app and moves to a channel without a page load.
    setTimeout(() => void main(), SWEEP_INTERVAL_MS);
    return;
  }
  adapter = matched;

  await primeCache();
  settings = await loadSettings();
  applyDisplaySettings();
  syncControls();
  onSettingsChanged(changeSettings);
  onCacheCleared(() => {
    if (!isActive()) return;
    resetPage();
    syncControls();
    queueScan();
  });

  watchForEditing(document);
  document.addEventListener("scroll", queueScan, { capture: true, passive: true });
  watchPresses(window);
  if (adapter.isDocument) {
    window.addEventListener("keydown", (event) => {
      // Where the letter is depends on the keyboard, and one for another script has none.
      if ((event.ctrlKey || event.metaKey) && (event.code === "KeyZ" || event.key?.toLowerCase() === "z")) takeBackUndone();
    }, { capture: true, passive: true });
    window.addEventListener("beforeinput", (event) => {
      if (event.inputType === "historyUndo") takeBackUndone();
    }, { capture: true, passive: true });
  }
  // Turbo keeps a copy of the page for the back button, and puts a new body in for the next one.
  document.addEventListener("turbo:before-cache", resetPage);
  document.addEventListener("turbo:render", () => {
    attach();
    queueScan();
  });
  attach();
  queueScan();

  // The SPA swaps the scroller on navigation, and virtualization mutates nodes in
  // place without firing childList events, so re-attach and re-scan on a timer.
  setInterval(() => {
    attach();
    queueScan();
  }, SWEEP_INTERVAL_MS);
}

function isActive(of: Settings = settings): boolean {
  return of.enabled && of.perSite[adapter.id];
}

// --- Settings ---

function applyDisplaySettings(): void {
  setToggleVisible(settings.showToggle);
  setHashtagsEnabled(settings.kinds.hashtags);
  setCodeEnabled(settings.kinds.codeBlocks);
}

function changeSettings(next: Settings): void {
  const before = settings;
  settings = next;
  // The change may be the fix, such as a corrected address or another engine.
  failures = new WeakMap();
  applyDisplaySettings();
  if (before.translateMode !== next.translateMode) {
    showingOriginal = false;
    dropWaiting();
  }
  if (!isActive()) {
    if (isActive(before)) {
      showingOriginal = false;
      resetPage();
      uninstallStyles();
    }
    syncControls();
    return;
  }
  if (outcomeOf(before) !== outcomeOf(next)) resetPage();
  // Turning a kind off has to undo what is already on screen, not just stop
  // future scans, so the user sees the setting take effect immediately.
  else revertUnwantedKinds();
  syncControls();
  queueScan();
}

/**
 * Everything that decides what a given text turns into; a change here redoes the page.
 * Named by what is left out, so a new engine setting counts without being listed.
 */
function outcomeOf(of: Settings): string {
  const { enabled, perSite, translateMode, showToggle, kinds, ...rest } = of;
  return JSON.stringify([rest, kinds.hashtags, kinds.codeBlocks]);
}

// --- Page-wide buttons ---

function syncControls(): void {
  if (!isActive()) return setControls([]);
  // Discord and X keep their button on each post, but a label has none.
  const hasPostToggles = adapter === discordAdapter || adapter === xAdapter;
  const translated = [...live].some(([ref, shown]) => (!hasPostToggles || isLabel(shown)) && ref.deref()?.isApplied());
  setControls([
    ...(settings.translateMode === "manual" || showingOriginal
      ? [{ title: TRANSLATION_TITLE, onClick: translatePage }]
      : []),
    ...(settings.showToggle && translated
      ? [{ title: ORIGINAL_TITLE, onClick: showOriginalPage }]
      : []),
  ]);
}

function translatePage(): void {
  showingOriginal = false;
  resume();
  scan({ pressed: settings.translateMode === "manual" });
  syncControls();
}

function showOriginalPage(): void {
  showingOriginal = true;
  resetPage();
  syncControls();
}

// --- Watching the page ---

let scannedUrl = location.href;
let scanQueued: ReturnType<typeof setTimeout> | undefined;

function queueScan(): void {
  // Not restarted by later mutations: a page that never goes quiet, such as a
  // live comment stream, would otherwise postpone the scan forever.
  scanQueued ??= setTimeout(() => {
    scanQueued = undefined;
    // "Show original" was about the screen the user has now left.
    if (scannedUrl !== location.href && showingOriginal) {
      showingOriginal = false;
      syncControls();
    }
    scannedUrl = location.href;
    scan();
  }, SCAN_DEBOUNCE_MS);
}

const observer = new MutationObserver(queueScan);
let observed: HTMLElement | null = null;

function attach(): void {
  const root = adapter.observeRoot();
  if (!root || root === observed) return;
  observer.disconnect();
  // A chat client writes an edited message into the text that is already there.
  observer.observe(root, { childList: true, subtree: true, characterData: adapter.isChat === true });
  observed = root;
}

// Runs before the user can type, so our text never reaches what they save.
const editingObserver = new MutationObserver((records) => {
  // Classes and elements change all the time, and matter only when they make an editor.
  const attributes = records.filter(({ attributeName }) => attributeName !== null && attributeName !== "class");
  const editors = [
    ...attributes.map(({ target }) => target).filter(isEditable),
    ...records.filter(({ attributeName }) => attributeName === "class").map(({ target }) => target).filter(isEditor),
    ...records.flatMap(({ addedNodes }) => [...addedNodes].flatMap(editorsIn)),
  ];
  if (attributes.length === 0 && editors.length === 0) return;
  // Of a document, also what the site's rules no longer cover goes, such as the title of an
  // article its author has begun to edit. The overlay has nothing else to take out of the page.
  const overlay = adapter.display === "overlay";
  const covered = adapter.isDocument && (attributes.length > 0 || !overlay) ? new Set(adapter.findTargets(document).map(({ body }) => body)) : null;
  for (const [ref, target] of live) {
    const replacement = ref.deref();
    if (!replacement) continue;
    const { body } = replacement;
    // One part of a text can become an editor, not only the whole of it.
    const lost =
      (target.readEditable === true && covered !== null && !covered.has(body)) ||
      ((!overlay || isLabel(target)) && (isEditable(body) || editors.some((editor) => body.contains(editor))));
    if (lost) replacement.revert();
  }
  queueScan();
});

const PRESSES = ["pointerdown", "mousedown", "touchstart", "pointerup", "mouseup", "touchend", "click", "keydown", "keyup", "submit"];

function watchPresses(view: EventTarget): void {
  for (const type of PRESSES) view.addEventListener(type, lendLabels, { capture: true, passive: true });
}

/** A page may read its own words when it is used: which tab was pressed, what is ordered. */
function lendLabels(event: Event): void {
  const path = event.composedPath().filter((node): node is HTMLElement => isElement(node as Node));
  const { quoteControls } = adapter;
  const key = "key" in event ? event.key : undefined;
  // Any other key only types or moves on, as a space does in a field.
  const isPress = key === undefined || key === "Enter" || (key === " " && !path.some(isTyped));
  // The key for a reply, whatever it writes on the reader's keyboard.
  const isReplyKey = key !== undefined && (key === "r" || ("code" in event && event.code === "KeyR"));
  const quotes = quoteControls !== undefined && quoteControls !== "*" && (isReplyKey ? !path.some(isEditable) : isPress && path.some((el) => el.matches(quoteControls)));
  if (!quotes && !isPress) return;

  const pressed = path.find((el) => el.matches(PRESSABLE)) ?? path.filter((el) => getComputedStyle(el).cursor === "pointer").at(-1);
  // A press on plain text begins or ends a selection, which writing to that text would undo.
  const isAimed = pressed !== undefined || key !== undefined || (event.type === "click" && getSelection()?.isCollapsed !== false);
  const sends = event.type === "submit" || (pressed?.matches(SENDS) === true && (pressed.closest(DIALOG) !== null || isAccountPage(adapter)));
  if (quotes || sends || (quoteControls === "*" && isAimed)) {
    // It takes the words of a post, not only of its label.
    for (const ref of live.keys()) ref.deref()?.lendOriginal?.();
    return;
  }
  const shown = [...live].flatMap(([ref, target]) => {
    const replacement = ref.deref();
    return replacement?.isApplied() ? [{ replacement, body: replacement.body, isMenu: isLabel(target) }] : [];
  });
  // The whole control, wherever in it the press lands. One without a role is the nearest element with a label in it.
  const control = pressed ?? path.find((el) => shown.some(({ body, isMenu }) => isMenu && el.contains(body)));
  for (const { replacement, body, isMenu } of shown) {
    if (isMenu ? path.includes(body) || control?.contains(body) : pressed?.contains(body)) replacement.lendOriginal?.();
  }
}
/** A link only leads somewhere. */
const SENDS = `${CONTROL}, input`;
const isTyped = (el: HTMLElement): boolean => isEditable(el) && !el.matches('input:is([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"])');

function watchForEditing(root: Node): void {
  editingObserver.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: [...EDITOR_ATTRIBUTES, "class"] });
}

const innerObserver = new MutationObserver(queueScan);
const watchedRoots = new WeakSet<Node>();

/** Mutations and scrolling stop at shadow roots and frames, so each is watched itself. */
function watchInnerRoots(): void {
  for (const root of adapter.innerRoots?.() ?? []) {
    if (watchedRoots.has(root)) continue;
    watchedRoots.add(root);
    innerObserver.observe(root, { childList: true, subtree: true });
    watchForEditing(root);
    root.addEventListener("scroll", queueScan, { capture: true, passive: true });
    // A press in a frame never reaches this window; one in a shadow root does.
    if ("defaultView" in root && root.defaultView) watchPresses(root.defaultView);
  }
}

// --- Finding text and showing its translation ---

interface Entry {
  target: Target;
  replacement: Replacement;
}

/**
 * `pressed` is the user asking, in manual mode, for what is on screen right now.
 * `only` finishes that request for posts X had to re-render first.
 */
function scan({ pressed = false, only }: { pressed?: boolean; only?: ReadonlySet<HTMLElement> } = {}): void {
  // A single-page app can leave the part of the site that is supported.
  if (!isActive() || !adapter.matches(new URL(location.href))) return;
  const overlay = adapter.display === "overlay";
  if (overlay) renderLayer();
  if (showingOriginal || (settings.translateMode === "manual" && !pressed && !only)) return;
  watchInnerRoots();
  for (const ref of live.keys()) if (!ref.deref()) live.delete(ref);

  const root = adapter.observeRoot() ?? document.body;
  // Must precede findTargets: while X's translation shows, the text we capture is
  // X's own target-language output and the same-language check drops the post.
  // Document-scoped because the immersive viewer renders outside the observed root.
  const native = adapter === xAdapter && settings.overrideNative ? dismissNativeTranslation(document) : [];
  const awaiting = new Set(native.map(({ article }) => article));
  if (awaiting.size > 0) {
    void sourceShown(native).then(() => scan(pressed || only ? { only: awaiting } : {}));
  }

  // Every read comes before the first write, or each target would force a new layout.
  // Documents and mail are private: only what is being read is sent.
  const margin = adapter.isDocument || adapter.isMail || pressed ? 0 : NEAR_MARGIN;
  const isNear = ({ kind, container, body }: Target): boolean =>
    wantsKind(kind) &&
    !awaiting.has(container) &&
    (!only || only.has(container)) &&
    isOnScreen(body, margin) &&
    body.checkVisibility();
  // A frame beside a document holds the document.
  const roots = [document.body, ...(adapter.isDocument ? [] : (adapter.innerRoots?.() ?? []))];
  const regionOf = findRegions(adapter, roots);
  const content = adapter
    .findTargets(root)
    .filter(({ body }) => !adapter.rulesEndAtAccount || regionOf(body) !== "text")
    .map((target): Target => {
      const region = contentRegion(target, regionOf(target.body));
      return region ? { ...target, region } : target;
    });
  const menus = only ? [] : findMenus(adapter, roots, content, (el) => isOnScreen(el, margin), growth(), regionOf);
  const stale = [...outermost(content.filter(isNear)), ...outermost(menus.filter(isNear))].filter((target) => {
    const { container, body } = target;
    const existing = replacements.get(container);
    // Never a block the user is still typing.
    return (!existing || existing.isStale()) && !(overlay && !isLabel(target) && isBeingEdited(body));
  });

  // What the reader sees is packed and sent before what is only nearby.
  const visible = new Set(stale.filter(({ body }) => isOnScreen(body)));
  const ordered = [...visible, ...stale.filter((target) => !visible.has(target))];

  const posts = new Map<HTMLElement, Entry[]>();
  for (const target of ordered) {
    const replacement = replace(target, pressed || only !== undefined);
    if (!replacement) continue;
    const post = target.post ?? target.toggleGroup ?? target.body;
    const entries = posts.get(post);
    if (entries) entries.push({ target, replacement });
    else posts.set(post, [{ target, replacement }]);
  }
  for (const entries of posts.values()) void retranslate(entries);
}

/** Which guard a text needs that the site's own rules found. */
function contentRegion({ kind, body }: Target, region: Region | null): Region | null {
  if (adapter.watchesValues) return region ?? "shop";
  if (region !== "text") return null;
  if (!isProfilePage(adapter) || body.closest(DIALOG)) return "text";
  // What a person shows to everybody. Whether their name is translated is a setting of its own.
  return kind === "name" ? null : "shop";
}

/** How much longer each element is than the site made it, for the translated labels in it. */
function growth(): Map<Node, number> {
  const grown = new Map<Node, number>();
  for (const [ref, shown] of live) {
    const label = isLabel(shown) ? ref.deref() : undefined;
    const by = label?.growth?.() ?? 0;
    if (!label || by === 0) continue;
    for (let node: Node | null = label.body; node; node = node.parentNode) grown.set(node, (grown.get(node) ?? 0) + by);
  }
  return grown;
}

/** Drops targets inside another one: both would hold the same text and undo each other. */
function outermost(targets: readonly Target[]): Target[] {
  const bodies = new Map<Node, Target>();
  const distinct = targets.filter((target) => !bodies.has(target.body) && bodies.set(target.body, target));
  return distinct.filter(({ body }) => {
    for (let node = body.parentNode; node; node = node.parentNode) {
      const outer = bodies.get(node);
      if (outer && !outer.without?.has(body)) return false;
    }
    return true;
  });
}

/** Sets up a target for translation, or returns null when there is nothing to send now. */
function replace(target: Target, insist: boolean): Replacement | null {
  const { container } = target;
  // Anything still translated goes back first, or our own text would be recorded
  // as the original of the rebuilt replacement.
  replacements.get(container)?.revert();
  // Forgotten rather than kept, so text that was an editor is picked up afterwards.
  replacements.delete(container);
  releaseOverlaps(target);
  // A stale entry means the post was expanded or React re-rendered it, so the
  // replacement is rebuilt against the current text nodes. Cached segments make
  // this free for the part that was already translated.
  const replacement =
    adapter.display === "overlay" && !isLabel(target)
      ? createOverlayReplacement(target.body, { ...target, ...valueOptions(target) })
      : createReplacement(container, target.body, {
        toggle: target.toggleable === true,
        menu: isLabel(target),
        ...valueOptions(target),
        ...(adapter.exemption ? { exemption: adapter.exemption } : {}),
        ...(adapter.guardPause ? { guardPause: adapter.guardPause } : {}),
        ...(target.toggleGroup ? { toggleGroup: target.toggleGroup } : {}),
        ...(target.toggleAnchor ? { toggleAnchor: target.toggleAnchor } : {}),
        ...(target.ignore ? { ignore: target.ignore } : {}),
        ...(target.without ? { without: target.without } : {}),
      });
  if (replacement.segments.length === 0) return null;
  const failed = failures.get(container);
  if (!insist && failed?.text === textOf(replacement) && !mayRetry(failed)) return null;
  replacements.set(container, replacement);
  live.set(new WeakRef(replacement), { kind: target.kind, label: isLabel(target), ...(target.readEditable ? { readEditable: true } : {}) });
  return replacement;
}

/** What must stay as it is in a target: a site's own names, and personal values where they may stand. */
function valueOptions({ region }: Target): { verbatim: RegExp[]; isPersonal?: (node: Text) => boolean } {
  const own = adapter.verbatim ? [adapter.verbatim()] : [];
  if (!region) return { verbatim: own };
  const strict = region !== "shop";
  return { verbatim: [...own, ...valuePatterns(strict)], isPersonal: (node) => isPersonal(node, strict) };
}

/**
 * A text can come under another element, as when a badge is put in a label or the app moves to a
 * page with other rules. Its translation goes back first, or it would be taken for the original.
 */
function releaseOverlaps({ body, ...except }: Target): void {
  for (const ref of live.keys()) {
    const label = ref.deref();
    if (!label?.covers?.(body, except)) continue;
    label.revert();
    live.delete(ref);
    replacements.delete(label.body);
  }
}

const textOf = (replacement: Replacement): string => replacement.segments.join("\n");

function wantsKind(kind: TargetKind): boolean {
  switch (kind) {
    case "post":
      return settings.kinds.posts;
    case "bio":
      return settings.kinds.bios;
    case "name":
      return settings.kinds.names;
    case "channel":
      return settings.kinds.channelNames;
    case "hashtag":
      return settings.kinds.hashtags;
    case "menu":
      return settings.kinds.menus;
  }
}

/** Undoes replacements whose kind the user has just switched off. */
function revertUnwantedKinds(): void {
  revertAll(({ kind }) => !wantsKind(kind));
}

function revertAll(isUnwanted: (shown: Shown) => boolean = () => true): void {
  const gone = [...live].filter(([, shown]) => isUnwanted(shown));
  const revert = (): void => {
    for (const [ref] of gone) {
      ref.deref()?.revert();
      live.delete(ref);
    }
  };
  // The newest message stays in sight on the way back too.
  const message = adapter.isChat && gone.map(([ref, { kind, label }]) => (kind === "post" && !label ? ref.deref()?.body : undefined)).find((body) => body?.isConnected);
  if (message) keepAtEnd(message, revert);
  else revert();
}

/** Puts the page back exactly as the site made it, and stops whatever was under way. */
function resetPage(): void {
  forgetRequests();
  revertAll();
  replacements = new WeakMap();
  document.querySelector(`[${CAPTION_ATTR}]`)?.remove();
}

/** Translates the texts of one post, which may be spread over several targets. */
async function retranslate(entries: readonly Entry[]): Promise<void> {
  // Reverted or rebuilt since, by a setting, an edit or the site itself.
  const isCurrent = ({ target, replacement }: Entry): boolean =>
    replacements.get(target.container) === replacement && !replacement.isStale();
  // A name can look like a label, but a person chose it: it must not reach the site's own ones through a shared request.
  const isMenu = entries.every(({ target }) => isLabel(target) && target.kind !== "name");
  const job: Job = {
    texts: entries.flatMap(({ replacement }) => replacement.segments),
    // X annotates post bodies with `lang`, so the source language is known without
    // a detector round trip. No other site states it.
    hint: adapter === xAdapter ? readLangHint(entries[0]!.target) : undefined,
    failures: Math.max(
      ...entries.map(({ target, replacement }) => {
        const failed = failures.get(target.container);
        return failed?.text === textOf(replacement) ? failed.refusals : 0;
      }),
    ),
    isWanted: () => entries.some(isCurrent),
    isVisible: () => entries.some(({ target }) => isOnScreen(target.body)),
    isMenu,
    scope: scopeOf(isMenu),
  };

  // Answered at once when everything is known: a repeated display name is identical
  // everywhere, and a revisited timeline renders without a request or a flicker.
  const known = lookUp(job, settings);
  if (known) return show(entries.filter(isCurrent), entries, known);

  for (const { replacement } of entries) replacement.markPending();
  try {
    const outputs = await translate(job, settings);
    show(entries.filter(isCurrent), entries, outputs);
  } catch (error) {
    // A failed translation leaves the original text visible, which is the correct
    // fallback for a page the user is reading. Forgetting it lets the next sweep, or
    // the next press, try again; waiting longer each time spares a failing engine.
    for (const { target, replacement } of entries) {
      if (replacements.get(target.container) !== replacement) continue;
      replacements.delete(target.container);
      if (!(error instanceof Dropped)) recordFailure(target.container, textOf(replacement), error);
    }
  } finally {
    // Guarantees the pending animation stops on every exit path.
    for (const { replacement } of entries) replacement.clearPending();
  }
}

/** Hands each target its share of the post's outputs. */
function show(current: readonly Entry[], entries: readonly Entry[], outputs: readonly Output[]): void {
  let from = 0;
  for (const entry of entries) {
    const { segments } = entry.replacement;
    const share = outputs.slice(from, (from += segments.length));
    // All null: already in the reader's language, or in one they do not want translated.
    if (!current.includes(entry) || share.every((output) => output === null)) continue;
    const apply = (): void => entry.replacement.apply(share.map((output, index) => output ?? segments[index] ?? ""));
    if (adapter.isChat) keepAtEnd(entry.target.body, apply);
    else apply();
  }
  syncControls();
  // The page may undo it all.
  if (adapter.exemption) queueMicrotask(syncControls);
}

function recordFailure(container: HTMLElement, text: string, error: unknown): void {
  const failed = failures.get(container);
  const { tries, refusals } = failed?.text === text ? failed : { tries: 0, refusals: 0 };
  const overload = isOverload(error);
  failures.set(container, { text, tries: tries + 1, refusals: refusals + (overload ? 0 : 1), overload, at: Date.now() });
}

/** Waits longer each time, then gives up, unless the engine was too busy and has answered since. */
function mayRetry({ tries, overload, at }: Failure): boolean {
  if (Date.now() < at + retryDelay(tries)) return false;
  return tries < MAX_TRIES || (overload && lastAnswerAt > at);
}

void main();

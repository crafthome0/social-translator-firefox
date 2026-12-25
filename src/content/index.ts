import {
  CAPTION_ATTR,
  createReplacement,
  ORIGINAL_TITLE,
  setCodeEnabled,
  setHashtagsEnabled,
  setToggleVisible,
  TRANSLATION_TITLE,
  uninstallStyles,
  type Replacement,
} from "./inplace";
import { createBelowReplacement } from "./below";
import { createOverlayReplacement, isOnScreen, renderLayer, setControls } from "./overlay";
import { EDITOR_ATTRIBUTES, isBeingEdited, isEditable } from "./safety";
import { dropWaiting, Dropped, forgetRequests, lookUp, translate, type Job, type Output } from "./translator";
import { discordAdapter } from "./platforms/discord";
import { dismissNativeTranslation, readLangHint, sourceShown, xAdapter } from "./platforms/x";
import { SITE_ADAPTERS } from "./platforms/sites";
import type { PlatformAdapter, Target, TargetKind } from "./platforms/types";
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
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 5 * 60_000;

let adapter: PlatformAdapter;
let settings: Settings;

let replacements = new WeakMap<HTMLElement, Replacement>();
/** The same replacements, listable, so undoing does not depend on finding targets again. */
const live = new Map<WeakRef<Replacement>, TargetKind>();
/** When a text that failed may be sent again, and how often it has failed. */
let failures = new WeakMap<HTMLElement, { text: string; count: number; retryAt: number }>();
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
  // Discord and X keep their button on each post.
  const hasPageToggle = adapter !== discordAdapter && adapter !== xAdapter;
  const translated = [...live.keys()].some((ref) => ref.deref()?.isApplied());
  setControls([
    ...(settings.translateMode === "manual" || showingOriginal
      ? [{ title: TRANSLATION_TITLE, onClick: translatePage }]
      : []),
    ...(hasPageToggle && settings.showToggle && translated
      ? [{ title: ORIGINAL_TITLE, onClick: showOriginalPage }]
      : []),
  ]);
}

function translatePage(): void {
  showingOriginal = false;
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

const observer = new MutationObserver(() => {
  // A block below a message the client has just taken away would be left standing there.
  if (adapter.display === "below") {
    for (const ref of live.keys()) if (ref.deref()?.body.isConnected === false) ref.deref()?.revert();
  }
  queueScan();
});
let observed: HTMLElement | null = null;

function attach(): void {
  const root = adapter.observeRoot();
  if (!root || root === observed) return;
  observer.disconnect();
  observer.observe(root, { childList: true, subtree: true });
  observed = root;
}

// Runs before the user can type, so our text never reaches what they save.
const editingObserver = new MutationObserver((records) => {
  const editors = new Set(records.map(({ target }) => target).filter(isEditable));
  // The overlay has nothing to take out of the page. It only drops what the site's rules
  // no longer cover, such as an article its author has begun to edit.
  const shown = adapter.display === "overlay" ? new Set(adapter.findTargets(document).map(({ body }) => body)) : null;
  for (const ref of live.keys()) {
    const replacement = ref.deref();
    if (!replacement) continue;
    const { body } = replacement;
    // One part of a text can become an editor, not only the whole of it.
    const lost = shown ? !shown.has(body) : isEditable(body) || [...editors].some((editor) => body.contains(editor));
    if (lost) replacement.revert();
  }
  queueScan();
});

function watchForEditing(root: Node): void {
  editingObserver.observe(root, { subtree: true, attributes: true, attributeFilter: EDITOR_ATTRIBUTES });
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
  const { display } = adapter;
  if (display === "overlay") renderLayer();
  // Nothing below an edited message is right any more, even before anything is translated anew.
  if (display === "below") {
    for (const ref of live.keys()) if (ref.deref()?.isApplied() && ref.deref()?.isStale()) ref.deref()?.revert();
  }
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
  // Documents, mail and chats are private: only what is being read is sent.
  const margin = display || pressed ? 0 : NEAR_MARGIN;
  const near = adapter
    .findTargets(root)
    .filter(
      ({ kind, container, body }) =>
        wantsKind(kind) &&
        !awaiting.has(container) &&
        (!only || only.has(container)) &&
        isOnScreen(body, margin) &&
        body.checkVisibility(),
    );
  const stale = outermost(near).filter(({ container, body }) => {
    const existing = replacements.get(container);
    // Never a block the user is still typing.
    return (!existing || existing.isStale()) && !(display === "overlay" && isBeingEdited(body));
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

/** Drops targets inside another one: both would hold the same text and undo each other. */
function outermost(targets: readonly Target[]): Target[] {
  const bodies = new Set<Node>();
  const distinct = targets.filter(({ body }) => !bodies.has(body) && bodies.add(body));
  return distinct.filter(({ body }) => {
    for (let node = body.parentNode; node; node = node.parentNode) if (bodies.has(node)) return false;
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
  // A stale entry means the post was expanded or React re-rendered it, so the
  // replacement is rebuilt against the current text nodes. Cached segments make
  // this free for the part that was already translated.
  const replacement =
    adapter.display === "overlay" ? createOverlayReplacement(target.body, target)
    : adapter.display === "below" ? createBelowReplacement(target.body, target)
    : createReplacement(container, target.body, {
        toggle: target.toggleable === true,
        ...(target.toggleGroup ? { toggleGroup: target.toggleGroup } : {}),
        ...(target.toggleAnchor ? { toggleAnchor: target.toggleAnchor } : {}),
        ...(target.ignore ? { ignore: target.ignore } : {}),
      });
  if (replacement.segments.length === 0) return null;
  const failed = failures.get(container);
  if (!insist && failed?.text === textOf(replacement) && Date.now() < failed.retryAt) return null;
  replacements.set(container, replacement);
  live.set(new WeakRef(replacement), target.kind);
  return replacement;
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
  }
}

/** Undoes replacements whose kind the user has just switched off. */
function revertUnwantedKinds(): void {
  for (const [ref, kind] of live) {
    if (wantsKind(kind)) continue;
    ref.deref()?.revert();
    live.delete(ref);
  }
}

/** Puts the page back exactly as the site made it, and stops whatever was under way. */
function resetPage(): void {
  forgetRequests();
  for (const ref of live.keys()) ref.deref()?.revert();
  live.clear();
  replacements = new WeakMap();
  document.querySelector(`[${CAPTION_ATTR}]`)?.remove();
}

/** Translates the texts of one post, which may be spread over several targets. */
async function retranslate(entries: readonly Entry[]): Promise<void> {
  // Reverted or rebuilt since, by a setting, an edit or the site itself.
  const isCurrent = ({ target, replacement }: Entry): boolean =>
    replacements.get(target.container) === replacement && !replacement.isStale();
  const job: Job = {
    texts: entries.flatMap(({ replacement }) => replacement.segments),
    // X annotates post bodies with `lang`, so the source language is known without
    // a detector round trip. No other site states it.
    hint: adapter === xAdapter ? readLangHint(entries[0]!.target) : undefined,
    failures: Math.max(
      ...entries.map(({ target, replacement }) => {
        const failed = failures.get(target.container);
        return failed?.text === textOf(replacement) ? failed.count : 0;
      }),
    ),
    isWanted: () => entries.some(isCurrent),
    isVisible: () => entries.some(({ target }) => isOnScreen(target.body)),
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
      if (!(error instanceof Dropped)) recordFailure(target.container, textOf(replacement));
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
    entry.replacement.apply(share.map((output, index) => output ?? segments[index] ?? ""));
  }
  syncControls();
}

function recordFailure(container: HTMLElement, text: string): void {
  const last = failures.get(container);
  const count = last?.text === text ? last.count + 1 : 1;
  const delay = Math.min(RETRY_BASE_MS * 2 ** (count - 1), RETRY_MAX_MS);
  failures.set(container, { text, count, retryAt: Date.now() + delay });
}

void main();

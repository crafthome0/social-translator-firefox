import {
  CAPTION_ATTR,
  createReplacement,
  installStyles,
  ORIGINAL_TITLE,
  revertInside,
  setCodeEnabled,
  setHashtagsEnabled,
  setToggleVisible,
  TRANSLATION_TITLE,
  type Replacement,
} from "./inplace";
import { createOverlayReplacement, isOnScreen, renderLayer, setControls } from "./overlay";
import { isBeingEdited } from "./safety";
import { discordAdapter } from "./platforms/discord";
import { dismissNativeTranslation, readLangHint, xAdapter } from "./platforms/x";
import { SITE_ADAPTERS } from "./platforms/sites";
import type { PlatformAdapter, Target, TargetKind } from "./platforms/types";
import { translateBatchInBackground } from "../lib/messages";
import { getCached, primeCache, setCached } from "../lib/cache";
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

let replacements = new WeakMap<HTMLElement, Replacement>();
/** The same replacements, listable, so undoing does not depend on finding targets again. */
const live = new Set<WeakRef<Replacement>>();

/** The user switched the whole page back to its original text. */
let showingOriginal = false;
/** When a text that failed may be sent again, and how often it has failed. */
let failures = new WeakMap<HTMLElement, { text: string; count: number; retryAt: number }>();
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 5 * 60_000;
/** Redraws the page-wide buttons; set once settings are loaded. */
let syncControls = (): void => {};

async function main(): Promise<void> {
  const matched = ADAPTERS.find((candidate) => candidate.matches(new URL(location.href)));
  if (!matched) {
    // Discord opens on /login or /app and moves to a channel without a page load.
    setTimeout(() => void main(), SWEEP_INTERVAL_MS);
    return;
  }
  const adapter: PlatformAdapter = matched;

  installStyles();
  await primeCache();

  let settings = await loadSettings();
  setToggleVisible(settings.showToggle);
  setHashtagsEnabled(settings.kinds.hashtags);
  setCodeEnabled(settings.kinds.codeBlocks);
  const translatePage = (): void => {
    showingOriginal = false;
    void scan(adapter, settings, settings.translateMode === "manual");
    syncControls();
  };
  const showOriginalPage = (): void => {
    showingOriginal = true;
    revertAll();
    syncControls();
  };
  // Discord and X keep their button on each post.
  const hasPageToggle = adapter !== discordAdapter && adapter !== xAdapter;
  syncControls = () => {
    if (!isActive(settings, adapter)) return setControls([]);
    const translated = [...live].some((ref) => ref.deref()?.isApplied());
    setControls([
      ...(settings.translateMode === "manual" || showingOriginal
        ? [{ title: TRANSLATION_TITLE, onClick: translatePage }]
        : []),
      ...(hasPageToggle && settings.showToggle && translated
        ? [{ title: ORIGINAL_TITLE, onClick: showOriginalPage }]
        : []),
    ]);
  };
  syncControls();
  onSettingsChanged((next) => {
    const wasEnabled = isActive(settings, adapter);
    const hashtagsChanged =
      settings.kinds.hashtags !== next.kinds.hashtags ||
      settings.kinds.codeBlocks !== next.kinds.codeBlocks;
    if (settings.translateMode !== next.translateMode) showingOriginal = false;
    // The change may be the fix, such as a corrected key or another engine.
    failures = new WeakMap();
    settings = next;
    setToggleVisible(settings.showToggle);
    setHashtagsEnabled(settings.kinds.hashtags);
    setCodeEnabled(settings.kinds.codeBlocks);
    if (wasEnabled && !isActive(settings, adapter)) {
      showingOriginal = false;
      revertAll();
      syncControls();
      return;
    }
    // Full teardown, not revertKinds: hashtags are text nodes inside a post, so
    // rebuilding in place would record already-swapped tags as the original.
    if (hashtagsChanged) revertAll();
    // Turning a kind off has to undo what is already on screen, not just stop
    // future scans, so the user sees the setting take effect immediately.
    revertKinds(adapter, settings);
    syncControls();
    queueScan();
  });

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
      void scan(adapter, settings);
    }, SCAN_DEBOUNCE_MS);
  }

  const observer = new MutationObserver(queueScan);
  let observed: HTMLElement | null = null;

  const attach = (): void => {
    const root = adapter.observeRoot();
    if (!root || root === observed) return;
    observer.disconnect();
    observer.observe(root, { childList: true, subtree: true });
    observed = root;
  };

  // Runs before the user can type, so our text never reaches what they save.
  new MutationObserver((records) => {
    for (const { target } of records) if (target instanceof Element) revertInside(target);
    queueScan();
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["contenteditable"] });

  if (adapter.display === "overlay") {
    document.addEventListener("scroll", queueScan, { capture: true, passive: true });
  }

  attach();
  queueScan();

  // The SPA swaps the scroller on navigation, and virtualization mutates nodes in
  // place without firing childList events, so re-attach and re-scan on a timer.
  setInterval(() => {
    attach();
    queueScan();
  }, SWEEP_INTERVAL_MS);
}

function isActive(settings: Settings, adapter: PlatformAdapter): boolean {
  return settings.enabled && settings.perSite[adapter.id];
}

/** `pressed` is the user asking, in manual mode, for what is on screen right now. */
async function scan(adapter: PlatformAdapter, settings: Settings, pressed = false): Promise<void> {
  if (!isActive(settings, adapter)) return;
  const overlay = adapter.display === "overlay";
  if (overlay) renderLayer();
  if (showingOriginal || (settings.translateMode === "manual" && !pressed)) return;

  const root = adapter.observeRoot() ?? document.body;
  // Must precede findTargets: while X's translation shows, the text we capture is
  // X's own target-language output and the same-language check drops the post.
  // Document-scoped because the immersive viewer renders outside the observed root.
  if (adapter.id === "x" && settings.overrideNative) dismissNativeTranslation(document);

  for (const ref of live) if (!ref.deref()) live.delete(ref);
  for (const target of adapter.findTargets(root)) {
    if (!wantsKind(target.kind, settings)) continue;

    const existing = replacements.get(target.container);
    if (existing && !existing.isStale()) continue;
    // Documents and chats are long and private: only what is being read is sent,
    // and never a block the user is still typing.
    if ((overlay || pressed) && !isOnScreen(target.body)) continue;
    if (overlay && isBeingEdited(target.body)) continue;

    // Anything still translated goes back first, or our own text would be recorded
    // as the original of the rebuilt replacement.
    existing?.revert();
    // A stale entry means the post was expanded or React re-rendered it, so the
    // replacement is rebuilt against the current text nodes. Cached segments make
    // this free for the part that was already translated.
    const replacement = overlay
      ? createOverlayReplacement(target.body, target)
      : createReplacement(target.container, target.body, {
          toggle: target.toggleable === true,
          ...(target.toggleGroup ? { toggleGroup: target.toggleGroup } : {}),
          ...(target.toggleAnchor ? { toggleAnchor: target.toggleAnchor } : {}),
          ...(target.ignore ? { ignore: target.ignore } : {}),
        });
    if (replacement.segments.length === 0) {
      // Forgotten rather than kept, so text that was an editor is picked up afterwards.
      replacements.delete(target.container);
      continue;
    }
    const failed = failures.get(target.container);
    if (!pressed && failed?.text === replacement.segments.join("\n") && Date.now() < failed.retryAt) continue;
    replacements.set(target.container, replacement);
    live.add(new WeakRef(replacement));
    replacement.markPending();
    void retranslate(adapter, target, replacement, settings);
  }
}

function wantsKind(kind: TargetKind, settings: Settings): boolean {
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
function revertKinds(adapter: PlatformAdapter, settings: Settings): void {
  const root = adapter.observeRoot() ?? document.body;
  for (const target of adapter.findTargets(root)) {
    if (wantsKind(target.kind, settings)) continue;
    const replacement = replacements.get(target.container);
    if (!replacement) continue;
    replacement.revert();
    replacements.delete(target.container);
  }
}

/** Puts the page back exactly as the site made it. */
function revertAll(): void {
  for (const ref of live) ref.deref()?.revert();
  live.clear();
  replacements = new WeakMap();
  document.querySelector(`[${CAPTION_ATTR}]`)?.remove();
}

async function retranslate(
  adapter: PlatformAdapter,
  target: Target,
  replacement: Replacement,
  settings: Settings,
): Promise<void> {
  // Guarantees the pending animation stops on every exit path, including the
  // same-language skips and the failure branch below.
  let applied = false;
  try {
    const segments = [...replacement.segments];

    // X annotates post bodies with `lang`, so the source language is known without
    // a detector round trip. Discord exposes no equivalent, and detection lives in
    // the worker, so it is left undefined there.
    const hint = adapter.id === "x" ? readLangHint(target) : undefined;
    if (hint && shouldSkip(hint, settings)) return;

    // The cache is keyed by target language, and a per-source override can change
    // which target applies. Without a hint that is only known after the reply, so
    // the cache is probed only when the answer cannot depend on the source.
    const probeTarget = hint
      ? targetFor(hint, settings)
      : Object.keys(settings.targetOverrides).length === 0
        ? settings.targetLanguage
        : undefined;
    const cached = segments.map((segment) =>
      probeTarget === undefined ? undefined : readCached(segment, probeTarget, settings),
    );

    // All-cached fast path: keeps a repeated display name identical everywhere and
    // lets a revisited timeline render without touching the rate-limited endpoint.
    if (probeTarget !== undefined && cached.every((value) => value !== undefined)) {
      replacement.apply(cached as string[]);
      applied = true;
      syncControls();
      return;
    }

    // Only the unknown segments are sent; cached ones are spliced back in below.
    const missing = [...segments.entries()].filter(([index]) => cached[index] === undefined);
    const results = await translateBatchInBackground({
      texts: missing.map(([, text]) => text),
      targetLanguage: hint ? targetFor(hint, settings) : settings.targetLanguage,
      preferredProvider: settings.preferredProvider,
      ...(hint ? { sourceLanguage: hint } : {}),
    });

    // Without a hint the source language is only known once the worker replies, so
    // same-language content is dropped here rather than before the request.
    if (results.length > 0 && results.every((r) => shouldSkip(r.sourceLanguage, settings))) return;

    const translations = [...cached];
    for (const [slot, [index, original]] of missing.entries()) {
      const result = results[slot];
      if (!result) continue;
      if (shouldSkip(result.sourceLanguage, settings)) {
        translations[index] = original;
        continue;
      }
      translations[index] = result.translated;
      // Keyed by the provider that actually produced it, not the preferred one:
      // a fallback result must not masquerade as the chosen engine's output.
      setCached(original, targetFor(result.sourceLanguage, settings), result.provider, result.translated);
    }

    // Reverted or rebuilt while the request was in flight.
    if (replacements.get(target.container) !== replacement) return;
    replacement.apply(translations.map((value, index) => value ?? segments[index] ?? ""));
    applied = true;
    syncControls();
  } catch {
    // A failed translation leaves the original text visible, which is the correct
    // fallback for a page the user is reading. Forgetting it lets the next sweep, or
    // the next press, try again; waiting longer each time spares a failing engine.
    if (replacements.get(target.container) !== replacement) return;
    replacements.delete(target.container);
    const text = replacement.segments.join("\n");
    const last = failures.get(target.container);
    const count = last?.text === text ? last.count + 1 : 1;
    const delay = Math.min(RETRY_BASE_MS * 2 ** (count - 1), RETRY_MAX_MS);
    failures.set(target.container, { text, count, retryAt: Date.now() + delay });
  } finally {
    if (!applied) replacement.clearPending();
  }
}

/**
 * Cache lookup across the providers that could legitimately have produced this
 * text under the current setting.
 *
 * Entries are keyed by the engine that actually translated them, and the worker
 * falls back to the free endpoint when Google Cloud fails. Probing the preferred
 * provider alone would miss those entries and re-request every sweep.
 */
function readCached(segment: string, target: string, settings: Settings): string | undefined {
  for (const provider of providerChain(settings)) {
    const hit = getCached(segment, target, provider);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Preferred engine first, then the fallback the worker would actually use. */
function providerChain(settings: Settings): string[] {
  return settings.preferredProvider === "google-free"
    ? ["google-free"]
    : [settings.preferredProvider, "google-free"];
}

/** The language this source should be rendered in, honouring per-source overrides. */
function targetFor(sourceLanguage: string, settings: Settings): string {
  return settings.targetOverrides[baseTag(sourceLanguage)] ?? settings.targetLanguage;
}

function shouldSkip(sourceLanguage: string, settings: Settings): boolean {
  const base = baseTag(sourceLanguage);
  if (settings.skipLanguages.some((skip) => baseTag(skip) === base)) return true;
  // A non-empty allowlist means only those languages are translated.
  const allowed = settings.sourceLanguages;
  if (allowed.length > 0 && !allowed.some((lang) => baseTag(lang) === base)) return true;
  // Translating into the language it is already in is a no-op.
  return base === baseTag(targetFor(sourceLanguage, settings));
}

/** `zh-Hant` and `zh` are the same language for skip purposes. */
function baseTag(tag: string): string {
  return tag.split("-")[0] ?? tag;
}

void main();

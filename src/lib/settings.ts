import { ext } from "./browser";
import { DEFAULT_PER_SITE, SITE_IDS, type SiteId } from "./sites";
import { effortSettingOr, type EffortSetting } from "./translate/effort";
import { setCacheScope } from "./translate/scope";
import { isProviderId, type ProviderId } from "./translate/types";

/** Auto translates new text by itself; manual waits for the user to press translate. */
export type TranslateMode = "auto" | "manual";

export const TRANSLATE_MODES: readonly TranslateMode[] = ["auto", "manual"];

export function isTranslateMode(value: unknown): value is TranslateMode {
  return value === "auto" || value === "manual";
}

/** Which categories of text to translate. Off by default where it is intrusive. */
export interface ContentKinds {
  /** Post and message bodies. */
  posts: boolean;
  /** Profile bios, location, and link-card descriptions. */
  bios: boolean;
  /** Display names — the author name on posts, profile header, and member lists. */
  names: boolean;
  /** Discord channel, thread, and category names in the sidebar. */
  channelNames: boolean;
  /** Hashtag labels. The `#` and the link target are always left as they are. */
  hashtags: boolean;
  /** Menus, tabs, buttons, and other interface labels. */
  menus: boolean;
  /**
   * Text inside code blocks. Off by default because real code must stay verbatim,
   * but chat users routinely use a code block purely to box ordinary prose.
   */
  codeBlocks: boolean;
}

export interface Settings {
  enabled: boolean;
  /** BCP 47 tag to translate into. */
  targetLanguage: string;
  /** Languages left untranslated (usually the user's own). */
  skipLanguages: string[];
  /** Auto-translate, or translate only when the user presses the button. */
  translateMode: TranslateMode;
  /** The one provider used; a failure is reported, never silently sent elsewhere. */
  preferredProvider: ProviderId;
  /**
   * Legacy field from when the Google key lived in sync settings. Never populated:
   * keys live in storage.local (secrets.ts). Optional so content code that still
   * reads it compiles and sends nothing.
   */
  googleApiKey?: never;
  /** Base URL for the OpenAI-compatible engine, e.g. https://api.openai.com/v1. */
  openaiBaseUrl: string;
  /** Model name for the OpenAI-compatible engine. */
  openaiModel: string;
  /** Reasoning effort for the OpenAI-compatible engine; empty omits the field. */
  openaiReasoningEffort: EffortSetting;
  /** Model name for the ChatGPT Codex engine. */
  codexModel: string;
  /** Reasoning effort for the ChatGPT Codex engine; empty omits the field. */
  codexReasoningEffort: EffortSetting;
  perSite: Record<SiteId, boolean>;
  kinds: ContentKinds;
  /** Show an original/translation toggle under translated text. */
  showToggle: boolean;
  /**
   * Replace the site's own translation with ours. X auto-translates some posts
   * itself; its output is already in the target language, so the same-language
   * check skipped them and the user got X's wording with no way to reach ours.
   */
  overrideNative: boolean;
  /**
   * Which source languages to translate. Empty means every language except the
   * ones in `skipLanguages` — the "auto" behaviour.
   */
  sourceLanguages: string[];
  /**
   * Per-source-language target overrides, e.g. `{ ja: "en" }` to read Japanese in
   * English while everything else uses `targetLanguage`.
   */
  targetOverrides: Record<string, string>;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  targetLanguage: "ko",
  skipLanguages: ["ko"],
  translateMode: "auto",
  preferredProvider: "google-free",
  openaiBaseUrl: "",
  openaiModel: "",
  openaiReasoningEffort: "",
  // First model in openai/codex's public models.json (priority 1); editable in the popup.
  codexModel: "gpt-6.3-astra",
  codexReasoningEffort: "",
  perSite: DEFAULT_PER_SITE,
  // Names default off: a translated display name makes an account harder to
  // recognise and to search for, so opting in is the safer default.
  kinds: {
    posts: true,
    bios: true,
    names: false,
    channelNames: true,
    hashtags: true,
    menus: true,
    codeBlocks: false,
  },
  showToggle: true,
  overrideNative: true,
  // Empty = auto: translate anything that is not the user's own language.
  sourceLanguages: [],
  targetOverrides: {},
};

const KEY = "settings";

export async function loadSettings(): Promise<Settings> {
  const stored = await ext().storage.sync.get(KEY);
  return merge(stored[KEY]);
}

export type SettingsPatch = Partial<Settings> | ((current: Settings) => Partial<Settings>);

let saveQueue: Promise<unknown> = Promise.resolve();

/**
 * Saves are serialized: a read-modify-write that overlaps another save would
 * otherwise write back a stale snapshot and drop the other change.
 */
export function saveSettings(patch: SettingsPatch): Promise<Settings> {
  const run = saveQueue.then(async () => {
    const current = await loadSettings();
    const resolved = typeof patch === "function" ? patch(current) : patch;
    const next = merge({ ...current, ...resolved });
    await ext().storage.sync.set({ [KEY]: next });
    return next;
  });
  saveQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function onSettingsChanged(listener: (settings: Settings) => void): void {
  ext().storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    const change = changes[KEY];
    if (!change) return;
    listener(merge(change.newValue));
  });
}

/**
 * Builds an explicit Settings object from stored data. Unknown fields (including
 * the legacy `googleApiKey`) are dropped so secrets never reach content scripts,
 * and new sites/kinds fall back to their defaults.
 */
function merge(value: unknown): Settings {
  const stored = isRecord(value) ? value : {};
  const next: Settings = {
    enabled: boolOr(stored.enabled, DEFAULT_SETTINGS.enabled),
    targetLanguage: stringOr(stored.targetLanguage, DEFAULT_SETTINGS.targetLanguage),
    skipLanguages: stringArrayOr(stored.skipLanguages, DEFAULT_SETTINGS.skipLanguages),
    translateMode: isTranslateMode(stored.translateMode)
      ? stored.translateMode
      : DEFAULT_SETTINGS.translateMode,
    preferredProvider: isProviderId(stored.preferredProvider)
      ? stored.preferredProvider
      : DEFAULT_SETTINGS.preferredProvider,
    openaiBaseUrl: stringOr(stored.openaiBaseUrl, DEFAULT_SETTINGS.openaiBaseUrl),
    openaiModel: stringOr(stored.openaiModel, DEFAULT_SETTINGS.openaiModel),
    openaiReasoningEffort: effortSettingOr(stored.openaiReasoningEffort),
    codexModel: stringOr(stored.codexModel, DEFAULT_SETTINGS.codexModel),
    codexReasoningEffort: effortSettingOr(stored.codexReasoningEffort),
    perSite: mergePerSite(stored.perSite),
    kinds: mergeKinds(stored.kinds),
    showToggle: boolOr(stored.showToggle, DEFAULT_SETTINGS.showToggle),
    overrideNative: boolOr(stored.overrideNative, DEFAULT_SETTINGS.overrideNative),
    sourceLanguages: stringArrayOr(stored.sourceLanguages, DEFAULT_SETTINGS.sourceLanguages),
    targetOverrides: stringRecordOr(stored.targetOverrides, DEFAULT_SETTINGS.targetOverrides),
  };
  setCacheScope({
    preferredProvider: next.preferredProvider,
    openaiBaseUrl: next.openaiBaseUrl,
    openaiModel: next.openaiModel,
    openaiReasoningEffort: next.openaiReasoningEffort,
    codexModel: next.codexModel,
    codexReasoningEffort: next.codexReasoningEffort,
  });
  return next;
}

function mergePerSite(value: unknown): Record<SiteId, boolean> {
  const stored = isRecord(value) ? value : {};
  const next = { ...DEFAULT_PER_SITE };
  for (const id of SITE_IDS) {
    const entry = stored[id];
    if (typeof entry === "boolean") next[id] = entry;
  }
  return next;
}

function mergeKinds(value: unknown): ContentKinds {
  const stored = isRecord(value) ? value : {};
  const defaults = DEFAULT_SETTINGS.kinds;
  return {
    posts: boolOr(stored.posts, defaults.posts),
    bios: boolOr(stored.bios, defaults.bios),
    names: boolOr(stored.names, defaults.names),
    channelNames: boolOr(stored.channelNames, defaults.channelNames),
    hashtags: boolOr(stored.hashtags, defaults.hashtags),
    menus: boolOr(stored.menus, defaults.menus),
    codeBlocks: boolOr(stored.codeBlocks, defaults.codeBlocks),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function stringArrayOr(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) && value.every((item): item is string => typeof item === "string")
    ? [...value]
    : [...fallback];
}

function stringRecordOr(value: unknown, fallback: Record<string, string>): Record<string, string> {
  if (!isRecord(value)) return { ...fallback };
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

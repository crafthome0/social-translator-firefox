import { ext } from "../lib/browser";
import { clearCache, pruneCache, readCacheStats } from "../lib/cache";
import {
  codexLoginStart,
  codexLogout,
  codexModels as fetchCodexModels,
  codexStatus,
  openAiModels,
  translationError,
  type TranslationErrorInfo,
} from "../lib/messages";
import { loadSecrets, saveSecrets } from "../lib/secrets";
import { isTranslateMode, loadSettings, onSettingsChanged, saveSettings, type Settings } from "../lib/settings";
import { SITES, type SiteId } from "../lib/sites";
import { CODEX_ORIGINS, type CodexStatus } from "../lib/translate/codex-auth";
import { originOf, originPattern } from "../lib/translate/endpoint";
import {
  isReasoningEffort,
  REASONING_EFFORTS,
  type EffortSetting,
  type ReasoningEffort,
} from "../lib/translate/effort";
import type { OpenAiModelInfo } from "../lib/translate/openai-compatible";
import type { ProviderId } from "../lib/translate/types";

/** Languages offered by the translation settings popup. */
const LANGUAGES: readonly [code: string, label: string][] = [
  ["ko", "한국어"], ["en", "English"], ["ja", "日本語"], ["zh", "中文 (简体)"],
  ["zh-Hant", "中文 (繁體)"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"],
  ["pt", "Português"], ["ru", "Русский"], ["it", "Italiano"], ["nl", "Nederlands"],
  ["pl", "Polski"], ["tr", "Türkçe"], ["vi", "Tiếng Việt"], ["th", "ไทย"],
  ["id", "Bahasa Indonesia"], ["hi", "हिन्दी"], ["ar", "العربية"], ["he", "עברית"],
  ["uk", "Українська"], ["cs", "Čeština"], ["sv", "Svenska"], ["da", "Dansk"],
  ["fi", "Suomi"], ["no", "Norsk"], ["el", "Ελληνικά"], ["ro", "Română"],
  ["hu", "Magyar"], ["bg", "Български"], ["hr", "Hrvatski"], ["sk", "Slovenčina"],
  ["sl", "Slovenščina"], ["lt", "Lietuvių"], ["bn", "বাংলা"], ["ta", "தமிழ்"],
  ["te", "తెలుగు"], ["kn", "ಕನ್ನಡ"], ["mr", "मराठी"],
];

/**
 * Each service's own mark, unmodified, from the address beside it. X's and Weixin's
 * logos come in one colour that vanishes on a dark or light popup, so those two are
 * the app icons from the App Store.
 */
const LOGOS: Record<SiteId, string> = {
  // https://discord.com/branding
  discord: "logos/discord.svg",
  // https://apps.apple.com/us/app/x/id333903271
  x: "logos/x.png",
  // https://www.douyin.com/favicon.ico
  douyin: "logos/douyin.ico",
  // https://www.rednote.com/ (its favicon)
  xiaohongshu: "logos/xiaohongshu.ico",
  // https://www.bilibili.com/favicon.ico
  bilibili: "logos/bilibili.ico",
  // https://mat1.gtimg.com/qqcdn/qqindex2021/favicon.ico
  qqnews: "logos/qqnews.png",
  // https://www.toutiao.com/ (its favicon)
  toutiao: "logos/toutiao.ico",
  // https://weibo.com/favicon.ico
  weibo: "logos/weibo.ico",
  // https://tieba.baidu.com/favicon.ico
  tieba: "logos/tieba.ico",
  // https://telegra.ph/favicon.ico
  telegraph: "logos/telegraph.ico",
  // https://telegram.org/img/t_logo.svg
  telegram: "logos/telegram.svg",
  // https://apps.apple.com/cn/app/id414478124
  weixin: "logos/weixin.png",
  // https://imgs2.imgsmail.ru/static/logo/rebranding/logo_favicon.png
  mailru: "logos/mailru.png",
  // https://vk.ru/images/mobile/icons/vk_logo_color_32_2x.png
  vk: "logos/vk.png",
  // https://docs.idqqimg.com/tim/docs/desktop/favicon.ico
  tencentdocs: "logos/tencentdocs.ico",
  // https://www.notion.com/front-static/shared/logos/block-sticker-v3.svg
  notion: "logos/notion.svg",
  // https://www.nicovideo.jp/favicon.ico
  niconico: "logos/niconico.ico",
  // https://www.yahoo.co.jp/favicon.ico
  yahoojapan: "logos/yahoojapan.ico",
  // https://www.zhihu.com/favicon.ico
  zhihu: "logos/zhihu.ico",
  // https://www.taobao.com/favicon.ico (redirects to gw.alicdn.com)
  taobao: "logos/taobao.ico",
  // https://www.jd.com/favicon.ico
  jd: "logos/jd.ico",
  // https://dzen.ru/favicon.ico
  dzen: "logos/dzen.ico",
  // https://vc.ru/assets/favicon.ico
  vcru: "logos/vcru.ico",
  // https://github.com/favicon.ico
  github: "logos/github.ico",
};

/** Popup site groups, in the order shown. */
const SITE_GROUPS: readonly [country: string, ids: readonly SiteId[]][] = [
  ["국제", ["discord", "x", "notion", "github", "telegram", "telegraph"]],
  [
    "중국",
    [
      "douyin",
      "xiaohongshu",
      "bilibili",
      "qqnews",
      "toutiao",
      "weibo",
      "tieba",
      "weixin",
      "tencentdocs",
      "zhihu",
      "taobao",
      "jd",
    ],
  ],
  ["일본", ["niconico", "yahoojapan"]],
  ["러시아", ["mailru", "vk", "dzen", "vcru"]],
];

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing element #${id}`);
  return found as T;
}

const enabled = el<HTMLInputElement>("enabled");
const target = el<HTMLSelectElement>("target");
const translateMode = el<HTMLSelectElement>("translate-mode");
const provider = el<HTMLSelectElement>("provider");
const googleApiKey = el<HTMLInputElement>("google-api-key");
const openaiBaseUrl = el<HTMLInputElement>("openai-base-url");
const openaiApiKey = el<HTMLInputElement>("openai-api-key");
const openaiModel = el<HTMLInputElement>("openai-model");
const openaiModelPickRow = el<HTMLDivElement>("openai-model-pick-row");
const openaiModelPick = el<HTMLSelectElement>("openai-model-pick");
const openaiModelLabel = el<HTMLSpanElement>("openai-model-label");
const openaiModelRow = el<HTMLDivElement>("openai-model-row");
const openaiModelError = el<HTMLParagraphElement>("openai-model-error");
const openaiEffort = el<HTMLSelectElement>("openai-effort");
const openaiEffortError = el<HTMLParagraphElement>("openai-effort-error");
const openaiModelList = el<HTMLDataListElement>("openai-model-list");
const openaiPermission = el<HTMLParagraphElement>("openai-permission");
const openaiModelsLoad = el<HTMLButtonElement>("openai-models-load");
const openWindow = el<HTMLButtonElement>("open-window");
const codexModel = el<HTMLInputElement>("codex-model");
const codexModelPickRow = el<HTMLDivElement>("codex-model-pick-row");
const codexModelPick = el<HTMLSelectElement>("codex-model-pick");
const codexModelLabel = el<HTMLSpanElement>("codex-model-label");
const codexModelRow = el<HTMLDivElement>("codex-model-row");
const codexModelsLoad = el<HTMLButtonElement>("codex-models-load");
const codexModelError = el<HTMLParagraphElement>("codex-model-error");
const codexEffort = el<HTMLSelectElement>("codex-effort");
const codexEffortError = el<HTMLParagraphElement>("codex-effort-error");
const codexStatusText = el<HTMLParagraphElement>("codex-status");
const codexLogin = el<HTMLButtonElement>("codex-login");
const codexLogoutButton = el<HTMLButtonElement>("codex-logout");
const codexPending = el<HTMLParagraphElement>("codex-pending");
const codexOpen = el<HTMLButtonElement>("codex-open");
const kindPosts = el<HTMLInputElement>("kind-posts");
const kindBios = el<HTMLInputElement>("kind-bios");
const kindNames = el<HTMLInputElement>("kind-names");
const kindChannels = el<HTMLInputElement>("kind-channels");
const kindHashtags = el<HTMLInputElement>("kind-hashtags");
const kindMenus = el<HTMLInputElement>("kind-menus");
const kindCode = el<HTMLInputElement>("kind-code");
const kindsOn = el<HTMLButtonElement>("kinds-on");
const kindsOff = el<HTMLButtonElement>("kinds-off");
const showToggle = el<HTMLInputElement>("show-toggle");
const overrideNative = el<HTMLInputElement>("override-native");
const sourceAuto = el<HTMLInputElement>("source-auto");
const sourceList = el<HTMLDivElement>("source-list");
const siteList = el<HTMLDivElement>("site-list");
const sitesOn = el<HTMLButtonElement>("sites-on");
const sitesOff = el<HTMLButtonElement>("sites-off");
const clearCacheButton = el<HTMLButtonElement>("clear-cache");
const pruneCacheButton = el<HTMLButtonElement>("prune-cache");
const cacheInfo = el<HTMLParagraphElement>("cache-info");
const status = el<HTMLParagraphElement>("status");

const version = ext().runtime.getManifest?.().version;
if (version) el("version").textContent = `v${version}`;

for (const [code, label] of LANGUAGES) {
  const option = document.createElement("option");
  option.value = code;
  option.textContent = `${label} (${code})`;
  target.append(option);
}

const settings = await loadSettings();
let appliedSourceKey = JSON.stringify([settings.sourceLanguages, settings.targetOverrides]);
let appliedEnabled = settings.enabled;
let appliedTargetLanguage = settings.targetLanguage;
let appliedTranslateMode = settings.translateMode;
let appliedProvider = settings.preferredProvider;
let appliedPerSiteKey = JSON.stringify(settings.perSite);
let appliedOpenAiEffort = settings.openaiReasoningEffort;
let appliedCodexEffort = settings.codexReasoningEffort;
const secrets = await loadSecrets();
const savedOpenAiOrigin = originOf(settings.openaiBaseUrl);
enabled.checked = settings.enabled;
target.value = settings.targetLanguage;
translateMode.value = settings.translateMode;
provider.value = settings.preferredProvider;
googleApiKey.value = secrets.googleApiKey;
openaiBaseUrl.value = settings.openaiBaseUrl;
openaiApiKey.value =
  secrets.openaiApiKey && savedOpenAiOrigin !== null && secrets.openaiApiKeyOrigin === savedOpenAiOrigin
    ? secrets.openaiApiKey
    : "";
openaiModel.value = settings.openaiModel;
codexModel.value = settings.codexModel;
fillEffortSelect(openaiEffort, REASONING_EFFORTS, settings.openaiReasoningEffort);
fillEffortSelect(codexEffort, REASONING_EFFORTS, settings.codexReasoningEffort);
kindPosts.checked = settings.kinds.posts;
kindBios.checked = settings.kinds.bios;
kindNames.checked = settings.kinds.names;
kindChannels.checked = settings.kinds.channelNames;
kindHashtags.checked = settings.kinds.hashtags;
kindMenus.checked = settings.kinds.menus;
kindCode.checked = settings.kinds.codeBlocks;
showToggle.checked = settings.showToggle;
overrideNative.checked = settings.overrideNative;
sourceAuto.checked = settings.sourceLanguages.length === 0;
let codexVerifyUrl = "";
let pendingOpenAiKey = "";
let openaiKeyDirty = false;
let modelsRequest = 0;
let openaiModels: OpenAiModelInfo[] = [];
let openaiModelsFailed = false;
let codexModelsRequest = 0;
let codexModels: OpenAiModelInfo[] = [];
let codexModelsFailed = false;
let codexModelsError = "";
let codexModelsLoading = false;
let codexLoggedIn = false;
let codexWasLoggedIn = false;
let lastError: TranslationErrorInfo | null = null;
const openaiBaseUrlSync = syncedInput(openaiBaseUrl, "openaiBaseUrl", refreshOpenAiBaseUrl);
const openaiModelSync = syncedInput(openaiModel, "openaiModel", refreshOpenAiModelUi);
const codexModelSync = syncedInput(codexModel, "codexModel", renderCodexModelPick);
const syncedInputs = [openaiBaseUrlSync, openaiModelSync, codexModelSync];
/** Fields with typing not stored yet, each with the timer of its latest edit. */
const debouncingInputs = new Map<HTMLInputElement, ReturnType<typeof setTimeout>>();

buildSourceRows();
buildSiteRows();
await restoreSections();
syncSourceUi();
syncProviderUi();
onSettingsChanged((next) => {
  applyKindSettings(next);
  let providerChanged = false;
  if (next.enabled !== appliedEnabled) {
    appliedEnabled = next.enabled;
    enabled.checked = next.enabled;
  }
  if (next.targetLanguage !== appliedTargetLanguage) {
    appliedTargetLanguage = next.targetLanguage;
    target.value = next.targetLanguage;
  }
  if (next.translateMode !== appliedTranslateMode) {
    appliedTranslateMode = next.translateMode;
    translateMode.value = next.translateMode;
  }
  if (next.preferredProvider !== appliedProvider) {
    appliedProvider = next.preferredProvider;
    if (provider.value !== next.preferredProvider) {
      provider.value = next.preferredProvider;
      providerChanged = true;
    }
  }
  const perSiteKey = JSON.stringify(next.perSite);
  if (perSiteKey !== appliedPerSiteKey) {
    appliedPerSiteKey = perSiteKey;
    applyPerSiteSettings(next);
  }
  applyOpenAiSettings(next, !providerChanged);
  applyCodexSettings(next);
  if (providerChanged) syncProviderUi();
  const sourceKey = JSON.stringify([next.sourceLanguages, next.targetOverrides]);
  if (sourceKey === appliedSourceKey) return;
  appliedSourceKey = sourceKey;
  applySourceSettings(next);
});
void refreshTranslationError();

/**
 * One row per language: a checkbox choosing whether to translate it, and a select
 * choosing what to render it in. The select's empty value means "use the global
 * target", so a user who only wants a subset translated never has to touch it.
 */
function buildSourceRows(): void {
  for (const [code, label] of LANGUAGES) {
    const row = document.createElement("label");
    row.className = "lang-row";

    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.lang = code;
    box.checked = settings.sourceLanguages.includes(code);

    const name = document.createElement("span");
    name.textContent = label;

    const into = document.createElement("select");
    into.dataset.into = code;
    const inherit = document.createElement("option");
    inherit.value = "";
    inherit.textContent = "기본";
    into.append(inherit);
    for (const [tCode, tLabel] of LANGUAGES) {
      const option = document.createElement("option");
      option.value = tCode;
      option.textContent = tLabel;
      into.append(option);
    }
    into.value = settings.targetOverrides[code] ?? "";

    box.addEventListener("change", () => {
      const checked = box.checked;
      void saveSettings((current) => {
        const languages = new Set(current.sourceLanguages);
        if (checked) languages.add(code);
        else languages.delete(code);
        return {
          sourceLanguages: LANGUAGES.map(([language]) => language).filter((language) => languages.has(language)),
        };
      });
    });
    into.addEventListener("change", () => {
      const value = into.value;
      void saveSettings((current) => {
        const targetOverrides = { ...current.targetOverrides };
        if (value) targetOverrides[code] = value;
        else delete targetOverrides[code];
        return { targetOverrides };
      });
    });
    row.append(box, name, into);
    sourceList.append(row);
  }
}

function buildSiteRows(): void {
  const sites = new Map(SITES.map((site) => [site.id, site]));
  for (const [country, ids] of SITE_GROUPS) {
    const group = document.createElement("div");
    group.className = "site-group";
    const heading = document.createElement("h2");
    heading.className = "site-country";
    heading.textContent = country;
    group.append(heading);
    for (const id of ids) {
      const site = sites.get(id);
      if (!site) continue;
      const row = document.createElement("label");
      const logo = document.createElement("img");
      logo.src = LOGOS[site.id];
      logo.alt = "";
      const name = document.createElement("span");
      name.textContent = site.label;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.dataset.site = site.id;
      box.checked = settings.perSite[site.id];
      box.addEventListener("change", () => {
        const checked = box.checked;
        void saveSettings((current) => ({ perSite: { ...current.perSite, [site.id]: checked } }));
      });
      row.append(logo, name, box);
      group.append(row);
    }
    siteList.append(group);
  }
}

for (const [button, on] of [[sitesOn, true], [sitesOff, false]] as const) {
  button.addEventListener("click", () => {
    for (const box of siteList.querySelectorAll<HTMLInputElement>("input[data-site]")) box.checked = on;
    // One save for all sites; the functional patch keeps concurrent edits intact.
    void saveSettings((current) => {
      const perSite = { ...current.perSite };
      for (const site of SITES) perSite[site.id] = on;
      return { perSite };
    });
  });
}

/** Folds the sections the user left folded, and remembers each change on this device. */
async function restoreSections(): Promise<void> {
  const KEY = "foldedSections";
  const stored: unknown = (await ext().storage.local.get(KEY))[KEY];
  const folded = new Set<unknown>(Array.isArray(stored) ? stored : []);
  for (const button of document.querySelectorAll<HTMLButtonElement>("legend button")) {
    const id = button.getAttribute("aria-controls") ?? "";
    const show = (): void => {
      el(id).hidden = folded.has(id);
      button.setAttribute("aria-expanded", String(!folded.has(id)));
    };
    show();
    button.addEventListener("click", () => {
      if (!folded.delete(id)) folded.add(id);
      show();
      void ext().storage.local.set({ [KEY]: [...folded] });
    });
  }
}

function sourceLanguagesFromUi(): string[] {
  const languages: string[] = [];
  for (const box of sourceList.querySelectorAll<HTMLInputElement>("input[data-lang]")) {
    if (box.checked && box.dataset.lang) languages.push(box.dataset.lang);
  }
  return languages;
}

function applyKindSettings(next: Settings): void {
  kindPosts.checked = next.kinds.posts;
  kindBios.checked = next.kinds.bios;
  kindNames.checked = next.kinds.names;
  kindChannels.checked = next.kinds.channelNames;
  kindHashtags.checked = next.kinds.hashtags;
  kindMenus.checked = next.kinds.menus;
  kindCode.checked = next.kinds.codeBlocks;
  showToggle.checked = next.showToggle;
  overrideNative.checked = next.overrideNative;
}

function applySourceSettings(next: Settings): void {
  sourceAuto.checked = next.sourceLanguages.length === 0;
  for (const box of sourceList.querySelectorAll<HTMLInputElement>("input[data-lang]")) {
    const code = box.dataset.lang;
    box.checked = code !== undefined && next.sourceLanguages.includes(code);
  }
  for (const into of sourceList.querySelectorAll<HTMLSelectElement>("select[data-into]")) {
    const code = into.dataset.into;
    into.value = code ? (next.targetOverrides[code] ?? "") : "";
  }
  syncSourceUi();
}

function applyPerSiteSettings(next: Settings): void {
  for (const box of siteList.querySelectorAll<HTMLInputElement>("input[data-site]")) {
    const id = box.dataset.site as SiteId | undefined;
    if (id) box.checked = next.perSite[id];
  }
}

/** A text field kept in step with storage without disturbing the user's typing. */
interface SyncedInput {
  input: HTMLInputElement;
  key: "openaiBaseUrl" | "openaiModel" | "codexModel";
  /** Updates what depends on the field after a remote value replaced it. */
  refresh: () => void;
  /** Last value storage reported. */
  stored: string;
  /** Stored value the field's current text started from. */
  base: string;
  /** Remote value held back until the user is done with the field. */
  pending: string | undefined;
  /** Values this popup saved whose change notification has not arrived yet, oldest first. */
  ownSaves: string[];
}

function syncedInput(input: HTMLInputElement, key: SyncedInput["key"], refresh: () => void): SyncedInput {
  return { input, key, refresh, stored: settings[key], base: settings[key], pending: undefined, ownSaves: [] };
}

function isInputEditing(input: HTMLInputElement): boolean {
  return (document.hasFocus() && document.activeElement === input) || debouncingInputs.has(input);
}

/** Takes a stored value into the field; true when the field's text changed. */
function applySyncedInput(state: SyncedInput, value: string): boolean {
  const { input } = state;
  const own = state.ownSaves.indexOf(value);
  const changed = value !== state.stored;
  state.stored = value;
  if (own >= 0) {
    state.ownSaves.splice(0, own + 1);
    state.base = value;
    // A newer save of ours, or the end of the debounce, settles the field.
    if (state.ownSaves.length > 0 || debouncingInputs.has(input)) return false;
  }
  // Another setting was saved; this field's held-back value still stands.
  if (own < 0 && !changed) return false;
  // Saves are trimmed, so spaces around the text are no difference.
  if (value === input.value.trim()) {
    state.base = value;
    state.pending = undefined;
    return false;
  }
  if (isInputEditing(input)) {
    // An own echo is only older typing; a remote value back at the base is an undone change.
    if (own < 0) state.pending = value === state.base ? undefined : value;
    return false;
  }
  if (own >= 0) {
    // A remote value took the field while our save was under way; store what is shown.
    void saveSyncedInput(state);
    return false;
  }
  state.base = value;
  state.pending = undefined;
  input.value = value;
  return true;
}

/** The user set the field, which outranks every stored value seen so far. */
function markUserEdit(state: SyncedInput): void {
  state.base = state.stored;
  state.pending = undefined;
}

async function saveSyncedInput(state: SyncedInput): Promise<void> {
  const { key, ownSaves } = state;
  const value = state.input.value.trim();
  const forget = (): void => {
    const index = ownSaves.lastIndexOf(value);
    if (index >= 0) ownSaves.splice(index, 1);
  };
  ownSaves.push(value);
  try {
    await saveSettings((current) => {
      // Storage reports no change for an equal value, so no echo would come.
      if (current[key] === value) forget();
      return { ...current, [key]: value };
    });
  } catch (error) {
    forget();
    throw error;
  }
}

function refreshOpenAiBaseUrl(refreshModels = true): void {
  renderTranslationErrors();
  if (refreshModels && provider.value === "openai-compatible") {
    void refreshOpenAiPermission();
    void refreshOpenAiModels();
  }
}

function refreshOpenAiModelUi(): void {
  syncOpenAiEffortOptions();
  renderOpenAiModelPick();
}

/** Puts the held-back remote value in the field, dropping unsaved typing; false when there is none. */
function adoptPendingRemote(state: SyncedInput): boolean {
  const { input, pending } = state;
  if (pending === undefined) return false;
  cancelDebounce(input);
  // Our own save may have replaced the remote value in storage meanwhile.
  const overwritten = state.stored !== pending || state.ownSaves.length > 0;
  state.base = pending;
  state.pending = undefined;
  input.value = pending;
  if (overwritten) void saveSyncedInput(state);
  return true;
}

function flushPendingRemote(state: SyncedInput, force = false): void {
  if (!force && isInputEditing(state.input)) return;
  if (adoptPendingRemote(state)) state.refresh();
}

function applyOpenAiSettings(next: Settings, refreshModels = true): void {
  if (applySyncedInput(openaiBaseUrlSync, next.openaiBaseUrl)) refreshOpenAiBaseUrl(refreshModels);
  if (applySyncedInput(openaiModelSync, next.openaiModel)) refreshOpenAiModelUi();
  if (next.openaiReasoningEffort !== appliedOpenAiEffort) {
    appliedOpenAiEffort = next.openaiReasoningEffort;
    fillEffortSelect(openaiEffort, openAiSupportedEfforts() ?? REASONING_EFFORTS, next.openaiReasoningEffort);
    renderTranslationErrors();
  }
}

function applyCodexSettings(next: Settings): void {
  if (applySyncedInput(codexModelSync, next.codexModel)) renderCodexModelPick();
  if (next.codexReasoningEffort !== appliedCodexEffort) {
    appliedCodexEffort = next.codexReasoningEffort;
    fillEffortSelect(codexEffort, codexSupportedEfforts() ?? REASONING_EFFORTS, next.codexReasoningEffort);
    renderTranslationErrors();
  }
}

function syncSourceUi(): void {
  sourceList.hidden = sourceAuto.checked;
}

sourceAuto.addEventListener("change", () => {
  syncSourceUi();
  if (sourceAuto.checked) {
    void saveSettings({ sourceLanguages: [] });
    return;
  }
  const languages = sourceLanguagesFromUi();
  if (languages.length > 0) void saveSettings({ sourceLanguages: languages });
});

async function persist(patch: Partial<Settings>): Promise<void> {
  await saveSettings(patch);
}

function cancelDebounce(input: HTMLInputElement): void {
  clearTimeout(debouncingInputs.get(input));
  debouncingInputs.delete(input);
}

/** `afterSave` runs once the field is free for remote values again, and only if the saved text still stands. */
function debouncedInput(
  input: HTMLInputElement,
  save: () => void | Promise<unknown>,
  afterSave?: () => Promise<unknown>,
): void {
  input.addEventListener("input", () => {
    cancelDebounce(input);
    const timer = setTimeout(() => {
      void (async () => {
        let stands = false;
        try {
          await save();
        } finally {
          // A newer edit or a cancel while saving took over the field.
          if (debouncingInputs.get(input) === timer) {
            debouncingInputs.delete(input);
            const saved = input.value;
            const state = syncedInputs.find((synced) => synced.input === input);
            if (state) flushPendingRemote(state);
            stands = input.value === saved;
          }
        }
        if (stands) await afterSave?.();
      })();
    }, 400);
    debouncingInputs.set(input, timer);
  });
}

for (const state of syncedInputs) {
  state.input.addEventListener("input", () => markUserEdit(state));
  state.input.addEventListener("blur", () => flushPendingRemote(state, true));
}
window.addEventListener("blur", () => {
  for (const state of syncedInputs) flushPendingRemote(state);
});

enabled.addEventListener("change", () => void persist({ enabled: enabled.checked }));
target.addEventListener("change", () => {
  void persist({ targetLanguage: target.value, skipLanguages: [target.value] });
});
translateMode.addEventListener("change", () => {
  if (isTranslateMode(translateMode.value)) void persist({ translateMode: translateMode.value });
});
provider.addEventListener("change", () => {
  void persist({ preferredProvider: provider.value as ProviderId });
  syncProviderUi();
});

// Keys live in the extension vault (secrets.ts), never in sync settings. The
// OpenAI key is tied to the origin it was entered for.
debouncedInput(googleApiKey, () => saveSecrets({ googleApiKey: googleApiKey.value.trim() }));
openaiApiKey.addEventListener("input", () => {
  openaiKeyDirty = true;
});
debouncedInput(openaiApiKey, async () => {
  openaiKeyDirty = false;
  await saveOpenAiKey();
  await refreshOpenAiModels();
});

async function saveOpenAiKey(): Promise<void> {
  const key = openaiApiKey.value.trim();
  if (!key) {
    pendingOpenAiKey = "";
    await saveSecrets({ openaiApiKey: "", openaiApiKeyOrigin: "" });
    return;
  }
  const stored = await loadSecrets();
  const origin = originOf(openaiBaseUrl.value);
  // A key already bound to another origin keeps that binding; only a new or
  // unbound key is tied to the address currently in the field.
  const binding =
    stored.openaiApiKey === key && stored.openaiApiKeyOrigin !== ""
      ? stored.openaiApiKeyOrigin
      : (origin ?? "");
  pendingOpenAiKey = binding === "" ? key : "";
  await saveSecrets({ openaiApiKey: key, openaiApiKeyOrigin: binding });
}

/** Ties a key entered before any address to this one, and shows the key already tied to it. */
async function bindOpenAiKey(baseUrl: string): Promise<void> {
  const origin = originOf(baseUrl);
  const stored = await loadSecrets();
  if (
    origin &&
    stored.openaiApiKey &&
    stored.openaiApiKeyOrigin === "" &&
    stored.openaiApiKey === pendingOpenAiKey
  ) {
    await saveSecrets({ openaiApiKeyOrigin: origin });
    pendingOpenAiKey = "";
  }
  const latest = await loadSecrets();
  if (!openaiApiKey.value && origin && latest.openaiApiKey && latest.openaiApiKeyOrigin === origin) {
    openaiApiKey.value = latest.openaiApiKey;
  }
}
debouncedInput(
  openaiBaseUrl,
  () => saveSyncedInput(openaiBaseUrlSync),
  async () => {
    await bindOpenAiKey(openaiBaseUrl.value.trim());
    await refreshOpenAiPermission();
    await refreshOpenAiModels();
  },
);
openaiBaseUrl.addEventListener("input", renderTranslationErrors);
openaiModel.addEventListener("input", () => {
  syncOpenAiEffortOptions();
  renderOpenAiModelPick();
});
openaiModelPick.addEventListener("change", () => {
  if (!openaiModelPick.value) return;
  openaiModel.value = openaiModelPick.value;
  cancelDebounce(openaiModel);
  markUserEdit(openaiModelSync);
  void saveSyncedInput(openaiModelSync);
  syncOpenAiEffortOptions();
  renderOpenAiModelPick();
});
debouncedInput(openaiModel, () => saveSyncedInput(openaiModelSync));
codexModel.addEventListener("input", () => {
  renderTranslationErrors();
  renderCodexModelPick();
});
codexModelPick.addEventListener("change", () => {
  if (!codexModelPick.value) return;
  codexModel.value = codexModelPick.value;
  cancelDebounce(codexModel);
  markUserEdit(codexModelSync);
  void saveSyncedInput(codexModelSync);
  renderTranslationErrors();
  renderCodexModelPick();
});
debouncedInput(codexModel, () => saveSyncedInput(codexModelSync));
codexModelsLoad.addEventListener("click", () => {
  if (codexModelsLoading) return;
  setCodexModelsLoading(true);
  // Ask inside the click so Firefox and Chrome keep the user gesture active.
  const permission = codexLoggedIn
    ? ext().permissions.request({ origins: [...CODEX_ORIGINS] }).catch(() => false)
    : null;
  void loadCodexModelsOnClick(permission);
});

openaiEffort.addEventListener("change", () => {
  const value: EffortSetting = isReasoningEffort(openaiEffort.value) ? openaiEffort.value : "";
  void persist({ openaiReasoningEffort: value });
  syncOpenAiEffortOptions();
});
codexEffort.addEventListener("change", () => {
  const value: EffortSetting = isReasoningEffort(codexEffort.value) ? codexEffort.value : "";
  void persist({ codexReasoningEffort: value });
  renderTranslationErrors();
});

openaiModelsLoad.addEventListener("click", () => {
  if (adoptPendingRemote(openaiBaseUrlSync)) renderTranslationErrors();
  const baseUrl = openaiBaseUrl.value.trim();
  const pattern = originPattern(baseUrl);
  if (!pattern) return;
  cancelDebounce(openaiBaseUrl);
  // Call request() synchronously inside the click: Firefox and Chrome only show
  // the permission prompt while the user gesture is active.
  const permission = ext().permissions.request({ origins: [pattern] }).catch(() => false);
  // Save without waiting for the answer: the popup may close while the prompt is open.
  const saved = saveSyncedInput(openaiBaseUrlSync);
  void (async () => {
    await Promise.all([permission, saved]);
    if (openaiKeyDirty) {
      openaiKeyDirty = false;
      await saveOpenAiKey();
    }
    await bindOpenAiKey(baseUrl);
    await refreshOpenAiPermission();
    await refreshOpenAiModels(true);
  })();
});

openWindow.addEventListener("click", () => {
  void ext().windows.create({
    url: ext().runtime.getURL("popup.html"),
    type: "popup",
    width: 360,
    height: 760,
  });
});

async function refreshOpenAiPermission(): Promise<void> {
  const pattern = originPattern(openaiBaseUrl.value);
  if (!pattern) {
    openaiPermission.textContent = "";
    openaiModelsLoad.disabled = true;
    return;
  }
  openaiModelsLoad.disabled = false;
  const granted = await ext()
    .permissions.contains({ origins: [pattern] })
    .catch(() => false);
  openaiPermission.textContent = granted ? "허용됨" : "허용 필요";
}

codexLogin.addEventListener("click", () => {
  void (async () => {
    let granted = false;
    try {
      granted = await ext().permissions.request({ origins: [...CODEX_ORIGINS] });
    } catch {
      granted = false;
    }
    if (!granted) {
      codexStatusText.textContent = "허용 필요";
      return;
    }
    try {
      await codexLoginStart();
      await refreshCodexStatus();
    } catch {
      codexStatusText.textContent = "로그인 실패";
    }
  })();
});

codexLogoutButton.addEventListener("click", () => {
  void (async () => {
    await codexLogout();
    await refreshCodexStatus();
  })();
});

codexOpen.addEventListener("click", () => {
  if (codexVerifyUrl) void ext().tabs.create({ url: codexVerifyUrl });
});

function renderCodex(current: CodexStatus): void {
  codexLoggedIn = current.loggedIn;
  if (current.loggedIn && !codexWasLoggedIn) {
    codexWasLoggedIn = true;
    void refreshCodexModels();
  } else if (!current.loggedIn && codexWasLoggedIn) {
    codexWasLoggedIn = false;
    codexModelsRequest += 1;
    codexModels = [];
    codexModelsFailed = false;
    codexModelsError = "";
    setCodexModelsLoading(false);
    renderCodexModelPick();
  }
  const pending = current.pending;
  if (current.loggedIn) {
    codexStatusText.textContent = current.email ? `로그인됨 (${current.email})` : "로그인됨";
    codexLogin.hidden = true;
    codexLogoutButton.hidden = false;
    codexPending.hidden = true;
    codexOpen.hidden = true;
    return;
  }
  codexLogoutButton.hidden = pending === undefined;
  if (pending && pending.error) {
    codexStatusText.textContent = "로그인 실패";
    codexPending.textContent = pending.error;
    codexPending.hidden = false;
    codexLogin.hidden = false;
    codexOpen.hidden = true;
    return;
  }
  if (pending) {
    codexStatusText.textContent = "로그인 대기 중";
    codexPending.textContent = `코드: ${pending.userCode}`;
    codexPending.hidden = false;
    codexLogin.hidden = true;
    codexOpen.hidden = false;
    codexVerifyUrl = pending.verificationUrl;
    return;
  }
  codexStatusText.textContent = "로그인 안 됨";
  codexLogin.hidden = false;
  codexLogoutButton.hidden = true;
  codexPending.hidden = true;
  codexOpen.hidden = true;
}

async function refreshCodexStatus(): Promise<void> {
  try {
    renderCodex(await codexStatus());
  } catch {
    // Background unavailable; leave the last rendered state.
  }
}

setInterval(() => {
  if (!el<HTMLFieldSetElement>("codex-settings").hidden) void refreshCodexStatus();
  void refreshTranslationError();
}, 1500);

const kindEntries: readonly (readonly [HTMLInputElement, keyof Settings["kinds"]])[] = [
  [kindPosts, "posts"],
  [kindBios, "bios"],
  [kindNames, "names"],
  [kindChannels, "channelNames"],
  [kindHashtags, "hashtags"],
  [kindMenus, "menus"],
  [kindCode, "codeBlocks"],
];
for (const [box, key] of kindEntries) {
  box.addEventListener("change", () => {
    const checked = box.checked;
    void saveSettings((current) => {
      const kinds = { ...current.kinds };
      kinds[key] = checked;
      return { kinds };
    });
  });
}
const kindBoxes = kindEntries.map(([box]) => box);
for (const [button, on] of [[kindsOn, true], [kindsOff, false]] as const) {
  button.addEventListener("click", () => {
    for (const box of [...kindBoxes, showToggle, overrideNative]) box.checked = on;
    // One save for the whole section; the functional patch keeps concurrent edits intact.
    void saveSettings((current) => ({
      kinds: {
        ...current.kinds,
        posts: on,
        bios: on,
        names: on,
        channelNames: on,
        hashtags: on,
        menus: on,
        codeBlocks: on,
      },
      showToggle: on,
      overrideNative: on,
    }));
  });
}
showToggle.addEventListener("change", () => void persist({ showToggle: showToggle.checked }));
overrideNative.addEventListener(
  "change",
  () => void persist({ overrideNative: overrideNative.checked }),
);

function syncProviderUi(): void {
  for (const node of document.querySelectorAll<HTMLElement>("[data-provider]")) {
    node.hidden = node.dataset.provider !== provider.value;
  }
  if (provider.value === "openai-compatible") {
    void refreshOpenAiPermission();
    void refreshOpenAiModels();
  }
  if (provider.value === "codex") void refreshCodexStatus();
  renderTranslationErrors();
}

function fillEffortSelect(
  select: HTMLSelectElement,
  efforts: readonly ReasoningEffort[],
  current: EffortSetting,
): void {
  const values = [...efforts];
  if (current && isReasoningEffort(current) && !values.includes(current)) values.push(current);
  select.replaceChildren();
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "기본값";
  select.append(defaultOption);
  for (const effort of values) {
    const option = document.createElement("option");
    option.value = effort;
    option.textContent = effort;
    select.append(option);
  }
  select.value = current && isReasoningEffort(current) ? current : "";
}

function openAiSupportedEfforts(): ReasoningEffort[] | undefined {
  return openaiModels.find((model) => model.id === openaiModel.value.trim())?.supportedEfforts;
}

function syncOpenAiEffortOptions(): void {
  const current: EffortSetting = isReasoningEffort(openaiEffort.value) ? openaiEffort.value : "";
  fillEffortSelect(openaiEffort, openAiSupportedEfforts() ?? REASONING_EFFORTS, current);
  renderTranslationErrors();
}

function codexSupportedEfforts(): ReasoningEffort[] | undefined {
  return codexModels.find((model) => model.id === codexModel.value.trim())?.supportedEfforts;
}

function syncCodexEffortOptions(): void {
  const current: EffortSetting = isReasoningEffort(codexEffort.value) ? codexEffort.value : "";
  fillEffortSelect(codexEffort, codexSupportedEfforts() ?? REASONING_EFFORTS, current);
  renderTranslationErrors();
}

function showEffortError(node: HTMLParagraphElement, message: string): void {
  node.textContent = message;
  node.hidden = false;
}

function clearEffortError(node: HTMLParagraphElement): void {
  node.textContent = "";
  node.hidden = true;
}

function renderTranslationErrors(): void {
  const openaiEffortValue: EffortSetting = isReasoningEffort(openaiEffort.value) ? openaiEffort.value : "";
  const openaiModelValue = openaiModel.value.trim();
  const supported = openAiSupportedEfforts();
  if (openaiEffortValue && supported && !supported.includes(openaiEffortValue)) {
    showEffortError(openaiEffortError, `지원하지 않는 추론 강도: ${openaiEffortValue}`);
  } else if (
    lastError &&
    lastError.provider === "openai-compatible" &&
    lastError.model === openaiModelValue &&
    lastError.effort === openaiEffortValue &&
    lastError.baseUrl === openaiBaseUrl.value.trim()
  ) {
    showEffortError(openaiEffortError, lastError.message);
  } else {
    clearEffortError(openaiEffortError);
  }

  const codexEffortValue: EffortSetting = isReasoningEffort(codexEffort.value) ? codexEffort.value : "";
  const codexModelValue = codexModel.value.trim();
  const codexSupported = codexSupportedEfforts();
  if (codexEffortValue && codexSupported && !codexSupported.includes(codexEffortValue)) {
    showEffortError(codexEffortError, `지원하지 않는 추론 강도: ${codexEffortValue}`);
  } else if (
    lastError &&
    lastError.provider === "codex" &&
    lastError.model === codexModelValue &&
    lastError.effort === codexEffortValue
  ) {
    showEffortError(codexEffortError, lastError.message);
  } else {
    clearEffortError(codexEffortError);
  }
}

async function refreshTranslationError(): Promise<void> {
  try {
    lastError = await translationError();
  } catch {
    return;
  }
  renderTranslationErrors();
}

async function refreshOpenAiModels(force = false): Promise<void> {
  const requestId = ++modelsRequest;
  const pattern = originPattern(openaiBaseUrl.value);
  const allowed =
    pattern !== null &&
    (force || (await ext().permissions.contains({ origins: [pattern] }).catch(() => false)));
  if (!allowed) {
    if (requestId !== modelsRequest) return;
    openaiModels = [];
    openaiModelsFailed = false;
    openaiModelList.replaceChildren();
    renderOpenAiModelPick();
    syncOpenAiEffortOptions();
    return;
  }
  let models: OpenAiModelInfo[];
  try {
    models = await openAiModels();
  } catch {
    if (requestId === modelsRequest) {
      openaiModels = [];
      openaiModelsFailed = true;
      openaiModelList.replaceChildren();
      renderOpenAiModelPick();
      syncOpenAiEffortOptions();
    }
    return;
  }
  if (requestId !== modelsRequest) return;
  openaiModels = models;
  openaiModelsFailed = false;
  openaiModelList.replaceChildren(
    ...models.map((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      return option;
    }),
  );
  renderOpenAiModelPick();
  syncOpenAiEffortOptions();
}

function renderModelPick(
  pick: HTMLSelectElement,
  row: HTMLElement,
  label: HTMLSpanElement,
  error: HTMLParagraphElement,
  models: OpenAiModelInfo[],
  current: string,
  failed: boolean,
  failureText = "모델 목록을 불러오지 못했어요",
): void {
  const ids = models.map((model) => model.id);
  const options = current && !ids.includes(current) ? [current, ...ids] : ids;
  if (!current && ids.length > 0) options.unshift("");
  pick.replaceChildren(
    ...options.map((id) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = id;
      return option;
    }),
  );
  pick.value = options.includes(current) ? current : "";
  const hasList = models.length > 0;
  row.hidden = !hasList;
  label.textContent = hasList ? "직접 입력" : "모델";
  error.textContent = failed ? failureText : "";
  error.hidden = !failed;
}

function renderOpenAiModelPick(): void {
  renderModelPick(
    openaiModelPick,
    openaiModelPickRow,
    openaiModelLabel,
    openaiModelError,
    openaiModels,
    openaiModel.value.trim(),
    openaiModelsFailed,
  );
  (openaiModels.length > 0 ? openaiModelPickRow : openaiModelRow).append(openaiModelsLoad);
}

function renderCodexModelPick(): void {
  renderModelPick(
    codexModelPick,
    codexModelPickRow,
    codexModelLabel,
    codexModelError,
    codexModels,
    codexModel.value.trim(),
    codexModelsFailed,
    codexModelsError || "모델 목록을 불러오지 못했어요",
  );
  (codexModels.length > 0 ? codexModelPickRow : codexModelRow).append(codexModelsLoad);
  syncCodexEffortOptions();
}

function setCodexModelsLoading(loading: boolean): void {
  codexModelsLoading = loading;
  codexModelsLoad.disabled = loading;
}

function failCodexModels(message: string): void {
  codexModels = [];
  codexModelsFailed = true;
  codexModelsError = message;
  renderCodexModelPick();
}

async function checkCodexLoggedIn(): Promise<boolean> {
  try {
    const status = await codexStatus();
    codexLoggedIn = status.loggedIn;
    return status.loggedIn;
  } catch {
    return codexLoggedIn;
  }
}

async function loadCodexModelsOnClick(permission: Promise<boolean> | null): Promise<void> {
  try {
    if (!codexLoggedIn && !(await checkCodexLoggedIn())) {
      failCodexModels("로그인이 필요해요");
      return;
    }
    let granted = permission !== null;
    if (permission !== null) {
      granted = await permission;
    } else {
      granted = await ext().permissions.contains({ origins: [...CODEX_ORIGINS] }).catch(() => false);
      if (!granted) {
        granted = await ext().permissions.request({ origins: [...CODEX_ORIGINS] }).catch(() => false);
      }
    }
    if (!granted) {
      failCodexModels("권한이 필요해요");
      return;
    }
    await refreshCodexModels();
  } finally {
    setCodexModelsLoading(false);
  }
}

function codexModelErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  if (
    lower.includes("not logged in") ||
    lower.includes("login") ||
    lower.includes("authentication") ||
    lower.includes("account id")
  ) {
    return "로그인이 필요해요";
  }
  if (lower.includes("permission")) return "권한이 필요해요";
  return "모델 목록을 불러오지 못했어요";
}

async function refreshCodexModels(): Promise<void> {
  const requestId = ++codexModelsRequest;
  setCodexModelsLoading(true);
  try {
    let models: OpenAiModelInfo[];
    try {
      models = await fetchCodexModels();
    } catch (error) {
      if (requestId !== codexModelsRequest) return;
      failCodexModels(codexModelErrorText(error));
      return;
    }
    if (requestId !== codexModelsRequest) return;
    codexModels = models;
    codexModelsFailed = false;
    codexModelsError = "";
    renderCodexModelPick();
  } finally {
    if (requestId === codexModelsRequest) setCodexModelsLoading(false);
  }
}

/** Open tabs drop their in-memory copy through the storage.onChanged contract. */
clearCacheButton.addEventListener("click", () => {
  void withCacheButtons(async () => {
    const before = await readCacheStats();
    await clearCache();
    status.textContent = `캐시 ${String(before.entries)}개 삭제`;
    await refreshCacheStats();
  });
});

/** Prune keeps useful entries, so tabs are left alone. */
pruneCacheButton.addEventListener("click", () => {
  void withCacheButtons(async () => {
    const removed = await pruneCache();
    status.textContent = `만료 · 1회성 항목 ${String(removed)}개 정리`;
    await refreshCacheStats();
  });
});

async function withCacheButtons(work: () => Promise<void>): Promise<void> {
  clearCacheButton.disabled = true;
  pruneCacheButton.disabled = true;
  try {
    await work();
  } catch (error) {
    status.textContent = `캐시 작업 실패: ${String(error)}`;
  } finally {
    clearCacheButton.disabled = false;
    pruneCacheButton.disabled = false;
  }
}

async function refreshCacheStats(): Promise<void> {
  const stats = await readCacheStats();
  if (stats.entries === 0) {
    cacheInfo.textContent = "캐시 비어 있음";
    return;
  }
  const kb = (stats.bytes / 1024).toFixed(1);
  const oldest =
    stats.oldestAt === null
      ? "-"
      : `${String(Math.floor((Date.now() - stats.oldestAt) / 86_400_000))}일 전`;
  cacheInfo.textContent =
    `캐시 ${String(stats.entries)}개 · ${kb}KB · 1회성 ${String(stats.singleHit)}개 · 최고령 ${oldest}`;
}

void refreshCacheStats();

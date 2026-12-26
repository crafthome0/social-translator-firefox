import { ext } from "../lib/browser";
import type { BackgroundRequest, Reply, TranslateBatchRequest, TranslationErrorInfo } from "../lib/messages";
import { loadSecrets, openAiKeyForBaseUrl } from "../lib/secrets";
import { loadSettings, type Settings } from "../lib/settings";
import { listModels as listCodexModels, translateBatch as translateViaCodex } from "../lib/translate/codex";
import {
  logout as codexLogout,
  startLogin as codexStartLogin,
  status as codexAuthStatus,
} from "../lib/translate/codex-auth";
import { isReasoningEffort } from "../lib/translate/effort";
import { translateBatch as translateViaGoogleFree } from "../lib/translate/google-free";
import { translateBatch as translateViaGoogleOfficial } from "../lib/translate/google-official";
import { isTimeoutError } from "../lib/translate/http";
import { listModels as listOpenAiCompatibleModels, translateBatch as translateViaOpenAiCompatible } from "../lib/translate/openai-compatible";
import {
  isProviderId,
  TranslationError,
  type ProviderId,
  type TranslateResult,
} from "../lib/translate/types";

export interface Sender {
  id?: string;
  url?: string;
  tab?: unknown;
}

function isPopupPage(sender: Sender): boolean {
  const runtime = ext().runtime;
  if (typeof sender.url !== "string") return false;
  return sender.url.split(/[?#]/, 1)[0] === runtime.getURL("popup.html");
}

/**
 * Only this extension's own content scripts and popup.html may talk to the
 * background. Auth messages are limited further to popup.html, including when
 * that page is opened in a tab or its own window.
 */
export function isTrustedSender(sender: Sender): boolean {
  const runtime = ext().runtime;
  if (sender.id !== runtime.id) return false;
  return isPopupPage(sender) || sender.tab !== undefined;
}

export function handleMessage(
  raw: unknown,
  sender: Sender,
  sendResponse: (reply: Reply<unknown>) => void,
): boolean {
  if (!isTrustedSender(sender)) return false;
  const message = parseMessage(raw);
  if (!message) return false;
  if (message.kind !== "translate-batch" && !isPopupPage(sender)) {
    sendResponse({ ok: false, error: "forbidden" });
    return false;
  }
  void dispatch(message).then(
    (value) => sendResponse({ ok: true, value }),
    (error: unknown) => sendResponse({ ok: false, error: describe(error) }),
  );
  return true;
}

async function dispatch(message: BackgroundRequest): Promise<unknown> {
  switch (message.kind) {
    case "translate-batch":
      return translate(message);
    case "codex-status":
      return codexAuthStatus();
    case "codex-login-start":
      return codexStartLogin();
    case "codex-logout":
      await codexLogout();
      return undefined;
    case "openai-models": {
      const [settings, secrets] = await Promise.all([loadSettings(), loadSecrets()]);
      return listOpenAiCompatibleModels(
        settings.openaiBaseUrl,
        openAiKeyForBaseUrl(secrets, settings.openaiBaseUrl),
      );
    }
    case "codex-models":
      return listCodexModels();
    case "translation-error":
      return getTranslationError();
  }
}

async function translate(request: TranslateBatchRequest): Promise<TranslateResult[]> {
  const { texts, targetLanguage, sourceLanguage, preferredProvider } = request;
  const results = await translateWith(
    preferredProvider,
    texts,
    targetLanguage,
    sourceLanguage,
    request.retryOnOverload !== false,
  );
  if (results.length !== texts.length) {
    throw new TranslationError("provider returned a mismatched batch", preferredProvider, "unknown");
  }
  return results;
}

/**
 * Uses exactly the provider the user chose. A failure is returned as an error;
 * text is never silently sent to a different engine.
 */
const isAiProvider = (provider: ProviderId): provider is "openai-compatible" | "codex" =>
  provider === "openai-compatible" || provider === "codex";

async function translateWith(
  provider: ProviderId,
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage: string | undefined,
  retryOnOverload: boolean,
): Promise<TranslateResult[]> {
  const ai = isAiProvider(provider);
  const attempts = ai && retryOnOverload ? MAX_OVERLOAD_ATTEMPTS : 1;
  let cutsBefore = 0;
  let activeKey: string | undefined;
  for (let attempt = 1; ; attempt += 1) {
    const settings = ai ? await loadSettings() : undefined;
    const key = slotKeyFor(provider, settings);
    const slots = slotsFor(key, provider);
    if (activeKey !== key) {
      cutsBefore = slots.cuts;
      activeKey = key;
    }
    await acquireTranslationSlot(slots);
    try {
      const results = await translateInSlot(provider, texts, targetLanguage, sourceLanguage, settings);
      if (ai) recordTranslationSuccess(slots);
      return results;
    } catch (error) {
      if (!ai || !(error instanceof TranslationError)) throw error;
      if (isTimeoutFailure(error)) {
        recordTranslationCut(slots, cutsBefore);
        throw error;
      }
      if (error.reason !== "rate-limit" && error.overloaded !== true) throw error;
      const delayMs = recordTranslationOverload(slots, error, attempt, cutsBefore);
      if (attempt >= attempts || delayMs > MAX_INLINE_RETRY_WAIT_MS) throw error;
    } finally {
      releaseTranslationSlot(slots);
    }
  }
}

async function translateInSlot(
  provider: ProviderId,
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage: string | undefined,
  loadedSettings?: Settings,
): Promise<TranslateResult[]> {
  if (provider === "google-free") {
    return translateViaGoogleFree(texts, targetLanguage, sourceLanguage ?? "auto");
  }
  const settings = loadedSettings ?? (await loadSettings());
  const secrets = await loadSecrets();
  try {
    let results: TranslateResult[];
    if (provider === "google-official") {
      results = await translateViaGoogleOfficial(texts, targetLanguage, secrets.googleApiKey, sourceLanguage);
    } else if (provider === "openai-compatible") {
      results = await translateViaOpenAiCompatible(
        texts,
        targetLanguage,
        {
          baseUrl: settings.openaiBaseUrl,
          apiKey: openAiKeyForBaseUrl(secrets, settings.openaiBaseUrl),
          model: settings.openaiModel,
          reasoningEffort: settings.openaiReasoningEffort,
        },
        sourceLanguage,
      );
    } else {
      results = await translateViaCodex(
        texts,
        targetLanguage,
        settings.codexModel,
        sourceLanguage,
        settings.codexReasoningEffort,
      );
    }
    if (provider === "openai-compatible" || provider === "codex") {
      await clearTranslationError(provider);
    }
    return results;
  } catch (error) {
    if (provider === "openai-compatible" || provider === "codex") {
      const effort =
        provider === "openai-compatible" ? settings.openaiReasoningEffort : settings.codexReasoningEffort;
      if (effort) {
        const info: TranslationErrorInfo = {
          provider,
          message: error instanceof Error ? error.message : String(error),
          model: provider === "openai-compatible" ? settings.openaiModel : settings.codexModel,
          effort,
        };
        if (provider === "openai-compatible") info.baseUrl = settings.openaiBaseUrl;
        await ext().storage.local.set({ [TRANSLATION_ERROR_KEY]: info });
      }
    }
    throw error;
  }
}

const TRANSLATION_ERROR_KEY = "translationError";

async function clearTranslationError(provider: "openai-compatible" | "codex"): Promise<void> {
  const stored = await ext().storage.local.get(TRANSLATION_ERROR_KEY);
  const value: unknown = stored[TRANSLATION_ERROR_KEY];
  if (isTranslationErrorInfo(value) && value.provider === provider) {
    await ext().storage.local.remove(TRANSLATION_ERROR_KEY);
  }
}

async function getTranslationError(): Promise<TranslationErrorInfo | null> {
  const stored = await ext().storage.local.get(TRANSLATION_ERROR_KEY);
  const value: unknown = stored[TRANSLATION_ERROR_KEY];
  return isTranslationErrorInfo(value) ? value : null;
}

function isTranslationErrorInfo(value: unknown): value is TranslationErrorInfo {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record.provider !== "openai-compatible" && record.provider !== "codex") return false;
  if (typeof record.message !== "string" || typeof record.model !== "string") return false;
  if (!isReasoningEffort(record.effort)) return false;
  return record.baseUrl === undefined || typeof record.baseUrl === "string";
}

const MAX_AI_CONCURRENT_TRANSLATIONS = 12;
const MAX_CONCURRENT_TRANSLATIONS: Record<ProviderId, number> = {
  "google-free": 2,
  "google-official": 2,
  "openai-compatible": MAX_AI_CONCURRENT_TRANSLATIONS,
  codex: MAX_AI_CONCURRENT_TRANSLATIONS,
};
const MAX_OVERLOAD_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_MS = 250;
const MAX_INLINE_RETRY_WAIT_MS = 5_000;

interface SlotWaiter {
  resolve: () => void;
  reject: (error: TranslationError) => void;
}

interface TranslationSlots {
  provider: ProviderId;
  active: number;
  limit: number;
  max: number;
  waiters: SlotWaiter[];
  cooldownUntil: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  cuts: number;
}

const translationSlots = new Map<string, TranslationSlots>();

function slotKeyFor(provider: ProviderId, settings: Settings | undefined): string {
  if (provider === "openai-compatible" && settings) {
    return `${provider}\u0000${settings.openaiBaseUrl}\u0000${settings.openaiModel}`;
  }
  if (provider === "codex" && settings) return `${provider}\u0000${settings.codexModel}`;
  return provider;
}

function slotsFor(key: string, provider: ProviderId): TranslationSlots {
  let slots = translationSlots.get(key);
  if (!slots) {
    const max = MAX_CONCURRENT_TRANSLATIONS[provider];
    slots = {
      provider,
      active: 0,
      limit: max,
      max,
      waiters: [],
      cooldownUntil: 0,
      timer: undefined,
      cuts: 0,
    };
    translationSlots.set(key, slots);
  }
  return slots;
}

function cooldownError(provider: ProviderId, remainingMs: number): TranslationError {
  return new TranslationError("rate limit cooldown exceeds 5s", provider, "rate-limit", {
    retryAfterMs: remainingMs,
    overloaded: true,
  });
}

function pumpTranslationSlots(slots: TranslationSlots): void {
  if (slots.timer !== undefined) {
    clearTimeout(slots.timer);
    slots.timer = undefined;
  }
  if (slots.waiters.length === 0) return;
  const now = Date.now();
  const remaining = slots.cooldownUntil - now;
  if (remaining > MAX_INLINE_RETRY_WAIT_MS) {
    const waiters = slots.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(cooldownError(slots.provider, remaining));
    return;
  }
  if (remaining > 0) {
    slots.timer = setTimeout(() => {
      slots.timer = undefined;
      pumpTranslationSlots(slots);
    }, Math.min(remaining, MAX_INLINE_RETRY_WAIT_MS));
    return;
  }
  while (slots.active < slots.limit && slots.waiters.length > 0) {
    slots.active += 1;
    slots.waiters.shift()!.resolve();
  }
}

function acquireTranslationSlot(slots: TranslationSlots): Promise<void> {
  const remaining = slots.cooldownUntil - Date.now();
  if (remaining > MAX_INLINE_RETRY_WAIT_MS) {
    return Promise.reject(cooldownError(slots.provider, remaining));
  }
  if (slots.active < slots.limit && remaining <= 0) {
    slots.active += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    slots.waiters.push({ resolve, reject });
    pumpTranslationSlots(slots);
  });
}

function releaseTranslationSlot(slots: TranslationSlots): void {
  slots.active -= 1;
  pumpTranslationSlots(slots);
}

function recordTranslationCut(slots: TranslationSlots, cutsBefore: number): void {
  if (slots.cuts !== cutsBefore) return;
  slots.limit = Math.max(1, Math.floor(slots.limit / 2));
  slots.cuts += 1;
}

function recordTranslationOverload(
  slots: TranslationSlots,
  error: TranslationError,
  attempt: number,
  cutsBefore: number,
): number {
  recordTranslationCut(slots, cutsBefore);
  const delayMs =
    error.retryAfterMs !== undefined
      ? Math.max(0, error.retryAfterMs)
      : DEFAULT_RETRY_BASE_MS * 2 ** (attempt - 1);
  slots.cooldownUntil = Math.max(slots.cooldownUntil, Date.now() + delayMs);
  pumpTranslationSlots(slots);
  return delayMs;
}

function recordTranslationSuccess(slots: TranslationSlots): void {
  if (Date.now() < slots.cooldownUntil || slots.limit >= slots.max) return;
  slots.limit += 1;
  pumpTranslationSlots(slots);
}

function isTimeoutFailure(error: TranslationError): boolean {
  return error.timedOut === true || isTimeoutError(error.cause);
}

/** Clears queued slots and adaptive limits between tests. */
export function resetTranslationSlots(): void {
  for (const slots of translationSlots.values()) {
    if (slots.timer !== undefined) clearTimeout(slots.timer);
  }
  translationSlots.clear();
}

function parseMessage(value: unknown): BackgroundRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (
    kind === "codex-status" ||
    kind === "codex-login-start" ||
    kind === "codex-logout" ||
    kind === "openai-models" ||
    kind === "codex-models" ||
    kind === "translation-error"
  ) {
    return { kind };
  }
  if (kind !== "translate-batch") return null;

  const message = value as Partial<TranslateBatchRequest>;
  if (!Array.isArray(message.texts) || !message.texts.every((text): text is string => typeof text === "string")) {
    return null;
  }
  if (typeof message.targetLanguage !== "string" || message.targetLanguage.length === 0) return null;
  if (!isProviderId(message.preferredProvider)) return null;
  if (message.sourceLanguage !== undefined && typeof message.sourceLanguage !== "string") return null;
  if (message.retryOnOverload !== undefined && typeof message.retryOnOverload !== "boolean") return null;

  const request: TranslateBatchRequest = {
    kind: "translate-batch",
    texts: message.texts,
    targetLanguage: message.targetLanguage,
    preferredProvider: message.preferredProvider,
  };
  if (typeof message.sourceLanguage === "string") request.sourceLanguage = message.sourceLanguage;
  if (typeof message.retryOnOverload === "boolean") request.retryOnOverload = message.retryOnOverload;
  return request;
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

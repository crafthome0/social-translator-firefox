import { ext } from "../lib/browser";
import type { BackgroundRequest, Reply, TranslateBatchRequest, TranslationErrorInfo } from "../lib/messages";
import { loadSecrets, openAiKeyForBaseUrl } from "../lib/secrets";
import { loadSettings } from "../lib/settings";
import { listModels as listCodexModels, translateBatch as translateViaCodex } from "../lib/translate/codex";
import {
  logout as codexLogout,
  startLogin as codexStartLogin,
  status as codexAuthStatus,
} from "../lib/translate/codex-auth";
import { isReasoningEffort } from "../lib/translate/effort";
import { translateBatch as translateViaGoogleFree } from "../lib/translate/google-free";
import { translateBatch as translateViaGoogleOfficial } from "../lib/translate/google-official";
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

/**
 * Only this extension's own content scripts and extension pages may talk to the
 * background. Auth messages are limited further to extension pages (popup).
 */
export function isTrustedSender(sender: Sender): boolean {
  const runtime = ext().runtime;
  if (sender.id !== runtime.id) return false;
  if (sender.tab !== undefined) return true;
  return typeof sender.url === "string" && sender.url.startsWith(runtime.getURL(""));
}

export function handleMessage(
  raw: unknown,
  sender: Sender,
  sendResponse: (reply: Reply<unknown>) => void,
): boolean {
  if (!isTrustedSender(sender)) return false;
  const message = parseMessage(raw);
  if (!message) return false;
  if (message.kind !== "translate-batch" && sender.tab !== undefined) {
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
  const results = await translateWith(preferredProvider, texts, targetLanguage, sourceLanguage);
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
  sourceLanguage?: string,
): Promise<TranslateResult[]> {
  const attempts = isAiProvider(provider) ? MAX_OVERLOAD_ATTEMPTS : 1;
  for (let attempt = 1; ; attempt += 1) {
    await acquireTranslationSlot(provider);
    try {
      const results = await translateInSlot(provider, texts, targetLanguage, sourceLanguage);
      if (isAiProvider(provider)) recordTranslationSuccess(provider);
      return results;
    } catch (error) {
      if (!isAiProvider(provider) || !(error instanceof TranslationError)) throw error;
      if (error.reason !== "rate-limit" && error.overloaded !== true) throw error;
      const delayMs = recordTranslationOverload(provider, error, attempt);
      if (attempt >= attempts || delayMs > MAX_INLINE_RETRY_WAIT_MS) throw error;
    } finally {
      releaseTranslationSlot(provider);
    }
  }
}

async function translateInSlot(
  provider: ProviderId,
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage?: string,
): Promise<TranslateResult[]> {
  if (provider === "google-free") {
    return translateViaGoogleFree(texts, targetLanguage, sourceLanguage ?? "auto");
  }
  const [settings, secrets] = await Promise.all([loadSettings(), loadSecrets()]);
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

interface TranslationSlots {
  active: number;
  limit: number;
  max: number;
  waiters: (() => void)[];
  cooldownUntil: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const translationSlots = new Map<ProviderId, TranslationSlots>();

function slotsFor(provider: ProviderId): TranslationSlots {
  let slots = translationSlots.get(provider);
  if (!slots) {
    const max = MAX_CONCURRENT_TRANSLATIONS[provider];
    slots = { active: 0, limit: max, max, waiters: [], cooldownUntil: 0, timer: undefined };
    translationSlots.set(provider, slots);
  }
  return slots;
}

function pumpTranslationSlots(slots: TranslationSlots): void {
  if (slots.timer !== undefined) {
    clearTimeout(slots.timer);
    slots.timer = undefined;
  }
  if (slots.waiters.length === 0) return;
  const now = Date.now();
  if (now < slots.cooldownUntil) {
    slots.timer = setTimeout(() => {
      slots.timer = undefined;
      pumpTranslationSlots(slots);
    }, slots.cooldownUntil - now);
    return;
  }
  while (slots.active < slots.limit && slots.waiters.length > 0) {
    slots.active += 1;
    slots.waiters.shift()!();
  }
}

function acquireTranslationSlot(provider: ProviderId): Promise<void> {
  const slots = slotsFor(provider);
  if (slots.active < slots.limit && Date.now() >= slots.cooldownUntil) {
    slots.active += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    slots.waiters.push(resolve);
    pumpTranslationSlots(slots);
  });
}

function releaseTranslationSlot(provider: ProviderId): void {
  const slots = slotsFor(provider);
  slots.active -= 1;
  pumpTranslationSlots(slots);
}

function recordTranslationOverload(provider: ProviderId, error: TranslationError, attempt: number): number {
  const slots = slotsFor(provider);
  slots.limit = Math.max(1, Math.floor(slots.limit / 2));
  const delayMs =
    error.retryAfterMs !== undefined
      ? Math.max(0, error.retryAfterMs)
      : DEFAULT_RETRY_BASE_MS * 2 ** (attempt - 1);
  slots.cooldownUntil = Math.max(slots.cooldownUntil, Date.now() + delayMs);
  pumpTranslationSlots(slots);
  return delayMs;
}

function recordTranslationSuccess(provider: ProviderId): void {
  const slots = slotsFor(provider);
  if (Date.now() < slots.cooldownUntil || slots.limit >= slots.max) return;
  slots.limit += 1;
  pumpTranslationSlots(slots);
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

  const request: TranslateBatchRequest = {
    kind: "translate-batch",
    texts: message.texts,
    targetLanguage: message.targetLanguage,
    preferredProvider: message.preferredProvider,
  };
  if (typeof message.sourceLanguage === "string") request.sourceLanguage = message.sourceLanguage;
  return request;
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

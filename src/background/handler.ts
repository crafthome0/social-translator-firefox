import { ext } from "../lib/browser";
import type { BackgroundRequest, Reply, TranslateBatchRequest } from "../lib/messages";
import { loadSecrets, openAiKeyForBaseUrl } from "../lib/secrets";
import { loadSettings } from "../lib/settings";
import { translateBatch as translateViaCodex } from "../lib/translate/codex";
import {
  logout as codexLogout,
  startLogin as codexStartLogin,
  status as codexAuthStatus,
} from "../lib/translate/codex-auth";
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
async function translateWith(
  provider: ProviderId,
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage?: string,
): Promise<TranslateResult[]> {
  await acquireTranslationSlot();
  try {
    return await translateInSlot(provider, texts, targetLanguage, sourceLanguage);
  } finally {
    releaseTranslationSlot();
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
  switch (provider) {
    case "google-official":
      return translateViaGoogleOfficial(texts, targetLanguage, secrets.googleApiKey, sourceLanguage);
    case "openai-compatible":
      return translateViaOpenAiCompatible(
        texts,
        targetLanguage,
        {
          baseUrl: settings.openaiBaseUrl,
          apiKey: openAiKeyForBaseUrl(secrets, settings.openaiBaseUrl),
          model: settings.openaiModel,
        },
        sourceLanguage,
      );
    case "codex":
      return translateViaCodex(texts, targetLanguage, settings.codexModel, sourceLanguage);
  }
}

const MAX_CONCURRENT_TRANSLATIONS = 2;
let activeTranslations = 0;
const translationWaiters: (() => void)[] = [];

function acquireTranslationSlot(): Promise<void> {
  if (activeTranslations < MAX_CONCURRENT_TRANSLATIONS) {
    activeTranslations += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    translationWaiters.push(resolve);
  });
}

function releaseTranslationSlot(): void {
  const next = translationWaiters.shift();
  // Hand the slot straight to the next waiter so the active count stays capped.
  if (next) next();
  else activeTranslations -= 1;
}

function parseMessage(value: unknown): BackgroundRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (
    kind === "codex-status" ||
    kind === "codex-login-start" ||
    kind === "codex-logout" ||
    kind === "openai-models"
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

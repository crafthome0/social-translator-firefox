import { hasOrigins } from "../permissions";
import { chatCompletionsUrl, modelsUrl, originPattern } from "./endpoint";
import {
  isReasoningEffort,
  REASONING_EFFORTS,
  type EffortSetting,
  type ReasoningEffort,
} from "./effort";
import {
  fetchWithTimeout,
  isTimeoutError,
  MODELS_TIMEOUT_MS,
  parseRetryAfterMs,
  readErrorDetail,
  TRANSLATION_TIMEOUT_MS,
  withTimeout,
} from "./http";
import { parseTranslatedArray, translationSystemPrompt } from "./prompt";
import { TranslationError, type TranslateResult } from "./types";

/**
 * Any OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter, Ollama,
 * LM Studio, vLLM, ...). The user enters the base URL, key, and model; the
 * background asks for host access to that exact origin only.
 */
export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort?: EffortSetting;
}

export interface OpenAiModelInfo {
  id: string;
  /** Efforts the server says this model supports; absent when it sends no info. */
  supportedEfforts?: ReasoningEffort[];
}

export async function translateBatch(
  texts: readonly string[],
  targetLanguage: string,
  config: OpenAiCompatibleConfig,
  sourceLanguage?: string,
  timeoutMs = TRANSLATION_TIMEOUT_MS,
): Promise<TranslateResult[]> {
  if (texts.length === 0) return [];
  if (!config.model.trim()) {
    throw new TranslationError("model is not configured", "openai-compatible", "config");
  }
  const reasoningEffort = config.reasoningEffort ?? "";
  if (reasoningEffort && !isReasoningEffort(reasoningEffort)) {
    throw new TranslationError("invalid reasoning effort", "openai-compatible", "config");
  }
  const url = chatCompletionsUrl(config.baseUrl);
  const pattern = originPattern(config.baseUrl);
  if (!pattern) {
    throw new TranslationError("base URL must be an http(s) URL without credentials", "openai-compatible", "config");
  }
  if (!(await hasOrigins([pattern]))) {
    throw new TranslationError(
      "host permission for the base URL was not granted",
      "openai-compatible",
      "permission",
    );
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const payload: Record<string, unknown> = {
    model: config.model,
    messages: [
      { role: "system", content: translationSystemPrompt(targetLanguage, sourceLanguage) },
      { role: "user", content: JSON.stringify(texts) },
    ],
  };
  if (reasoningEffort) payload.reasoning_effort = reasoningEffort;

  const explicitSource = sourceLanguage && sourceLanguage !== "auto" ? sourceLanguage : null;
  try {
    return await withTimeout(timeoutMs, async (signal) => {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      });
      if (!response.ok) throw await statusError(response);

      const body: unknown = await response.json().catch((error: unknown) => {
        if (signal.aborted || isTimeoutError(error)) throw error;
        return null;
      });
      const content = readContent(body);
      if (content === null) {
        throw new TranslationError("unexpected response shape", "openai-compatible", "unknown");
      }

      let items: ReturnType<typeof parseTranslatedArray>;
      try {
        items = parseTranslatedArray(content, texts);
      } catch (error) {
        throw new TranslationError(
          error instanceof Error ? error.message : "unexpected response shape",
          "openai-compatible",
          "unknown",
        );
      }

      return items.map((item) => ({
        translated: item.translated,
        sourceLanguage: explicitSource ?? item.sourceLanguage,
        provider: "openai-compatible" as const,
      }));
    });
  } catch (error) {
    if (error instanceof TranslationError) throw error;
    const timedOut = isTimeoutError(error);
    throw new TranslationError(
      timedOut ? "request timed out" : "network request failed",
      "openai-compatible",
      "network",
      { cause: error, timedOut },
    );
  }
}

/** Lists the models the server advertises at GET {baseURL}/models. */
export async function listModels(
  baseUrl: string,
  apiKey: string,
  timeoutMs = MODELS_TIMEOUT_MS,
): Promise<OpenAiModelInfo[]> {
  const url = modelsUrl(baseUrl);
  const pattern = originPattern(baseUrl);
  if (!pattern) {
    throw new TranslationError("base URL must be an http(s) URL without credentials", "openai-compatible", "config");
  }
  if (!(await hasOrigins([pattern]))) {
    throw new TranslationError(
      "host permission for the base URL was not granted",
      "openai-compatible",
      "permission",
    );
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response: Response;
  try {
    response = await fetchWithTimeout(url, { method: "GET", headers }, timeoutMs);
  } catch (error) {
    throw new TranslationError(
      isTimeoutError(error) ? "request timed out" : "network request failed",
      "openai-compatible",
      "network",
      { cause: error },
    );
  }

  if (!response.ok) throw await statusError(response);

  const body: unknown = await response.json().catch(() => null);
  const models = parseModels(body);
  if (models === null) {
    throw new TranslationError("unexpected response shape", "openai-compatible", "unknown");
  }
  return models;
}

function parseModels(body: unknown): OpenAiModelInfo[] | null {
  if (!isRecord(body)) return null;
  const rawList = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : null;
  if (!rawList) return null;
  const seen = new Set<string>();
  const models: OpenAiModelInfo[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) return null;
    const rawId = typeof item.id === "string" ? item.id : typeof item.slug === "string" ? item.slug : null;
    if (rawId === null) return null;
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const info: OpenAiModelInfo = { id };
    const supportedEfforts = parseSupportedEfforts(item);
    if (supportedEfforts !== undefined) info.supportedEfforts = supportedEfforts;
    models.push(info);
  }
  return models;
}

function parseSupportedEfforts(item: Record<string, unknown>): ReasoningEffort[] | undefined {
  const fields = [item.supported_reasoning_levels, item.supported_reasoning_efforts].filter(
    (field): field is unknown[] => Array.isArray(field),
  );
  if (fields.length === 0) return undefined;
  const found = new Set<ReasoningEffort>();
  for (const field of fields) {
    for (const entry of field) {
      const effort = typeof entry === "string" ? entry : isRecord(entry) ? entry.effort : undefined;
      if (isReasoningEffort(effort)) found.add(effort);
    }
  }
  return REASONING_EFFORTS.filter((effort) => found.has(effort));
}

function readContent(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first: unknown = choices[0];
  if (typeof first !== "object" || first === null) return null;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== "object" || message === null) return null;
  const content = (message as { content?: unknown }).content;
  return typeof content === "string" ? content : null;
}

async function statusError(response: Response): Promise<TranslationError> {
  const status = response.status;
  const detail = await readErrorDetail(response);
  const suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) {
    return new TranslationError(`authentication failed (HTTP ${String(status)})${suffix}`, "openai-compatible", "auth");
  }
  if (status === 429) {
    return new TranslationError(`rate limit exceeded (HTTP 429)${suffix}`, "openai-compatible", "rate-limit", {
      retryAfterMs: parseRetryAfterMs(response),
      overloaded: true,
    });
  }
  if (status >= 500) {
    const overloaded = status === 502 || status === 503 || status === 504 || status === 529;
    return new TranslationError(
      `server error (HTTP ${String(status)})${suffix}`,
      "openai-compatible",
      "network",
      overloaded ? { retryAfterMs: parseRetryAfterMs(response), overloaded: true } : undefined,
    );
  }
  return new TranslationError(`request failed (HTTP ${String(status)})${suffix}`, "openai-compatible", "unknown");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

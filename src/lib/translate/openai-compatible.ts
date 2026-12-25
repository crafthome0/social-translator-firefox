import { hasOrigins } from "../permissions";
import { chatCompletionsUrl, modelsUrl, originPattern } from "./endpoint";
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
}

export async function translateBatch(
  texts: readonly string[],
  targetLanguage: string,
  config: OpenAiCompatibleConfig,
  sourceLanguage?: string,
): Promise<TranslateResult[]> {
  if (texts.length === 0) return [];
  if (!config.model.trim()) {
    throw new TranslationError("model is not configured", "openai-compatible", "config");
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

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: translationSystemPrompt(targetLanguage, sourceLanguage) },
          { role: "user", content: JSON.stringify(texts) },
        ],
      }),
    });
  } catch (error) {
    throw new TranslationError("network request failed", "openai-compatible", "network", { cause: error });
  }

  if (!response.ok) throw statusError(response.status);

  const body: unknown = await response.json().catch(() => null);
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

  const explicitSource = sourceLanguage && sourceLanguage !== "auto" ? sourceLanguage : null;
  return items.map((item) => ({
    translated: item.translated,
    sourceLanguage: explicitSource ?? item.sourceLanguage,
    provider: "openai-compatible" as const,
  }));
}

/** Lists the models the server advertises at GET {baseURL}/models. */
export async function listModels(baseUrl: string, apiKey: string): Promise<string[]> {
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
    response = await fetch(url, { method: "GET", headers });
  } catch (error) {
    throw new TranslationError("network request failed", "openai-compatible", "network", { cause: error });
  }

  if (!response.ok) throw statusError(response.status);

  const body: unknown = await response.json().catch(() => null);
  const models = parseModels(body);
  if (models === null) {
    throw new TranslationError("unexpected response shape", "openai-compatible", "unknown");
  }
  return models;
}

function parseModels(body: unknown): string[] | null {
  if (typeof body !== "object" || body === null) return null;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const seen = new Set<string>();
  const models: string[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) return null;
    const id = (item as { id?: unknown }).id;
    if (typeof id !== "string") return null;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    models.push(trimmed);
  }
  return models;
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

function statusError(status: number): TranslationError {
  if (status === 401 || status === 403) {
    return new TranslationError(`authentication failed (HTTP ${String(status)})`, "openai-compatible", "auth");
  }
  if (status === 429) {
    return new TranslationError("rate limit exceeded (HTTP 429)", "openai-compatible", "rate-limit");
  }
  if (status >= 500) {
    return new TranslationError(`server error (HTTP ${String(status)})`, "openai-compatible", "network");
  }
  return new TranslationError(`request failed (HTTP ${String(status)})`, "openai-compatible", "unknown");
}

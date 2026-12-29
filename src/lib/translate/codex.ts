import { ext } from "../browser";
import {
  CODEX_API_BASE,
  getValidTokens,
  hasCodexPermission,
  refreshAfterUnauthorized,
  type CodexTokens,
} from "./codex-auth";
import { isReasoningEffort, REASONING_EFFORTS, type EffortSetting, type ReasoningEffort } from "./effort";
import {
  fetchWithTimeout,
  isTimeoutError,
  MODELS_TIMEOUT_MS,
  parseRetryAfterMs,
  readErrorDetail,
  TRANSLATION_TIMEOUT_MS,
  withTimeout,
} from "./http";
import type { OpenAiModelInfo } from "./openai-compatible";
import { parseTranslatedArray, translationSystemPrompt } from "./prompt";
import { TranslationError, type TranslateResult } from "./types";

/**
 * ChatGPT Codex backend (openai/codex). Endpoint, headers, and request shape
 * follow codex-rs: POST https://chatgpt.com/backend-api/codex/responses with
 * `Authorization: Bearer <access token>`, `chatgpt-account-id`, `originator`,
 * `stream: true`, `store: false`, and developer/user input messages. The
 * response is SSE; output text arrives as `response.output_text.delta` events.
 */
export async function translateBatch(
  texts: readonly string[],
  targetLanguage: string,
  model: string,
  sourceLanguage?: string,
  reasoningEffort?: EffortSetting,
  timeoutMs = TRANSLATION_TIMEOUT_MS,
): Promise<TranslateResult[]> {
  if (texts.length === 0) return [];
  if (!model.trim()) throw new TranslationError("Codex model is not configured", "codex", "config");
  const effort = reasoningEffort ?? "";
  if (effort && !isReasoningEffort(effort)) {
    throw new TranslationError("invalid reasoning effort", "codex", "config");
  }
  if (!(await hasCodexPermission())) {
    throw new TranslationError("Codex host permission not granted", "codex", "permission");
  }

  let tokens = await getValidTokens();
  if (!tokens.accountId) {
    throw new TranslationError("Codex login is missing an account id", "codex", "auth");
  }
  const body = buildRequestBody(model, texts, targetLanguage, sourceLanguage, effort);
  const explicitSource = sourceLanguage && sourceLanguage !== "auto" ? sourceLanguage : null;

  try {
    return await withTimeout(timeoutMs, async (signal) => {
      let response = await postResponses(tokens, body, signal);
      if (response.status === 401) {
        tokens = await refreshAfterUnauthorized(tokens.accessToken);
        response = await postResponses(tokens, body, signal);
      }
      if (!response.ok) throw await statusError(response);

      const content = await readResponseText(response);
      let items: ReturnType<typeof parseTranslatedArray>;
      try {
        items = parseTranslatedArray(content, texts);
      } catch (error) {
        throw new TranslationError(
          error instanceof Error ? error.message : "unexpected response shape",
          "codex",
          "unknown",
        );
      }

      return items.map((item) => ({
        translated: item.translated,
        sourceLanguage: explicitSource ?? item.sourceLanguage,
        provider: "codex" as const,
      }));
    });
  } catch (error) {
    if (error instanceof TranslationError) throw error;
    const timedOut = isTimeoutError(error);
    throw new TranslationError(
      timedOut ? "request timed out" : "network request failed",
      "codex",
      "network",
      { cause: error, timedOut },
    );
  }
}

function buildRequestBody(
  model: string,
  texts: readonly string[],
  targetLanguage: string,
  sourceLanguage?: string,
  reasoningEffort: EffortSetting = "",
): string {
  const body: Record<string, unknown> = {
    model,
    stream: true,
    store: false,
    input: [
      {
        type: "message",
        role: "developer",
        content: [{ type: "input_text", text: translationSystemPrompt(targetLanguage, sourceLanguage) }],
      },
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: JSON.stringify(texts) }],
      },
    ],
  };
  if (reasoningEffort) body.reasoning = { effort: reasoningEffort };
  return JSON.stringify(body);
}

function postResponses(tokens: CodexTokens, body: string, signal: AbortSignal): Promise<Response> {
  return fetch(`${CODEX_API_BASE}/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${tokens.accessToken}`,
      "chatgpt-account-id": tokens.accountId,
      originator: "codex_cli_rs",
    },
    body,
    signal,
  });
}

/**
 * Lists Codex models from the same endpoint openai/codex uses:
 * GET {CODEX_API_BASE}/models?client_version=<version>. Only picker-visible
 * models (`visibility: "list"`) are shown, in the server's priority order.
 */
export async function listModels(timeoutMs = MODELS_TIMEOUT_MS): Promise<OpenAiModelInfo[]> {
  if (!(await hasCodexPermission())) {
    throw new TranslationError("Codex host permission not granted", "codex", "permission");
  }
  let tokens = await getValidTokens();
  if (!tokens.accountId) {
    throw new TranslationError("Codex login is missing an account id", "codex", "auth");
  }
  let response = await getModels(tokens, timeoutMs);
  if (response.status === 401) {
    tokens = await refreshAfterUnauthorized(tokens.accessToken);
    response = await getModels(tokens, timeoutMs);
  }
  if (!response.ok) throw await statusError(response);

  const body: unknown = await response.json().catch(() => null);
  const models = parseCodexModels(body);
  if (models === null) {
    throw new TranslationError("unexpected response shape", "codex", "unknown");
  }
  return models;
}

async function getModels(tokens: CodexTokens, timeoutMs: number): Promise<Response> {
  const manifest = (ext().runtime as { getManifest?: () => { version?: string } }).getManifest?.();
  const version = manifest?.version ?? "0.3.0";
  const url = `${CODEX_API_BASE}/models?client_version=${encodeURIComponent(version)}`;
  try {
    return await fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${tokens.accessToken}`,
          "chatgpt-account-id": tokens.accountId,
          originator: "codex_cli_rs",
        },
      },
      timeoutMs,
    );
  } catch (error) {
    throw new TranslationError(
      isTimeoutError(error) ? "request timed out" : "network request failed",
      "codex",
      "network",
      { cause: error },
    );
  }
}

function parseCodexModels(body: unknown): OpenAiModelInfo[] | null {
  if (!isRecord(body) || !Array.isArray(body.models)) return null;
  const entries: { info: OpenAiModelInfo; priority: number; order: number }[] = [];
  const seen = new Set<string>();
  for (const [order, item] of body.models.entries()) {
    if (!isRecord(item) || typeof item.slug !== "string" || typeof item.visibility !== "string") return null;
    const id = item.slug.trim();
    if (!id || seen.has(id)) continue;
    if (item.visibility !== "list") continue;
    seen.add(id);
    const info: OpenAiModelInfo = { id };
    if (Array.isArray(item.supported_reasoning_levels)) {
      const found = new Set<ReasoningEffort>();
      for (const entry of item.supported_reasoning_levels) {
        const effort = typeof entry === "string" ? entry : isRecord(entry) ? entry.effort : undefined;
        if (isReasoningEffort(effort)) found.add(effort);
      }
      info.supportedEfforts = REASONING_EFFORTS.filter((effort) => found.has(effort));
    }
    const priority =
      typeof item.priority === "number" && Number.isFinite(item.priority)
        ? item.priority
        : Number.MAX_SAFE_INTEGER;
    entries.push({ info, priority, order });
  }
  entries.sort((a, b) => a.priority - b.priority || a.order - b.order);
  return entries.map(({ info }) => info);
}

async function readResponseText(response: Response): Promise<string> {
  const raw = await response.text();
  let deltas = "";
  let completed = "";
  let sawEvent = false;

  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    if (!isRecord(event)) continue;
    sawEvent = true;
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      deltas += event.delta;
    } else if (event.type === "response.completed") {
      completed = extractCompletedText(event.response);
    } else if (event.type === "response.incomplete") {
      throw new TranslationError("Codex response was incomplete", "codex", "unknown");
    } else if (event.type === "response.failed" || event.type === "error") {
      const code = extractErrorCode(event);
      const overloaded = /rate.?limit|overload|too.?many.?requests/i.test(code);
      throw new TranslationError(
        `Codex request failed (${code})`,
        "codex",
        overloaded ? "rate-limit" : "unknown",
        overloaded ? { overloaded: true } : undefined,
      );
    }
  }

  if (!sawEvent) {
    try {
      completed = extractCompletedText(JSON.parse(raw) as unknown);
    } catch {
      // Not JSON either; handled below as an empty response.
    }
  }

  const text = deltas || completed;
  if (!text) throw new TranslationError("Codex returned no text", "codex", "unknown");
  return text;
}

function extractCompletedText(value: unknown): string {
  if (!isRecord(value)) return "";
  if (typeof value.output_text === "string") return value.output_text;
  const output = value.output;
  if (!Array.isArray(output)) return "";
  const parts: string[] = [];
  for (const item of output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue;
    for (const content of item.content) {
      if (isRecord(content) && content.type === "output_text" && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("");
}

function extractErrorCode(event: Record<string, unknown>): string {
  const response = isRecord(event.response) ? event.response : event;
  const error = isRecord(response.error) ? response.error : event.error;
  const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
  return /^[\w.-]{1,60}$/.test(code) ? code : "unknown";
}

async function statusError(response: Response): Promise<TranslationError> {
  const status = response.status;
  const detail = await readErrorDetail(response);
  const suffix = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) {
    return new TranslationError(`Codex authentication failed (HTTP ${String(status)})${suffix}`, "codex", "auth");
  }
  if (status === 429) {
    return new TranslationError(`Codex rate limit exceeded (HTTP 429)${suffix}`, "codex", "rate-limit", {
      retryAfterMs: parseRetryAfterMs(response),
      overloaded: true,
    });
  }
  if (status >= 500) {
    const overloaded = status === 502 || status === 503 || status === 504 || status === 529;
    return new TranslationError(
      `Codex service error (HTTP ${String(status)})${suffix}`,
      "codex",
      "network",
      overloaded ? { retryAfterMs: parseRetryAfterMs(response), overloaded: true } : undefined,
    );
  }
  return new TranslationError(`Codex request failed (HTTP ${String(status)})${suffix}`, "codex", "unknown");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

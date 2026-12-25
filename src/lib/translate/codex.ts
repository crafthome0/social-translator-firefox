import {
  CODEX_API_BASE,
  getValidTokens,
  hasCodexPermission,
  refreshAfterUnauthorized,
  type CodexTokens,
} from "./codex-auth";
import { isReasoningEffort, type EffortSetting } from "./effort";
import { readErrorDetail } from "./http";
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

  let response = await postResponses(tokens, body);
  if (response.status === 401) {
    tokens = await refreshAfterUnauthorized(tokens.accessToken);
    response = await postResponses(tokens, body);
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

  const explicitSource = sourceLanguage && sourceLanguage !== "auto" ? sourceLanguage : null;
  return items.map((item) => ({
    translated: item.translated,
    sourceLanguage: explicitSource ?? item.sourceLanguage,
    provider: "codex" as const,
  }));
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

async function postResponses(tokens: CodexTokens, body: string): Promise<Response> {
  try {
    return await fetch(`${CODEX_API_BASE}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${tokens.accessToken}`,
        "chatgpt-account-id": tokens.accountId,
        originator: "codex_cli_rs",
      },
      body,
    });
  } catch (error) {
    throw new TranslationError("network request failed", "codex", "network", { cause: error });
  }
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
      throw new TranslationError(
        `Codex request failed (${extractErrorCode(event)})`,
        "codex",
        "unknown",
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
    return new TranslationError(`Codex rate limit exceeded (HTTP 429)${suffix}`, "codex", "rate-limit");
  }
  if (status >= 500) {
    return new TranslationError(`Codex service error (HTTP ${String(status)})${suffix}`, "codex", "network");
  }
  return new TranslationError(`Codex request failed (HTTP ${String(status)})${suffix}`, "codex", "unknown");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

import { ext } from "./browser";
import type { CodexLoginStart, CodexStatus } from "./translate/codex-auth";
import type { ProviderId, TranslateResult } from "./translate/types";

/** Typed message channel between content scripts / popup and the background. */

export interface TranslateBatchRequest {
  kind: "translate-batch";
  texts: string[];
  targetLanguage: string;
  /** Omit to detect the source language. */
  sourceLanguage?: string;
  preferredProvider: ProviderId;
}

export interface CodexStatusRequest {
  kind: "codex-status";
}

export interface CodexLoginStartRequest {
  kind: "codex-login-start";
}

export interface CodexLogoutRequest {
  kind: "codex-logout";
}

export interface OpenAiModelsRequest {
  kind: "openai-models";
}

export type BackgroundRequest =
  | TranslateBatchRequest
  | CodexStatusRequest
  | CodexLoginStartRequest
  | CodexLogoutRequest
  | OpenAiModelsRequest;

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

async function request<T>(message: BackgroundRequest): Promise<T> {
  const reply: unknown = await ext().runtime.sendMessage(message);
  if (!isReply<T>(reply)) throw new Error("malformed reply from background page");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value;
}

export function translateBatchInBackground(
  message: Omit<TranslateBatchRequest, "kind">,
): Promise<TranslateResult[]> {
  return request<TranslateResult[]>({ kind: "translate-batch", ...message });
}

export function codexStatus(): Promise<CodexStatus> {
  return request<CodexStatus>({ kind: "codex-status" });
}

export function codexLoginStart(): Promise<CodexLoginStart> {
  return request<CodexLoginStart>({ kind: "codex-login-start" });
}

export function codexLogout(): Promise<void> {
  return request<void>({ kind: "codex-logout" });
}

export function openAiModels(): Promise<string[]> {
  return request<string[]>({ kind: "openai-models" });
}

function isReply<T>(value: unknown): value is Reply<T> {
  return typeof value === "object" && value !== null && "ok" in value;
}

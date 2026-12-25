import type { EffortSetting } from "./effort";
import type { ProviderId } from "./types";

/**
 * Cache keys include the engine, model, and reasoning effort so switching any of
 * them never serves text produced by a different configuration. Settings updates
 * push the active scope here; content scripts load settings before cache access.
 */
export interface CacheScopeState {
  preferredProvider: ProviderId;
  openaiBaseUrl: string;
  openaiModel: string;
  codexModel: string;
  openaiReasoningEffort?: EffortSetting;
  codexReasoningEffort?: EffortSetting;
}

let state: Required<CacheScopeState> = {
  preferredProvider: "google-free",
  openaiBaseUrl: "",
  openaiModel: "",
  codexModel: "",
  openaiReasoningEffort: "",
  codexReasoningEffort: "",
};

export function setCacheScope(next: CacheScopeState): void {
  state = {
    preferredProvider: next.preferredProvider,
    openaiBaseUrl: next.openaiBaseUrl,
    openaiModel: next.openaiModel,
    codexModel: next.codexModel,
    openaiReasoningEffort: next.openaiReasoningEffort ?? "",
    codexReasoningEffort: next.codexReasoningEffort ?? "",
  };
}

export function scopeProvider(provider: string): string {
  if (provider === "openai-compatible") {
    const effort = state.openaiReasoningEffort ? `:${state.openaiReasoningEffort}` : "";
    return `openai-compatible:${state.openaiBaseUrl}:${state.openaiModel}${effort}`;
  }
  if (provider === "codex") {
    const effort = state.codexReasoningEffort ? `:${state.codexReasoningEffort}` : "";
    return `codex:${state.codexModel}${effort}`;
  }
  return provider;
}

/**
 * Content scripts probe the preferred provider and then `google-free` as a
 * fallback. The background no longer falls back, so a cached `google-free`
 * string must not be served when another engine is selected.
 */
export function isAllowedCacheProvider(provider: string): boolean {
  return !(provider === "google-free" && state.preferredProvider !== "google-free");
}

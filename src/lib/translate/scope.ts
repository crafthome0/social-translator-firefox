import type { ProviderId } from "./types";

/**
 * Cache keys include the engine and model so switching engines or models never
 * serves text produced by a different one. Settings updates push the active
 * scope here; content scripts load settings before reading or writing the cache.
 */
export interface CacheScopeState {
  preferredProvider: ProviderId;
  openaiBaseUrl: string;
  openaiModel: string;
  codexModel: string;
}

let state: CacheScopeState = {
  preferredProvider: "google-free",
  openaiBaseUrl: "",
  openaiModel: "",
  codexModel: "",
};

export function setCacheScope(next: CacheScopeState): void {
  state = { ...next };
}

export function scopeProvider(provider: string): string {
  if (provider === "openai-compatible") return `openai-compatible:${state.openaiBaseUrl}:${state.openaiModel}`;
  if (provider === "codex") return `codex:${state.codexModel}`;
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

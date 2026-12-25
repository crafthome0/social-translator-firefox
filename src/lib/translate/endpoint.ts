import { TranslationError } from "./types";

/** Parses a user-entered http(s) base URL, rejecting credentials and other schemes. */
export function parseBaseUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url;
}

export function chatCompletionsUrl(raw: string): URL {
  if (!raw.trim()) {
    throw new TranslationError("base URL is not configured", "openai-compatible", "config");
  }
  const url = parseBaseUrl(raw);
  if (!url) {
    throw new TranslationError("base URL must be an http(s) URL without credentials", "openai-compatible", "config");
  }
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions") ? path : `${path}/chat/completions`;
  url.hash = "";
  return url;
}

/** Model-list endpoint for an OpenAI-compatible base URL. */
export function modelsUrl(raw: string): URL {
  if (!raw.trim()) {
    throw new TranslationError("base URL is not configured", "openai-compatible", "config");
  }
  const url = parseBaseUrl(raw);
  if (!url) {
    throw new TranslationError("base URL must be an http(s) URL without credentials", "openai-compatible", "config");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const suffix = "/chat/completions";
  url.pathname = path.endsWith(suffix)
    ? `${path.slice(0, -suffix.length)}/models`
    : `${path}/models`;
  url.hash = "";
  return url;
}

/** Match pattern for the host; ports are not part of match patterns. */
export function originPattern(raw: string): string | null {
  const url = parseBaseUrl(raw);
  return url ? `${url.protocol}//${url.hostname}/*` : null;
}

/** Exact origin including port, used to bind an API key to the address it was entered for. */
export function originOf(raw: string): string | null {
  const url = parseBaseUrl(raw);
  return url ? url.origin : null;
}

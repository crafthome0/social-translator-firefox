/** BCP 47 language tag. */
export type LanguageTag = string;

export interface TranslateResult {
  translated: string;
  /** Resolved source language — detected when the request omitted one. */
  sourceLanguage: LanguageTag;
  provider: ProviderId;
}

export type ProviderId = "google-free" | "google-official" | "openai-compatible" | "codex";

export const PROVIDER_IDS: readonly ProviderId[] = [
  "google-free",
  "google-official",
  "openai-compatible",
  "codex",
];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

export class TranslationError extends Error {
  /** Delay the server asked for before retrying, in milliseconds. */
  readonly retryAfterMs: number | undefined;
  /** The server is overloaded or rate limiting; retrying later may succeed. */
  readonly overloaded: boolean | undefined;
  /** The request timed out; slow servers may need fewer concurrent requests. */
  readonly timedOut: boolean | undefined;

  constructor(
    message: string,
    readonly provider: ProviderId,
    readonly reason: TranslationErrorReason,
    options?: {
      cause?: unknown;
      retryAfterMs?: number | undefined;
      overloaded?: boolean | undefined;
      timedOut?: boolean | undefined;
    },
  ) {
    super(message, options);
    this.name = "TranslationError";
    this.retryAfterMs = options?.retryAfterMs;
    this.overloaded = options?.overloaded;
    this.timedOut = options?.timedOut;
  }
}

export type TranslationErrorReason =
  /** Provider needs an API key or login that is missing or rejected. */
  | "auth"
  /** Optional host permission for the user-entered address was not granted. */
  | "permission"
  /** Provider settings (base URL, model) are missing or invalid. */
  | "config"
  /** Network / HTTP failure. */
  | "network"
  /** Provider rate limit or quota exceeded. */
  | "rate-limit"
  /** Anything else. */
  | "unknown";

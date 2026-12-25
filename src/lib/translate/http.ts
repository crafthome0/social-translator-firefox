/** Upper bound for one translation HTTP request, so a stalled server releases its slot. */
export const TRANSLATION_TIMEOUT_MS = 30_000;
/** Upper bound for a model-list request; failures fall back to direct typing in the popup. */
export const MODELS_TIMEOUT_MS = 10_000;

/** Runs a request and its response body read under one aborting timeout. */
export async function withTimeout<T>(
  timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const error = new Error("request timed out");
      error.name = "TimeoutError";
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch with an aborting timeout; rejects with a TimeoutError when the server stalls. */
export function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = TRANSLATION_TIMEOUT_MS,
): Promise<Response> {
  return withTimeout(timeoutMs, (signal) => fetch(input, { ...init, signal }));
}

export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Reads a Retry-After header (seconds or HTTP date) as a millisecond delay. */
export function parseRetryAfterMs(response: Response, now = Date.now()): number | undefined {
  const raw = response.headers.get("Retry-After");
  if (raw === null) return undefined;
  const value = raw.trim();
  if (value === "") return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/**
 * Extracts a short, user-safe server error message for request validation failures
 * (400/422), such as a model rejecting the selected reasoning effort.
 */
export async function readErrorDetail(response: Response): Promise<string> {
  if (response.status !== 400 && response.status !== 422) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(await response.text());
  } catch {
    return "";
  }
  if (!isRecord(parsed)) return "";
  const error = isRecord(parsed.error) ? parsed.error : parsed;
  const message = typeof error.message === "string" ? error.message : "";
  const code = typeof error.code === "string" ? error.code : "";
  return (message || code).replace(/\s+/g, " ").trim().slice(0, 200);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

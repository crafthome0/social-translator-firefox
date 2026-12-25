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

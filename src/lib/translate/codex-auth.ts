import { ext } from "../browser";
import { hasOrigins } from "../permissions";
import { vaultDelete, vaultGet, vaultSet } from "../vault";
import { TranslationError } from "./types";

/**
 * ChatGPT Codex OAuth2 via the device authorization flow, as implemented in
 * openai/codex (codex-rs/login/src/device_code_auth.rs). A browser extension
 * cannot open the CLI's localhost callback server, so the device flow is used:
 *
 *   1. POST {issuer}/api/accounts/deviceauth/usercode  {client_id}
 *   2. user enters user_code at {issuer}/codex/device
 *   3. poll POST {issuer}/api/accounts/deviceauth/token  {device_auth_id, user_code}
 *      -> 403/404 while pending, 200 {authorization_code, code_verifier}
 *   4. POST {issuer}/oauth/token (form) authorization_code + PKCE verifier
 *   5. refresh: POST {issuer}/oauth/token (JSON) refresh_token grant
 *
 * Tokens are stored only in the extension-origin vault (IndexedDB) and never sent
 * to content scripts. Older builds kept them in storage.local; reads migrate them.
 */

export const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const CODEX_ISSUER = "https://auth.openai.com";
export const CODEX_VERIFY_URL = `${CODEX_ISSUER}/codex/device`;
export const CODEX_API_BASE = "https://chatgpt.com/backend-api/codex";
export const CODEX_ORIGINS: readonly string[] = [`${CODEX_ISSUER}/*`, "https://chatgpt.com/*"];

const AUTH_KEY = "codexAuth";
const PENDING_KEY = "codexLoginPending";
const DEVICE_TTL_MS = 15 * 60 * 1000;
const REFRESH_MARGIN_MS = 60_000;
const DEFAULT_INTERVAL_MS = 5000;
const REVOKE_TIMEOUT_MS = 10_000;

export interface CodexTokens {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  accountId: string;
  email: string;
  planType: string;
  /** Access-token expiry in ms, or 0 when the token carried no exp claim. */
  expiresAt: number;
}

interface CodexPending {
  deviceAuthId: string;
  userCode: string;
  verificationUrl: string;
  intervalMs: number;
  expiresAt: number;
  error: string;
}

export interface CodexPendingInfo {
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  error: string;
}

export interface CodexStatus {
  loggedIn: boolean;
  email?: string;
  planType?: string;
  pending?: CodexPendingInfo;
}

export interface CodexLoginStart {
  userCode: string;
  verificationUrl: string;
}

interface TokenPayload {
  id_token?: string;
  access_token?: string;
  refresh_token?: string;
}

export async function hasCodexPermission(): Promise<boolean> {
  return hasOrigins(CODEX_ORIGINS);
}

export async function status(): Promise<CodexStatus> {
  const tokens = await readTokens();
  const pending = await readPending();
  let pendingInfo: CodexPendingInfo | undefined;
  if (pending) {
    if (pending.expiresAt <= Date.now()) {
      await clearPendingIf(pending);
    } else {
      pendingInfo = {
        userCode: pending.userCode,
        verificationUrl: pending.verificationUrl,
        expiresAt: pending.expiresAt,
        error: pending.error,
      };
      if (!pending.error) ensurePolling();
    }
  }
  return {
    loggedIn: tokens !== null,
    ...(tokens && tokens.email ? { email: tokens.email } : {}),
    ...(tokens && tokens.planType ? { planType: tokens.planType } : {}),
    ...(pendingInfo ? { pending: pendingInfo } : {}),
  };
}

export async function startLogin(): Promise<CodexLoginStart> {
  if (!(await hasCodexPermission())) {
    throw new TranslationError("Codex host permission not granted", "codex", "permission");
  }
  const existing = await readPending();
  if (existing && existing.expiresAt > Date.now() && !existing.error) {
    ensurePolling();
    return { userCode: existing.userCode, verificationUrl: existing.verificationUrl };
  }

  const generation = authGeneration;
  let response: Response;
  try {
    response = await fetch(`${CODEX_ISSUER}/api/accounts/deviceauth/usercode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: CODEX_CLIENT_ID }),
    });
  } catch (error) {
    throw new TranslationError("device login request failed", "codex", "network", { cause: error });
  }
  if (generation !== authGeneration) {
    throw new TranslationError("Codex login was cancelled", "codex", "auth");
  }
  if (!response.ok) {
    throw new TranslationError(
      `device login start failed (HTTP ${String(response.status)})`,
      "codex",
      response.status === 429 ? "rate-limit" : "network",
    );
  }
  const body: unknown = await response.json().catch(() => null);
  const parsed = parseUserCode(body);
  if (!parsed) {
    throw new TranslationError("device login returned an unexpected response", "codex", "unknown");
  }
  if (generation !== authGeneration) {
    throw new TranslationError("Codex login was cancelled", "codex", "auth");
  }

  const pending: CodexPending = {
    deviceAuthId: parsed.deviceAuthId,
    userCode: parsed.userCode,
    verificationUrl: CODEX_VERIFY_URL,
    intervalMs: parsed.intervalMs,
    expiresAt: Date.now() + DEVICE_TTL_MS,
    error: "",
  };
  await vaultSet(PENDING_KEY, pending);
  if (generation !== authGeneration) {
    await clearPendingIf(pending);
    throw new TranslationError("Codex login was cancelled", "codex", "auth");
  }
  ensurePolling();
  return { userCode: pending.userCode, verificationUrl: pending.verificationUrl };
}

export async function logout(): Promise<void> {
  // Bump first so any in-flight exchange or refresh discards its result.
  authGeneration += 1;
  const tokens = await readTokens();
  await vaultDelete(AUTH_KEY);
  await vaultDelete(PENDING_KEY);
  if (!tokens?.refreshToken) return;
  try {
    await fetch(`${CODEX_ISSUER}/oauth/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: tokens.refreshToken,
        token_type_hint: "refresh_token",
        client_id: CODEX_CLIENT_ID,
      }),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
  } catch {
    // Local logout stands even when the server cannot be reached.
  }
}

export async function resumePendingLogin(): Promise<void> {
  // Touching tokens migrates legacy storage.local records on startup.
  await readTokens();
  const pending = await readPending();
  if (!pending) return;
  if (pending.expiresAt <= Date.now()) {
    await clearPendingIf(pending);
    return;
  }
  if (!pending.error) ensurePolling();
}

export async function getValidTokens(): Promise<CodexTokens> {
  const tokens = await readTokens();
  if (!tokens) throw new TranslationError("Codex is not logged in", "codex", "auth");
  if (tokens.expiresAt > 0 && tokens.expiresAt - Date.now() <= REFRESH_MARGIN_MS) {
    return refreshTokens("proactive_expiry");
  }
  return tokens;
}

export async function refreshAfterUnauthorized(rejectedAccessToken: string): Promise<CodexTokens> {
  const current = await readTokens();
  if (!current) throw new TranslationError("Codex is not logged in", "codex", "auth");
  if (current.accessToken !== rejectedAccessToken) return current;
  return refreshTokens("unauthorized_recovery");
}

let refreshInFlight: Promise<CodexTokens> | null = null;

export function refreshTokens(
  reason: "proactive_expiry" | "unauthorized_recovery" = "proactive_expiry",
): Promise<CodexTokens> {
  refreshInFlight ??= doRefresh(reason).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function doRefresh(reason: string): Promise<CodexTokens> {
  const generation = authGeneration;
  const current = await readTokens();
  if (!current || !current.refreshToken || generation !== authGeneration) {
    throw new TranslationError("Codex is not logged in", "codex", "auth");
  }

  let response: Response;
  try {
    response = await fetch(`${CODEX_ISSUER}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        client_id: CODEX_CLIENT_ID,
        refresh_token: current.refreshToken,
        refresh_reason: reason,
      }),
    });
  } catch (error) {
    throw new TranslationError("Codex token refresh failed", "codex", "network", { cause: error });
  }

  if (!response.ok) {
    if (response.status === 400 || response.status === 401) {
      await clearTokensIfRefreshToken(current.refreshToken);
      throw new TranslationError("Codex login expired; sign in again", "codex", "auth");
    }
    throw new TranslationError(
      `Codex token refresh failed (HTTP ${String(response.status)})`,
      "codex",
      response.status === 429 ? "rate-limit" : "network",
    );
  }

  const payload = parseTokenPayload(await response.json().catch(() => null));
  if (!payload || (!payload.access_token && !payload.refresh_token && !payload.id_token)) {
    throw new TranslationError("Codex token refresh returned an unexpected response", "codex", "unknown");
  }

  const latest = await readTokens();
  if (!latest || latest.refreshToken !== current.refreshToken || generation !== authGeneration) {
    // Logged out or re-logged in while the request was in flight; discard.
    throw new TranslationError("Codex is not logged in", "codex", "auth");
  }

  const tokens = buildTokens(
    payload.id_token ?? latest.idToken,
    payload.access_token ?? latest.accessToken,
    payload.refresh_token ?? latest.refreshToken,
    latest,
  );
  if (!(await writeTokensIfCurrent(tokens, generation))) {
    throw new TranslationError("Codex is not logged in", "codex", "auth");
  }
  return tokens;
}

let authGeneration = 0;
let pollLoop: Promise<void> | null = null;
let pollAgain = false;

function ensurePolling(): void {
  if (pollLoop) {
    pollAgain = true;
    return;
  }
  pollLoop = pollLoopRun()
    .catch(() => {})
    .finally(() => {
      pollLoop = null;
      if (pollAgain) {
        pollAgain = false;
        ensurePolling();
      }
    });
}

async function pollLoopRun(): Promise<void> {
  for (;;) {
    const generation = authGeneration;
    const pending = await readPending();
    if (!pending || pending.error) return;
    if (pending.expiresAt <= Date.now()) {
      await clearPendingIf(pending);
      return;
    }
    await sleep(Math.min(pending.intervalMs, Math.max(0, pending.expiresAt - Date.now())));
    // Touching storage every tick keeps the MV3 worker alive during a login wait.
    await ext().storage.local.get(PENDING_KEY);
    if (generation !== authGeneration) return;
    const current = await readPending();
    if (!current || current.error) return;
    if (current.deviceAuthId !== pending.deviceAuthId) continue;
    if (current.expiresAt <= Date.now()) {
      await clearPendingIf(current);
      return;
    }

    let response: Response;
    try {
      response = await fetch(`${CODEX_ISSUER}/api/accounts/deviceauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_auth_id: current.deviceAuthId,
          user_code: current.userCode,
        }),
      });
    } catch {
      // Transient network failure: keep polling until the code expires.
      continue;
    }
    if (generation !== authGeneration) return;
    if (response.status === 403 || response.status === 404) continue;
    if (!response.ok) {
      await setPendingError(current, `HTTP ${String(response.status)}`);
      return;
    }

    const code = parseDeviceToken(await response.json().catch(() => null));
    if (!code) {
      await setPendingError(current, "unexpected response");
      return;
    }

    try {
      const tokens = await exchangeDeviceCode(code.authorizationCode, code.codeVerifier);
      if (generation !== authGeneration) return;
      const still = await readPending();
      if (!still || still.deviceAuthId !== current.deviceAuthId) return;
      if (!(await writeTokensIfCurrent(tokens, generation))) return;
      await clearPendingIf(current);
      return;
    } catch (error) {
      await setPendingError(current, error instanceof Error ? error.message : "token exchange failed");
      return;
    }
  }
}

async function exchangeDeviceCode(code: string, codeVerifier: string): Promise<CodexTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CODEX_CLIENT_ID,
    code,
    redirect_uri: `${CODEX_ISSUER}/deviceauth/callback`,
    code_verifier: codeVerifier,
  });
  let response: Response;
  try {
    response = await fetch(`${CODEX_ISSUER}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch {
    throw new Error("token exchange network failed");
  }
  if (!response.ok) throw new Error(`token exchange failed (HTTP ${String(response.status)})`);
  const payload = parseTokenPayload(await response.json().catch(() => null));
  if (!payload || !payload.access_token || !payload.refresh_token) {
    throw new Error("token exchange returned an unexpected response");
  }
  const tokens = buildTokens(payload.id_token ?? "", payload.access_token, payload.refresh_token);
  if (!tokens.accountId) throw new Error("token response is missing an account id");
  return tokens;
}

async function readTokens(): Promise<CodexTokens | null> {
  return parseTokens(await vaultGet(AUTH_KEY));
}

async function writeTokensIfCurrent(tokens: CodexTokens, generation: number): Promise<boolean> {
  if (generation !== authGeneration) return false;
  await vaultSet(AUTH_KEY, tokens);
  if (generation !== authGeneration) {
    // Logout raced with the write: remove what we just stored.
    await clearTokensIfRefreshToken(tokens.refreshToken);
    return false;
  }
  return true;
}

async function clearTokensIfRefreshToken(refreshToken: string): Promise<void> {
  const current = await readTokens();
  if (current && current.refreshToken === refreshToken) {
    await vaultDelete(AUTH_KEY);
  }
}

async function readPending(): Promise<CodexPending | null> {
  return parsePending(await vaultGet(PENDING_KEY));
}

async function clearPendingIf(match: CodexPending): Promise<void> {
  const current = await readPending();
  if (current && current.deviceAuthId === match.deviceAuthId) {
    await vaultDelete(PENDING_KEY);
  }
}

async function setPendingError(match: CodexPending, message: string): Promise<void> {
  const current = await readPending();
  if (!current || current.deviceAuthId !== match.deviceAuthId) return;
  await vaultSet(PENDING_KEY, { ...current, error: message });
}

function parseUserCode(value: unknown): { deviceAuthId: string; userCode: string; intervalMs: number } | null {
  if (!isRecord(value)) return null;
  const deviceAuthId = str(value.device_auth_id);
  const userCode = str(value.user_code) || str(value.usercode);
  if (!deviceAuthId || !userCode) return null;
  const rawInterval = typeof value.interval === "number" ? value.interval : Number(str(value.interval));
  const intervalMs =
    Number.isFinite(rawInterval) && rawInterval >= 0
      ? Math.max(10, rawInterval * 1000)
      : DEFAULT_INTERVAL_MS;
  return { deviceAuthId, userCode, intervalMs };
}

function parseDeviceToken(
  value: unknown,
): { authorizationCode: string; codeVerifier: string } | null {
  if (!isRecord(value)) return null;
  const authorizationCode = str(value.authorization_code);
  const codeVerifier = str(value.code_verifier);
  if (!authorizationCode || !codeVerifier) return null;
  return { authorizationCode, codeVerifier };
}

function parseTokenPayload(value: unknown): TokenPayload | null {
  if (!isRecord(value)) return null;
  const payload: TokenPayload = {};
  if (typeof value.id_token === "string") payload.id_token = value.id_token;
  if (typeof value.access_token === "string") payload.access_token = value.access_token;
  if (typeof value.refresh_token === "string") payload.refresh_token = value.refresh_token;
  return payload;
}

function parseTokens(value: unknown): CodexTokens | null {
  if (!isRecord(value)) return null;
  const accessToken = str(value.accessToken);
  const refreshToken = str(value.refreshToken);
  if (!accessToken || !refreshToken) return null;
  return {
    accessToken,
    refreshToken,
    idToken: str(value.idToken),
    accountId: str(value.accountId),
    email: str(value.email),
    planType: str(value.planType),
    expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : 0,
  };
}

function parsePending(value: unknown): CodexPending | null {
  if (!isRecord(value)) return null;
  const deviceAuthId = str(value.deviceAuthId);
  const userCode = str(value.userCode);
  const verificationUrl = str(value.verificationUrl);
  if (!deviceAuthId || !userCode || !verificationUrl) return null;
  if (typeof value.intervalMs !== "number" || typeof value.expiresAt !== "number") return null;
  return {
    deviceAuthId,
    userCode,
    verificationUrl,
    intervalMs: value.intervalMs,
    expiresAt: value.expiresAt,
    error: str(value.error),
  };
}

function buildTokens(
  idToken: string,
  accessToken: string,
  refreshToken: string,
  fallback?: CodexTokens,
): CodexTokens {
  const idClaims = claimsOf(idToken);
  const accessClaims = claimsOf(accessToken);
  const idAuth = authClaims(idClaims);
  const accessAuth = authClaims(accessClaims);
  const accountId =
    str(idAuth.chatgpt_account_id) || str(accessAuth.chatgpt_account_id) || fallback?.accountId || "";
  const email =
    str(idClaims?.email) || str(profileClaims(idClaims).email) || fallback?.email || "";
  const planType =
    str(idAuth.chatgpt_plan_type) || str(accessAuth.chatgpt_plan_type) || fallback?.planType || "";
  const exp =
    typeof accessClaims?.exp === "number"
      ? accessClaims.exp
      : typeof idClaims?.exp === "number"
        ? idClaims.exp
        : undefined;
  const expiresAt = exp !== undefined ? exp * 1000 : (fallback?.expiresAt ?? 0);
  return { accessToken, refreshToken, idToken, accountId, email, planType, expiresAt };
}

function claimsOf(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function authClaims(claims: Record<string, unknown> | null): Record<string, unknown> {
  return recordField(claims, "https://api.openai.com/auth");
}

function profileClaims(claims: Record<string, unknown> | null): Record<string, unknown> {
  return recordField(claims, "https://api.openai.com/profile");
}

function recordField(record: Record<string, unknown> | null, key: string): Record<string, unknown> {
  const value = record?.[key];
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

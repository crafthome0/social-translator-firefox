import { beforeEach, describe, expect, test } from "bun:test";
import {
  CODEX_CLIENT_ID,
  CODEX_ISSUER,
  CODEX_VERIFY_URL,
  getValidTokens,
  logout,
  refreshAfterUnauthorized,
  refreshTokens,
  resumePendingLogin,
  startLogin,
  status,
} from "../src/lib/translate/codex-auth";
import { TranslationError } from "../src/lib/translate/types";
import { vaultGet, vaultSet } from "../src/lib/vault";
import {
  authPayload,
  clearVault,
  installBrowser,
  installFetch,
  jsonResponse,
  jwt,
  sleep,
  waitFor,
  type BrowserEnv,
} from "./helpers";

let env: BrowserEnv;

beforeEach(async () => {
  await clearVault();
  env = installBrowser();
  // Never let a test reach the real network (logout revokes by fetch).
  installFetch(() => jsonResponse({}));
});

const storedTokens = (overrides: Record<string, unknown> = {}) => ({
  accessToken: "old-access",
  refreshToken: "refresh-1",
  idToken: jwt(authPayload()),
  accountId: "acct-1",
  email: "user@example.com",
  planType: "plus",
  expiresAt: Date.now() + 3_600_000,
  ...overrides,
});

const storedPending = (overrides: Record<string, unknown> = {}) => ({
  deviceAuthId: "dev-1",
  userCode: "CODE",
  verificationUrl: CODEX_VERIFY_URL,
  intervalMs: 10,
  expiresAt: Date.now() + 60_000,
  error: "",
  ...overrides,
});

describe("codex device login", () => {
  test("requests a device code, polls until authorized, exchanges the code, and stores tokens only in the vault", async () => {
    const idToken = jwt(authPayload({ accountId: "acct-42", email: "a@b.c", plan: "pro" }));
    const accessToken = jwt(authPayload({ accountId: "acct-42", expSeconds: Math.floor(Date.now() / 1000) + 3600 }));
    let polls = 0;
    const calls = installFetch((url, init) => {
      if (url === `${CODEX_ISSUER}/api/accounts/deviceauth/usercode`) {
        expect(JSON.parse(String(init.body))).toEqual({ client_id: CODEX_CLIENT_ID });
        return jsonResponse({ device_auth_id: "dev-1", user_code: "ABCD-EFGH", interval: "0.01" });
      }
      if (url === `${CODEX_ISSUER}/api/accounts/deviceauth/token`) {
        polls += 1;
        if (polls === 1) return new Response("", { status: 403 });
        return jsonResponse({ authorization_code: "auth-code", code_challenge: "ch", code_verifier: "verifier-1" });
      }
      if (url === `${CODEX_ISSUER}/oauth/token`) {
        const form = new URLSearchParams(String(init.body));
        expect(form.get("grant_type")).toBe("authorization_code");
        expect(form.get("client_id")).toBe(CODEX_CLIENT_ID);
        expect(form.get("code")).toBe("auth-code");
        expect(form.get("redirect_uri")).toBe(`${CODEX_ISSUER}/deviceauth/callback`);
        expect(form.get("code_verifier")).toBe("verifier-1");
        expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "refresh-1" });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const started = await startLogin();
    expect(started).toEqual({ userCode: "ABCD-EFGH", verificationUrl: CODEX_VERIFY_URL });

    await waitFor(async () => (await vaultGet("codexAuth")) !== undefined);
    expect(polls).toBe(2);
    const stored = (await vaultGet("codexAuth")) as Record<string, unknown>;
    expect(stored.accountId).toBe("acct-42");
    expect(stored.email).toBe("a@b.c");
    expect(stored.planType).toBe("pro");
    expect(stored.refreshToken).toBe("refresh-1");
    expect(await vaultGet("codexLoginPending")).toBeUndefined();
    expect(env.local.data.codexAuth).toBeUndefined();
    expect(env.local.data.codexLoginPending).toBeUndefined();
    expect(env.sync.data).toEqual({});

    const current = await status();
    expect(current).toEqual({ loggedIn: true, email: "a@b.c", planType: "pro" });
    expect(JSON.stringify(current)).not.toContain("refresh-1");
    expect(JSON.stringify(current)).not.toContain(accessToken);
    expect(calls.length).toBeGreaterThanOrEqual(4);
  });

  test("migrates legacy tokens out of storage.local", async () => {
    env.local.data.codexAuth = storedTokens({ accessToken: "legacy-access" });
    expect(await status()).toEqual({ loggedIn: true, email: "user@example.com", planType: "plus" });
    expect(env.local.data.codexAuth).toBeUndefined();
    expect(await vaultGet("codexAuth")).toMatchObject({ accessToken: "legacy-access" });
  });

  test("refuses to start without the Codex host permission", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    const calls = installFetch(() => jsonResponse({}));
    const error = await startLogin().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });

  test("records a login error in pending state and stops polling", async () => {
    installFetch((url) => {
      if (url.endsWith("/deviceauth/usercode")) {
        return jsonResponse({ device_auth_id: "dev-2", user_code: "CODE", interval: "0.01" });
      }
      return new Response("", { status: 500 });
    });
    await startLogin();
    await waitFor(async () => {
      const current = await status();
      return current.pending?.error !== undefined && current.pending.error.length > 0;
    });
    const current = await status();
    expect(current.loggedIn).toBe(false);
    expect(current.pending?.userCode).toBe("CODE");
    expect(current.pending?.error).toContain("500");
  });

  test("retries login right after a failed or cancelled attempt", async () => {
    let usercodeCalls = 0;
    let tokenShouldFail = true;
    const polledDevices: string[] = [];
    const idToken = jwt(authPayload());
    const accessToken = jwt(authPayload());
    installFetch((url, init) => {
      if (url.endsWith("/deviceauth/usercode")) {
        usercodeCalls += 1;
        return jsonResponse({ device_auth_id: `dev-${usercodeCalls}`, user_code: `CODE-${usercodeCalls}`, interval: "0.01" });
      }
      if (url.endsWith("/deviceauth/token")) {
        const body = JSON.parse(String(init.body)) as { device_auth_id: string };
        polledDevices.push(body.device_auth_id);
        if (tokenShouldFail) return new Response("", { status: 500 });
        return jsonResponse({ authorization_code: "c", code_challenge: "x", code_verifier: "v" });
      }
      if (url.endsWith("/oauth/token")) {
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "refresh-2" });
      }
      if (url.endsWith("/oauth/revoke")) return jsonResponse({});
      throw new Error(`unexpected ${url}`);
    });

    await startLogin();
    await waitFor(async () => {
      const pending = (await status()).pending;
      return pending !== undefined && pending.error.length > 0;
    });
    tokenShouldFail = false;
    const second = await startLogin();
    expect(second.userCode).toBe("CODE-2");
    await waitFor(async () => (await vaultGet("codexAuth")) !== undefined);
    expect(polledDevices).toContain("dev-2");

    // Cancel while the poll loop is sleeping, then log in again immediately.
    await logout();
    await vaultSet("codexAuth", storedTokens());
    await logout();
    usercodeCalls = 0;
    installFetch((url, init) => {
      if (url.endsWith("/deviceauth/usercode")) {
        usercodeCalls += 1;
        return jsonResponse({
          device_auth_id: `cancel-${usercodeCalls}`,
          user_code: `CODE-${usercodeCalls}`,
          interval: usercodeCalls === 1 ? "0.15" : "0.01",
        });
      }
      if (url.endsWith("/deviceauth/token")) {
        const body = JSON.parse(String(init.body)) as { device_auth_id: string };
        polledDevices.push(body.device_auth_id);
        return jsonResponse({ authorization_code: "c", code_challenge: "x", code_verifier: "v" });
      }
      if (url.endsWith("/oauth/token")) {
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "refresh-3" });
      }
      if (url.endsWith("/oauth/revoke")) return jsonResponse({});
      throw new Error(`unexpected ${url}`);
    });
    await startLogin();
    await logout();
    const third = await startLogin();
    expect(third.userCode).toBe("CODE-2");
    await waitFor(async () => (await vaultGet("codexAuth")) !== undefined, 2000);
    expect(polledDevices).toContain("cancel-2");
  });

  test("keeps polling through transient network errors until the login expires", async () => {
    let tokenCalls = 0;
    const idToken = jwt(authPayload());
    const accessToken = jwt(authPayload());
    installFetch((url) => {
      if (url.endsWith("/deviceauth/usercode")) {
        return jsonResponse({ device_auth_id: "dev-net", user_code: "CODE", interval: "0.01" });
      }
      if (url.endsWith("/deviceauth/token")) {
        tokenCalls += 1;
        if (tokenCalls === 1) throw new TypeError("network down");
        if (tokenCalls === 2) return new Response("", { status: 403 });
        return jsonResponse({ authorization_code: "c", code_challenge: "x", code_verifier: "v" });
      }
      if (url.endsWith("/oauth/token")) {
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "refresh-4" });
      }
      throw new Error(`unexpected ${url}`);
    });
    await startLogin();
    await waitFor(async () => (await vaultGet("codexAuth")) !== undefined);
    expect(tokenCalls).toBeGreaterThanOrEqual(3);
    expect((await status()).pending).toBeUndefined();
  });

  test("discards tokens that arrive after logout during the token exchange", async () => {
    let releaseExchange!: () => void;
    const exchangeGate = new Promise<void>((resolve) => {
      releaseExchange = resolve;
    });
    let exchangeStarted!: () => void;
    const exchangeStartedPromise = new Promise<void>((resolve) => {
      exchangeStarted = resolve;
    });
    const idToken = jwt(authPayload());
    const accessToken = jwt(authPayload());
    installFetch(async (url) => {
      if (url.endsWith("/deviceauth/usercode")) {
        return jsonResponse({ device_auth_id: "dev-race", user_code: "CODE", interval: "0.01" });
      }
      if (url.endsWith("/deviceauth/token")) {
        return jsonResponse({ authorization_code: "c", code_challenge: "x", code_verifier: "v" });
      }
      if (url.endsWith("/oauth/token")) {
        exchangeStarted();
        await exchangeGate;
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "refresh-race" });
      }
      if (url.endsWith("/oauth/revoke")) return jsonResponse({});
      throw new Error(`unexpected ${url}`);
    });
    await startLogin();
    await exchangeStartedPromise;
    await logout();
    releaseExchange();
    await sleep(30);
    expect(await vaultGet("codexAuth")).toBeUndefined();
    expect(await vaultGet("codexLoginPending")).toBeUndefined();
    expect(await status()).toEqual({ loggedIn: false });
  });
});

describe("codex token refresh", () => {
  test("runs only one refresh at a time", async () => {
    await vaultSet("codexAuth", storedTokens({ expiresAt: Date.now() - 1000 }));
    const newAccess = jwt(authPayload());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = installFetch(async () => {
      await gate;
      return jsonResponse({ access_token: newAccess, refresh_token: "refresh-2" });
    });
    const first = getValidTokens();
    const second = getValidTokens();
    await sleep(5);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.accessToken).toBe(newAccess);
    expect(b.accessToken).toBe(newAccess);
    expect(calls).toHaveLength(1);
    expect(await vaultGet("codexAuth")).toMatchObject({ refreshToken: "refresh-2" });
  });

  test("refreshAfterUnauthorized skips refresh when tokens already changed", async () => {
    await vaultSet("codexAuth", storedTokens({ accessToken: "new-access" }));
    const calls = installFetch(() => jsonResponse({}));
    const tokens = await refreshAfterUnauthorized("old-access");
    expect(tokens.accessToken).toBe("new-access");
    expect(calls).toHaveLength(0);
  });

  test("clears tokens when refresh is permanently rejected", async () => {
    await vaultSet("codexAuth", storedTokens({ expiresAt: Date.now() - 1000 }));
    installFetch(() => new Response("", { status: 400 }));
    const error = await refreshTokens().catch((e: unknown) => e);
    expect((error as TranslationError).reason).toBe("auth");
    expect(await vaultGet("codexAuth")).toBeUndefined();
  });

  test("does not revive tokens when logout happens during refresh", async () => {
    await vaultSet("codexAuth", storedTokens({ expiresAt: Date.now() - 1000 }));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refreshStarted!: () => void;
    const refreshStartedPromise = new Promise<void>((resolve) => {
      refreshStarted = resolve;
    });
    const newAccess = jwt(authPayload());
    const calls = installFetch(async (url) => {
      if (url.endsWith("/oauth/token")) {
        refreshStarted();
        await gate;
        return jsonResponse({ access_token: newAccess, refresh_token: "refresh-9" });
      }
      if (url.endsWith("/oauth/revoke")) return jsonResponse({});
      throw new Error(`unexpected ${url}`);
    });
    const pending = refreshTokens().catch((e: unknown) => e);
    await refreshStartedPromise;
    await logout();
    release();
    const result = await pending;
    expect(result).toBeInstanceOf(TranslationError);
    expect((result as TranslationError).reason).toBe("auth");
    expect(await vaultGet("codexAuth")).toBeUndefined();
    expect(calls.some((call) => call.url.endsWith("/oauth/revoke"))).toBe(true);
  });

  test("logout revokes the refresh token on the server and deletes local state", async () => {
    await vaultSet("codexAuth", storedTokens());
    await vaultSet("codexLoginPending", storedPending());
    const calls = installFetch(() => jsonResponse({}));
    await logout();
    expect(await vaultGet("codexAuth")).toBeUndefined();
    expect(await vaultGet("codexLoginPending")).toBeUndefined();
    expect(await status()).toEqual({ loggedIn: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${CODEX_ISSUER}/oauth/revoke`);
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      token: "refresh-1",
      token_type_hint: "refresh_token",
      client_id: CODEX_CLIENT_ID,
    });
  });

  test("logout still clears local state when revocation fails", async () => {
    await vaultSet("codexAuth", storedTokens());
    installFetch(() => {
      throw new TypeError("offline");
    });
    await logout();
    expect(await vaultGet("codexAuth")).toBeUndefined();
    expect(await status()).toEqual({ loggedIn: false });
  });

  test("resumePendingLogin restarts polling for a stored pending login", async () => {
    const idToken = jwt(authPayload());
    const accessToken = jwt(authPayload());
    installFetch((url) => {
      if (url.endsWith("/deviceauth/token")) {
        return jsonResponse({ authorization_code: "c", code_challenge: "x", code_verifier: "v" });
      }
      if (url.endsWith("/oauth/token")) {
        return jsonResponse({ id_token: idToken, access_token: accessToken, refresh_token: "r" });
      }
      throw new Error(`unexpected ${url}`);
    });
    await vaultSet("codexLoginPending", storedPending({ deviceAuthId: "dev-resume", intervalMs: 10 }));
    await resumePendingLogin();
    await waitFor(async () => (await vaultGet("codexAuth")) !== undefined);
    expect(await status()).toEqual({ loggedIn: true, email: "user@example.com", planType: "plus" });
  });
});

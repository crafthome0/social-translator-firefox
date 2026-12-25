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
import {
  authPayload,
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
  await logout();
  env = installBrowser();
});

describe("codex device login", () => {
  test("requests a device code, polls until authorized, exchanges the code, and stores tokens only in local", async () => {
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

    await waitFor(() => env.local.data.codexAuth !== undefined);
    expect(polls).toBe(2);
    const stored = env.local.data.codexAuth as Record<string, unknown>;
    expect(stored.accountId).toBe("acct-42");
    expect(stored.email).toBe("a@b.c");
    expect(stored.planType).toBe("pro");
    expect(stored.refreshToken).toBe("refresh-1");
    expect(env.local.data.codexLoginPending).toBeUndefined();
    expect(env.sync.data).toEqual({});

    const current = await status();
    expect(current).toEqual({ loggedIn: true, email: "a@b.c", planType: "pro" });
    expect(JSON.stringify(current)).not.toContain("refresh-1");
    expect(JSON.stringify(current)).not.toContain(accessToken);
    expect(calls.length).toBeGreaterThanOrEqual(4);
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
});

describe("codex token refresh", () => {
  function seed(overrides: Record<string, unknown> = {}) {
    env.local.data.codexAuth = {
      accessToken: "old-access",
      refreshToken: "refresh-1",
      idToken: jwt(authPayload()),
      accountId: "acct-1",
      email: "user@example.com",
      planType: "plus",
      expiresAt: Date.now() + 3_600_000,
      ...overrides,
    };
  }

  test("runs only one refresh at a time", async () => {
    seed({ expiresAt: Date.now() - 1000 });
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
    expect((env.local.data.codexAuth as Record<string, unknown>).refreshToken).toBe("refresh-2");
  });

  test("refreshAfterUnauthorized skips refresh when tokens already changed", async () => {
    seed({ accessToken: "new-access" });
    const calls = installFetch(() => jsonResponse({}));
    const tokens = await refreshAfterUnauthorized("old-access");
    expect(tokens.accessToken).toBe("new-access");
    expect(calls).toHaveLength(0);
  });

  test("clears tokens when refresh is permanently rejected", async () => {
    seed({ expiresAt: Date.now() - 1000 });
    installFetch(() => new Response("", { status: 400 }));
    const error = await refreshTokens().catch((e: unknown) => e);
    expect((error as TranslationError).reason).toBe("auth");
    expect(env.local.data.codexAuth).toBeUndefined();
  });

  test("logout deletes tokens and pending login state", async () => {
    seed();
    env.local.data.codexLoginPending = {
      deviceAuthId: "d",
      userCode: "U",
      verificationUrl: CODEX_VERIFY_URL,
      intervalMs: 5000,
      expiresAt: Date.now() + 60000,
      error: "",
    };
    await logout();
    expect(env.local.data.codexAuth).toBeUndefined();
    expect(env.local.data.codexLoginPending).toBeUndefined();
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
    env.local.data.codexLoginPending = {
      deviceAuthId: "dev-resume",
      userCode: "CODE",
      verificationUrl: CODEX_VERIFY_URL,
      intervalMs: 10,
      expiresAt: Date.now() + 60000,
      error: "",
    };
    await resumePendingLogin();
    await waitFor(() => env.local.data.codexAuth !== undefined);
    expect(await status()).toEqual({ loggedIn: true, email: "user@example.com", planType: "plus" });
  });
});

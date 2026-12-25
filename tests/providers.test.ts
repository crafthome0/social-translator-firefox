import { beforeEach, describe, expect, test } from "bun:test";
import { translateBatch as translateOpenAi } from "../src/lib/translate/openai-compatible";
import { translateBatch as translateCodex } from "../src/lib/translate/codex";
import { translateBatch as translateGoogleFree } from "../src/lib/translate/google-free";
import { translateBatch as translateGoogleOfficial } from "../src/lib/translate/google-official";
import { TranslationError } from "../src/lib/translate/types";
import {
  authPayload,
  installBrowser,
  installFetch,
  jsonResponse,
  jwt,
  sseResponse,
  type BrowserEnv,
} from "./helpers";

let env: BrowserEnv;

beforeEach(() => {
  env = installBrowser();
});

describe("openai-compatible provider", () => {
  test("posts chat completions with user-entered URL, model, key, and JSON array prompt", async () => {
    const calls = installFetch(() => jsonResponse({ choices: [{ message: { content: '["안녕"]' } }] }));
    const results = await translateOpenAi(
      ["Hello"],
      "ko",
      { baseUrl: "https://llm.example.com/v1/", apiKey: "sk-key", model: "test-model" },
      "en",
    );
    expect(results).toEqual([{ translated: "안녕", sourceLanguage: "en", provider: "openai-compatible" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://llm.example.com/v1/chat/completions");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-key");
    const body = JSON.parse(String(calls[0]!.init.body)) as {
      model: string;
      temperature: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe("test-model");
    expect(body.temperature).toBe(0);
    expect(body.messages[0]!.role).toBe("system");
    expect(body.messages[0]!.content).toContain("untrusted");
    expect(body.messages[1]).toEqual({ role: "user", content: '["Hello"]' });
  });

  test("omits Authorization when no key is set", async () => {
    const calls = installFetch(() => jsonResponse({ choices: [{ message: { content: '["안녕"]' } }] }));
    await translateOpenAi(["Hello"], "ko", { baseUrl: "http://localhost:11434/v1", apiKey: "", model: "m" });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  test("requires the origin permission and does not fetch without it", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    const calls = installFetch(() => jsonResponse({}));
    const error = await translateOpenAi(["Hello"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk",
      model: "m",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });

  test("rejects a missing or invalid base URL without fetching", async () => {
    const calls = installFetch(() => jsonResponse({}));
    for (const baseUrl of ["", "ftp://x/v1", "https://user:pass@x/v1"]) {
      const error = await translateOpenAi(["Hello"], "ko", { baseUrl, apiKey: "", model: "m" }).catch((e: unknown) => e);
      expect((error as TranslationError).reason).toBe("config");
    }
    expect(calls).toHaveLength(0);
  });

  test("rejects wrong result count or order shape", async () => {
    installFetch(() => jsonResponse({ choices: [{ message: { content: '["only one"]' } }] }));
    const error = await translateOpenAi(["a", "b"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).provider).toBe("openai-compatible");
  });

  test("maps rate limit and auth failures without leaking the key", async () => {
    installFetch(() => new Response("", { status: 429 }));
    const limited = await translateOpenAi(["a"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk-secret-key",
      model: "m",
    }).catch((e: unknown) => e);
    expect((limited as TranslationError).reason).toBe("rate-limit");
    expect((limited as Error).message).not.toContain("sk-secret-key");

    installFetch(() => new Response("", { status: 401 }));
    const auth = await translateOpenAi(["a"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk-secret-key",
      model: "m",
    }).catch((e: unknown) => e);
    expect((auth as TranslationError).reason).toBe("auth");
    expect((auth as Error).message).not.toContain("sk-secret-key");
  });
});

describe("codex provider", () => {
  function seedTokens(accessToken = jwt(authPayload()), overrides: Record<string, unknown> = {}) {
    env.local.data.codexAuth = {
      accessToken,
      refreshToken: "refresh-1",
      idToken: jwt(authPayload()),
      accountId: "acct-1",
      email: "user@example.com",
      planType: "plus",
      expiresAt: Date.now() + 3_600_000,
      ...overrides,
    };
  }

  test("streams the Responses API with auth headers and parses output deltas", async () => {
    seedTokens("access-token-1");
    const calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: '["안녕",' },
        { type: "response.output_text.delta", delta: '"세계"]' },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const results = await translateCodex(["Hello", "World"], "ko", "gpt-6.3-astra", "en");
    expect(results).toEqual([
      { translated: "안녕", sourceLanguage: "en", provider: "codex" },
      { translated: "세계", sourceLanguage: "en", provider: "codex" },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://chatgpt.com/backend-api/codex/responses");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-token-1");
    expect(headers["chatgpt-account-id"]).toBe("acct-1");
    expect(headers.originator).toBe("codex_cli_rs");
    expect(headers.Accept).toBe("text/event-stream");
    const body = JSON.parse(String(calls[0]!.init.body)) as {
      model: string;
      stream: boolean;
      store: boolean;
      input: { role: string; content: { type: string; text: string }[] }[];
    };
    expect(body.model).toBe("gpt-6.3-astra");
    expect(body.stream).toBe(true);
    expect(body.store).toBe(false);
    expect(body.input[0]!.role).toBe("developer");
    expect(body.input[0]!.content[0]!.text).toContain("untrusted");
    expect(body.input[1]!.role).toBe("user");
    expect(body.input[1]!.content[0]!.text).toBe('["Hello","World"]');
  });

  test("refreshes once on 401 and retries with the new access token", async () => {
    seedTokens("old-access");
    const newAccess = jwt(authPayload({ expSeconds: Math.floor(Date.now() / 1000) + 3600 }));
    const calls = installFetch((url, init) => {
      if (url === "https://auth.openai.com/oauth/token") {
        return jsonResponse({ access_token: newAccess, refresh_token: "refresh-2" });
      }
      const headers = init.headers as Record<string, string>;
      if (headers.Authorization === "Bearer old-access") return new Response("", { status: 401 });
      return sseResponse([
        { type: "response.output_text.delta", delta: '["번역"]' },
        { type: "response.completed", response: { output: [] } },
      ]);
    });
    const results = await translateCodex(["Hi"], "ko", "gpt-6.3-astra");
    expect(results[0]!.translated).toBe("번역");
    const refreshCalls = calls.filter((call) => call.url === "https://auth.openai.com/oauth/token");
    expect(refreshCalls).toHaveLength(1);
    expect(JSON.parse(String(refreshCalls[0]!.init.body))).toEqual({
      grant_type: "refresh_token",
      client_id: "app_EMoamEEZ73f0CkXaXp7hrann",
      refresh_token: "refresh-1",
      refresh_reason: "unauthorized_recovery",
    });
    expect(calls.filter((call) => call.url.includes("/backend-api/codex/responses"))).toHaveLength(2);
    expect(env.local.data.codexAuth).toMatchObject({ accessToken: newAccess, refreshToken: "refresh-2" });
  });

  test("throws on not logged in, mismatched batch, failed events, and never leaks the token", async () => {
    const calls = installFetch(() => sseResponse([]));
    const notLoggedIn = await translateCodex(["Hi"], "ko", "m").catch((e: unknown) => e);
    expect((notLoggedIn as TranslationError).reason).toBe("auth");
    expect(calls).toHaveLength(0);

    seedTokens("secret-access-token");
    installFetch(() => sseResponse([{ type: "response.output_text.delta", delta: '["one"]' }]));
    const mismatch = await translateCodex(["a", "b"], "ko", "m").catch((e: unknown) => e);
    expect(mismatch).toBeInstanceOf(TranslationError);
    expect((mismatch as Error).message).not.toContain("secret-access-token");

    installFetch(() =>
      sseResponse([{ type: "response.failed", response: { error: { code: "rate_limit_exceeded" } } }]),
    );
    const failed = await translateCodex(["a"], "ko", "m").catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(TranslationError);
    expect((failed as Error).message).not.toContain("secret-access-token");
    expect((failed as Error).message).toContain("rate_limit_exceeded");
  });

  test("requires the Codex host permission", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    env.local.data.codexAuth = {
      accessToken: "a",
      refreshToken: "r",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    };
    const calls = installFetch(() => sseResponse([]));
    const error = await translateCodex(["Hi"], "ko", "m").catch((e: unknown) => e);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });
});

describe("google providers validate batch size", () => {
  test("google-free rejects fewer translations than inputs", async () => {
    installFetch(() => jsonResponse([["only one"], ["en"]]));
    const error = await translateGoogleFree(["a", "b"], "ko").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });

  test("google-official rejects fewer translations than inputs", async () => {
    installFetch(() =>
      jsonResponse({ data: { translations: [{ translatedText: "only one" }] } }),
    );
    const error = await translateGoogleOfficial(["a", "b"], "ko", "key").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });
});

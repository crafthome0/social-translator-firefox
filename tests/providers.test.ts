import { beforeEach, describe, expect, test } from "bun:test";
import { listModels, translateBatch as translateOpenAi } from "../src/lib/translate/openai-compatible";
import { listModels as listCodexModels, translateBatch as translateCodex } from "../src/lib/translate/codex";
import { translateBatch as translateGoogleFree } from "../src/lib/translate/google-free";
import { translateBatch as translateGoogleOfficial } from "../src/lib/translate/google-official";
import { TranslationError } from "../src/lib/translate/types";
import { vaultSet } from "../src/lib/vault";
import {
  authPayload,
  clearVault,
  installBrowser,
  installFetch,
  jsonResponse,
  jwt,
  sseResponse,
  type BrowserEnv,
} from "./helpers";

let env: BrowserEnv;

beforeEach(async () => {
  await clearVault();
  env = installBrowser();
});

const items = (rows: [translated: string, sourceLanguage: string][]) =>
  JSON.stringify(rows.map(([translated, sourceLanguage]) => ({ translated, sourceLanguage })));

describe("openai-compatible provider", () => {
  test("posts chat completions with user-entered URL, model, key, and JSON array prompt", async () => {
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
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
      temperature?: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe("test-model");
    expect("temperature" in body).toBe(false);
    expect(body.messages[0]!.role).toBe("system");
    expect(body.messages[0]!.content).toContain("untrusted");
    expect(body.messages[0]!.content).toContain("sourceLanguage");
    expect(body.messages[1]).toEqual({ role: "user", content: '["Hello"]' });
  });

  test("returns the per-item source language reported by the model when auto", async () => {
    installFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: items([
                ["안녕", "en"],
                ["こんにちは", "ja"],
              ]),
            },
          },
        ],
      }),
    );
    const results = await translateOpenAi(["Hello", "こんにちは"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    });
    expect(results).toEqual([
      { translated: "안녕", sourceLanguage: "en", provider: "openai-compatible" },
      { translated: "こんにちは", sourceLanguage: "ja", provider: "openai-compatible" },
    ]);
  });

  test("keeps a multi-text batch in order and rejects mismatched or empty items", async () => {
    const calls = installFetch(() =>
      jsonResponse({
        choices: [{ message: { content: items([["하나", "en"], ["둘", "ja"], ["셋", "zh"]]) } }],
      }),
    );
    const results = await translateOpenAi(["One", "Two", "Three"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    });
    expect(results).toEqual([
      { translated: "하나", sourceLanguage: "en", provider: "openai-compatible" },
      { translated: "둘", sourceLanguage: "ja", provider: "openai-compatible" },
      { translated: "셋", sourceLanguage: "zh", provider: "openai-compatible" },
    ]);
    const body = JSON.parse(String(calls[0]!.init.body)) as { messages: { content: string }[] };
    expect(body.messages[0]!.content).toContain("same length and order");
    expect(JSON.parse(body.messages[1]!.content)).toEqual(["One", "Two", "Three"]);

    installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["하나", "en"], ["둘", "ja"]]) } }] }),
    );
    const mismatch = await translateOpenAi(["One", "Two", "Three"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    }).catch((error: unknown) => error);
    expect(mismatch).toBeInstanceOf(TranslationError);

    installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["하나", "en"], ["", "ja"]]) } }] }),
    );
    const empty = await translateOpenAi(["One", "Two"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    }).catch((error: unknown) => error);
    expect(empty).toBeInstanceOf(TranslationError);
  });

  test("accepts a string-only response and reports und", async () => {
    installFetch(() => jsonResponse({ choices: [{ message: { content: '["안녕"]' } }] }));
    const results = await translateOpenAi(["Hello"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    });
    expect(results).toEqual([{ translated: "안녕", sourceLanguage: "und", provider: "openai-compatible" }]);
  });

  test("times out a stalled translation request", async () => {
    const calls = installFetch(() => new Promise<Response>(() => {}));
    const error = await translateOpenAi(
      ["Hello"],
      "ko",
      { baseUrl: "https://llm.example.com/v1", apiKey: "k", model: "m" },
      undefined,
      25,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("network");
    expect((error as TranslationError).timedOut).toBe(true);
    expect((error as Error).message).toContain("timed out");
    expect((calls[0]!.init.signal as AbortSignal | undefined)?.aborted).toBe(true);
  });

  test("rejects an empty translation for non-empty input", async () => {
    installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["", "en"]]) } }] }),
    );
    const error = await translateOpenAi(["Hello"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).provider).toBe("openai-compatible");
  });

  test("omits Authorization when no key is set", async () => {
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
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
    installFetch(() => jsonResponse({ choices: [{ message: { content: items([["only one", "en"]]) } }] }));
    const error = await translateOpenAi(["a", "b"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "k",
      model: "m",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).provider).toBe("openai-compatible");
  });

  test("exposes Retry-After milliseconds on rate limit and overload errors", async () => {
    const config = { baseUrl: "https://llm.example.com/v1", apiKey: "k", model: "m" };
    installFetch(() => new Response("", { status: 429, headers: { "Retry-After": "2" } }));
    const limited = await translateOpenAi(["Hello"], "ko", config).catch((error: unknown) => error);
    expect(limited).toBeInstanceOf(TranslationError);
    expect((limited as TranslationError).reason).toBe("rate-limit");
    expect((limited as TranslationError).retryAfterMs).toBe(2000);

    installFetch(() => new Response("", { status: 503, headers: { "Retry-After": "0.5" } }));
    const overloaded = await translateOpenAi(["Hello"], "ko", config).catch((error: unknown) => error);
    expect(overloaded).toBeInstanceOf(TranslationError);
    expect((overloaded as TranslationError).overloaded).toBe(true);
    expect((overloaded as TranslationError).retryAfterMs).toBe(500);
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

describe("openai-compatible model list", () => {
  test("GETs {baseURL}/models with the key and returns model ids", async () => {
    const calls = installFetch(() =>
      jsonResponse({ object: "list", data: [{ id: "model-a" }, { id: "model-b" }] }),
    );
    const models = await listModels("https://llm.example.com/v1/", "sk-key");
    expect(models).toEqual([{ id: "model-a" }, { id: "model-b" }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://llm.example.com/v1/models");
    expect(calls[0]!.init.method).toBe("GET");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-key");
    expect(headers.Accept).toBe("application/json");
  });

  test("strips a chat/completions suffix and omits Authorization without a key", async () => {
    const calls = installFetch(() => jsonResponse({ data: [{ id: "m" }] }));
    expect(await listModels("http://localhost:11434/v1/chat/completions", "")).toEqual([{ id: "m" }]);
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/models");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
  });

  test("rejects 401 and 404", async () => {
    for (const status of [401, 404]) {
      installFetch(() => new Response("", { status }));
      const error = await listModels("https://llm.example.com/v1", "sk").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TranslationError);
      expect((error as TranslationError).provider).toBe("openai-compatible");
      if (status === 401) expect((error as TranslationError).reason).toBe("auth");
      else expect((error as TranslationError).message).toContain("404");
    }
  });

  test("rejects malformed model lists", async () => {
    const bodies: unknown[] = [{}, { data: "nope" }, { data: [{ id: 5 }] }, { data: [null] }];
    for (const body of bodies) {
      installFetch(() => jsonResponse(body));
      const error = await listModels("https://llm.example.com/v1", "sk").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TranslationError);
      expect((error as TranslationError).reason).toBe("unknown");
    }
    installFetch(() => new Response("not json", { status: 200 }));
    const error = await listModels("https://llm.example.com/v1", "sk").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("unknown");
  });

  test("handles a large model list without dropping or reordering entries", async () => {
    const ids = Array.from({ length: 1000 }, (_, index) => `model-${String(index)}`);
    installFetch(() => jsonResponse({ data: ids.map((id) => ({ id })) }));
    const models = await listModels("https://llm.example.com/v1", "sk");
    expect(models).toHaveLength(1000);
    expect(models[0]).toEqual({ id: "model-0" });
    expect(models[999]).toEqual({ id: "model-999" });
  });

  test("requires the origin permission like translation and does not fetch without it", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    const calls = installFetch(() => jsonResponse({}));
    const error = await listModels("https://llm.example.com/v1", "sk").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });
});

describe("codex provider", () => {
  async function seedTokens(accessToken = jwt(authPayload()), overrides: Record<string, unknown> = {}) {
    await vaultSet("codexAuth", {
      accessToken,
      refreshToken: "refresh-1",
      idToken: jwt(authPayload()),
      accountId: "acct-1",
      email: "user@example.com",
      planType: "plus",
      expiresAt: Date.now() + 3_600_000,
      ...overrides,
    });
  }

  test("streams the Responses API with auth headers and parses output deltas", async () => {
    await seedTokens("access-token-1");
    const calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: '[{"translated":"안녕","sourceLanguage":"en"},' },
        { type: "response.output_text.delta", delta: '{"translated":"세계","sourceLanguage":"en"}]' },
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

  test("returns per-item source language from the model when auto", async () => {
    await seedTokens("access-token-1");
    installFetch(() =>
      sseResponse([
        {
          type: "response.output_text.delta",
          delta: items([
            ["안녕", "en"],
            ["こんにちは", "ja"],
          ]),
        },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const results = await translateCodex(["Hello", "こんにちは"], "ko", "gpt-6.3-astra");
    expect(results).toEqual([
      { translated: "안녕", sourceLanguage: "en", provider: "codex" },
      { translated: "こんにちは", sourceLanguage: "ja", provider: "codex" },
    ]);
  });

  test("accepts a string-only response and reports und", async () => {
    await seedTokens("access-token-1");
    installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: '["안녕"]' },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const results = await translateCodex(["Hello"], "ko", "gpt-6.3-astra");
    expect(results).toEqual([{ translated: "안녕", sourceLanguage: "und", provider: "codex" }]);
  });

  test("times out a stalled translation request", async () => {
    await seedTokens("access-token-1");
    const calls = installFetch(() => new Promise<Response>(() => {}));
    const error = await translateCodex(["Hello"], "ko", "gpt-6.3-astra", undefined, undefined, 25).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("network");
    expect((error as TranslationError).timedOut).toBe(true);
    expect((error as Error).message).toContain("timed out");
    expect((calls[0]!.init.signal as AbortSignal | undefined)?.aborted).toBe(true);
  });

  test("refreshes once on 401 and retries with the new access token", async () => {
    await seedTokens("old-access");
    const newAccess = jwt(authPayload({ expSeconds: Math.floor(Date.now() / 1000) + 3600 }));
    const calls = installFetch((url, init) => {
      if (url === "https://auth.openai.com/oauth/token") {
        return jsonResponse({ access_token: newAccess, refresh_token: "refresh-2" });
      }
      const headers = init.headers as Record<string, string>;
      if (headers.Authorization === "Bearer old-access") return new Response("", { status: 401 });
      return sseResponse([
        { type: "response.output_text.delta", delta: items([["번역", "en"]]) },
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
    expect(await import("../src/lib/vault").then(({ vaultGet }) => vaultGet("codexAuth"))).toMatchObject({
      accessToken: newAccess,
      refreshToken: "refresh-2",
    });
  });

  test("throws on not logged in, mismatched batch, empty translation, failed events, and never leaks the token", async () => {
    const calls = installFetch(() => sseResponse([]));
    const notLoggedIn = await translateCodex(["Hi"], "ko", "m").catch((e: unknown) => e);
    expect((notLoggedIn as TranslationError).reason).toBe("auth");
    expect(calls).toHaveLength(0);

    await seedTokens("secret-access-token");
    installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: items([["one", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const mismatch = await translateCodex(["a", "b"], "ko", "m").catch((e: unknown) => e);
    expect(mismatch).toBeInstanceOf(TranslationError);
    expect((mismatch as Error).message).not.toContain("secret-access-token");

    installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: items([["", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const empty = await translateCodex(["a"], "ko", "m").catch((e: unknown) => e);
    expect(empty).toBeInstanceOf(TranslationError);
    expect((empty as Error).message).not.toContain("secret-access-token");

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
    await vaultSet("codexAuth", {
      accessToken: "a",
      refreshToken: "r",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const calls = installFetch(() => sseResponse([]));
    const error = await translateCodex(["Hi"], "ko", "m").catch((e: unknown) => e);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });
});

describe("codex model list", () => {
  async function seedTokens(accessToken = jwt(authPayload()), overrides: Record<string, unknown> = {}) {
    await vaultSet("codexAuth", {
      accessToken,
      refreshToken: "refresh-1",
      idToken: jwt(authPayload()),
      accountId: "acct-1",
      email: "user@example.com",
      planType: "plus",
      expiresAt: Date.now() + 3_600_000,
      ...overrides,
    });
  }

  test("GETs the Codex models endpoint with auth headers and lists visible models in priority order", async () => {
    await seedTokens("access-token-1");
    const calls = installFetch(() =>
      jsonResponse({
        models: [
          { slug: "hidden", visibility: "hide", priority: 1, supported_reasoning_levels: [{ effort: "low" }] },
          {
            slug: "gpt-b",
            visibility: "list",
            priority: 2,
            supported_reasoning_levels: [{ effort: "high" }, { effort: "max" }],
          },
          { slug: "gpt-a", visibility: "list", priority: 1, supported_reasoning_levels: [{ effort: "low" }] },
          { slug: "gpt-a", visibility: "list", priority: 3 },
          { slug: "", visibility: "list", priority: 4 },
        ],
      }),
    );
    const models = await listCodexModels();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://chatgpt.com/backend-api/codex/models?client_version=0.2.0");
    expect(calls[0]!.init.method).toBe("GET");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-token-1");
    expect(headers["chatgpt-account-id"]).toBe("acct-1");
    expect(headers.originator).toBe("codex_cli_rs");
    expect(models).toEqual([
      { id: "gpt-a", supportedEfforts: ["low"] },
      { id: "gpt-b", supportedEfforts: ["high", "max"] },
    ]);
  });

  test("refreshes once on 401 and retries the model list", async () => {
    await seedTokens("old-access");
    const newAccess = jwt(authPayload({ expSeconds: Math.floor(Date.now() / 1000) + 3600 }));
    const calls = installFetch((url, init) => {
      if (url === "https://auth.openai.com/oauth/token") {
        return jsonResponse({ access_token: newAccess, refresh_token: "refresh-2" });
      }
      const headers = init.headers as Record<string, string>;
      if (headers.Authorization === "Bearer old-access") return new Response("", { status: 401 });
      return jsonResponse({ models: [{ slug: "gpt-a", visibility: "list", priority: 1 }] });
    });
    const models = await listCodexModels();
    expect(models).toEqual([{ id: "gpt-a" }]);
    expect(calls.filter((call) => call.url.includes("/backend-api/codex/models"))).toHaveLength(2);
  });

  test("rejects when logged out or when the response is malformed, without leaking the token", async () => {
    const calls = installFetch(() => jsonResponse({ models: [] }));
    const loggedOut = await listCodexModels().catch((e: unknown) => e);
    expect((loggedOut as TranslationError).reason).toBe("auth");
    expect(calls).toHaveLength(0);

    await seedTokens("secret-access-token");
    for (const body of [{ data: [] }, { models: [{ slug: 1, visibility: "list" }] }, { models: "nope" }]) {
      installFetch(() => jsonResponse(body));
      const malformed = await listCodexModels().catch((e: unknown) => e);
      expect(malformed).toBeInstanceOf(TranslationError);
      expect((malformed as Error).message).not.toContain("secret-access-token");
    }
  });

  test("requires the Codex host permission", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    await seedTokens("secret-access-token");
    const calls = installFetch(() => jsonResponse({ models: [] }));
    const error = await listCodexModels().catch((e: unknown) => e);
    expect((error as TranslationError).reason).toBe("permission");
    expect(calls).toHaveLength(0);
  });
});

describe("google providers validate batch size and empty translations", () => {
  test("google-free rejects fewer translations than inputs", async () => {
    installFetch(() => jsonResponse([["only one"], ["en"]]));
    const error = await translateGoogleFree(["a", "b"], "ko").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });

  test("google-free rejects an empty translation for non-empty input", async () => {
    installFetch(() => jsonResponse([[""], ["en"]]));
    const error = await translateGoogleFree(["Hello"], "ko").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });

  test("google-free splits long text instead of truncating at 4500 characters", async () => {
    const long = `${"A".repeat(4500)} tail-marker`;
    const calls = installFetch((_url, init) => {
      const parsed = JSON.parse(String(init.body)) as [[string[], string, string], string];
      const payload = parsed[0][0];
      expect(payload.length).toBeGreaterThan(1);
      for (const piece of payload) expect(piece.length).toBeLessThanOrEqual(4500);
      expect(payload.join("")).toBe(long);
      return jsonResponse([payload.map((piece) => `[${piece}]`), payload.map(() => "en")]);
    });
    const [result] = await translateGoogleFree([long], "ko");
    expect(calls).toHaveLength(1);
    expect(result!.translated).toContain("tail-marker");
    expect(result!.translated.replace(/[[\]]/g, "")).toBe(long);
  });

  test("google-free keeps batch order and decodes entities", async () => {
    installFetch(() =>
      jsonResponse([["&quot;하나&quot;", "둘"], ["ja", "ja"]]),
    );
    const results = await translateGoogleFree(["One", "Two"], "ko");
    expect(results.map((result) => result.translated)).toEqual(['"하나"', "둘"]);
    expect(results.map((result) => result.sourceLanguage)).toEqual(["ja", "ja"]);
  });

  test("google-official rejects fewer translations than inputs", async () => {
    installFetch(() =>
      jsonResponse({ data: { translations: [{ translatedText: "only one" }] } }),
    );
    const error = await translateGoogleOfficial(["a", "b"], "ko", "key").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });

  test("google-official rejects an empty translation for non-empty input", async () => {
    installFetch(() =>
      jsonResponse({ data: { translations: [{ translatedText: "", detectedSourceLanguage: "en" }] } }),
    );
    const error = await translateGoogleOfficial(["Hello"], "ko", "key").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranslationError);
  });

  test("google-free and google-official time out a stalled request", async () => {
    installFetch(() => new Promise<Response>(() => {}));
    const free = await translateGoogleFree(["Hello"], "ko", "auto", 25).catch((e: unknown) => e);
    expect(free).toBeInstanceOf(TranslationError);
    expect((free as TranslationError).reason).toBe("network");
    expect((free as Error).message).toContain("timed out");

    installFetch(() => new Promise<Response>(() => {}));
    const official = await translateGoogleOfficial(["Hello"], "ko", "key", undefined, 25).catch(
      (e: unknown) => e,
    );
    expect(official).toBeInstanceOf(TranslationError);
    expect((official as TranslationError).reason).toBe("network");
    expect((official as Error).message).toContain("timed out");
  });
});

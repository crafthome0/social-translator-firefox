import { beforeEach, describe, expect, test } from "bun:test";
import { handleMessage, resetTranslationSlots, type Sender } from "../src/background/handler";
import { translateBatchInBackground } from "../src/lib/messages";
import { vaultGet, vaultSet } from "../src/lib/vault";
import {
  clearVault,
  installBrowser,
  installFetch,
  jsonResponse,
  sleep,
  sseResponse,
  type BrowserEnv,
} from "./helpers";

let env: BrowserEnv;

const tabSender: Sender = { id: "ext-id", url: "https://x.com/home", tab: { id: 1 } };
const popupSender: Sender = { id: "ext-id", url: "chrome-extension://ext-id/popup.html" };

const items = (rows: [translated: string, sourceLanguage: string][]) =>
  JSON.stringify(rows.map(([translated, sourceLanguage]) => ({ translated, sourceLanguage })));

beforeEach(async () => {
  await clearVault();
  env = installBrowser();
  resetTranslationSlots();
});

async function send(message: unknown, sender: Sender) {
  let resolveReply!: (reply: unknown) => void;
  const replyPromise = new Promise<unknown>((resolve) => {
    resolveReply = resolve;
  });
  let replied = false;
  const keptOpen = handleMessage(message, sender, (reply) => {
    replied = true;
    resolveReply(reply);
  });
  if (!keptOpen) {
    await Promise.resolve();
    return { keptOpen, reply: replied ? await replyPromise : undefined };
  }
  return { keptOpen, reply: await replyPromise };
}

async function useOpenAi(baseUrl = "https://llm.example.com/v1", model = "m") {
  env.sync.data.settings = {
    preferredProvider: "openai-compatible",
    openaiBaseUrl: baseUrl,
    openaiModel: model,
  };
  await vaultSet("providerSecrets", {
    googleApiKey: "",
    openaiApiKey: "sk-openai",
    openaiApiKeyOrigin: "https://llm.example.com",
  });
}

describe("background message handling", () => {
  test("rejects untrusted senders and unknown providers", async () => {
    const calls = installFetch(() => jsonResponse([["안녕"], ["en"]]));
    const badSender = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "google-free" },
      { id: "other-ext", tab: { id: 1 } },
    );
    expect(badSender.keptOpen).toBe(false);
    expect(badSender.reply).toBeUndefined();

    const badProvider = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "bogus" },
      tabSender,
    );
    expect(badProvider.keptOpen).toBe(false);
    expect(calls).toHaveLength(0);
  });

  test("google-official failure does not silently fall back to google-free", async () => {
    await vaultSet("providerSecrets", { googleApiKey: "bad-key", openaiApiKey: "", openaiApiKeyOrigin: "" });
    const calls = installFetch(() => new Response("", { status: 403 }));
    const { keptOpen, reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "google-official" },
      tabSender,
    );
    expect(keptOpen).toBe(true);
    expect(reply).toMatchObject({ ok: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("translation.googleapis.com");
  });

  test("reads engine settings and keys from storage, ignoring keys in the message", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "stored-model",
      codexModel: "gpt-6.3-astra",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "stored-key",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
    const { reply } = await send(
      {
        kind: "translate-batch",
        texts: ["Hi"],
        targetLanguage: "ko",
        preferredProvider: "openai-compatible",
        googleApiKey: "attacker-key",
        openaiApiKey: "attacker-key",
      },
      tabSender,
    );
    expect(reply).toMatchObject({
      ok: true,
      value: [{ translated: "안녕", sourceLanguage: "en", provider: "openai-compatible" }],
    });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer stored-key");
    expect(JSON.parse(String(calls[0]!.init.body)).model).toBe("stored-model");
  });

  test("sends the OpenAI key only to the origin it was saved for", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-origin-bound",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };

    await send(request, tabSender);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-origin-bound");

    for (const changed of ["https://other.example.com/v1", "https://llm.example.com:8443/v1", "http://llm.example.com/v1"]) {
      env.sync.data.settings = {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: changed,
        openaiModel: "m",
      };
      const before = calls.length;
      const { reply } = await send(request, tabSender);
      expect(reply).toMatchObject({ ok: true });
      const call = calls[before]!;
      expect(call.url.startsWith(changed)).toBe(true);
      expect((call.init.headers as Record<string, string>).Authorization).toBeUndefined();
      expect(String(call.init.body)).not.toContain("sk-origin-bound");
    }

    // A legacy key without a recorded origin is never sent.
    await vaultSet("providerSecrets", { googleApiKey: "", openaiApiKey: "sk-legacy", openaiApiKeyOrigin: "" });
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    const before = calls.length;
    await send(request, tabSender);
    expect((calls[before]!.init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  test("limits how many translation requests run at once", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls = installFetch(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await gate;
      inFlight -= 1;
      return jsonResponse([["안녕"], ["en"]]);
    });
    const pending = Array.from({ length: 4 }, (_, index) =>
      send(
        {
          kind: "translate-batch",
          texts: [`Text ${String(index)}`],
          targetLanguage: "ko",
          preferredProvider: "google-free",
        },
        tabSender,
      ),
    );
    await sleep(20);
    expect(calls).toHaveLength(2);
    release();
    const replies = await Promise.all(pending);
    expect(maxInFlight).toBe(2);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
  });

  test("limits AI engines to 12 concurrent requests per engine without blocking Google", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const gates: (() => void)[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const calls = installFetch((url) => {
      if (url.includes("llm.example.com")) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<Response>((resolve) => {
          gates.push(() => {
            inFlight -= 1;
            resolve(jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }));
          });
        });
      }
      return jsonResponse([["안녕"], ["en"]]);
    });
    const pending = Array.from({ length: 14 }, (_, index) =>
      send(
        {
          kind: "translate-batch",
          texts: [`Stalled ${String(index)}`],
          targetLanguage: "ko",
          preferredProvider: "openai-compatible",
        },
        tabSender,
      ),
    );
    await sleep(20);
    expect(calls.filter((call) => call.url.includes("llm.example.com"))).toHaveLength(12);
    expect(maxInFlight).toBe(12);

    const google = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "google-free" },
      tabSender,
    );
    expect(google.reply).toMatchObject({ ok: true, value: [{ translated: "안녕", provider: "google-free" }] });
    expect(calls.filter((call) => call.url.includes("translate-pa.googleapis.com"))).toHaveLength(1);

    for (let index = 0; index < 12; index += 1) {
      while (gates.length <= index) await sleep(5);
      gates[index]!();
    }
    while (gates.length < 14) await sleep(5);
    expect(calls.filter((call) => call.url.includes("llm.example.com"))).toHaveLength(14);
    for (let index = 12; index < 14; index += 1) gates[index]!();
    const replies = await Promise.all(pending);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
    expect(maxInFlight).toBe(12);
  });

  test("limits Codex to 12 concurrent requests per engine", async () => {
    env.sync.data.settings = { preferredProvider: "codex", codexModel: "gpt-6.3-astra" };
    await vaultSet("codexAuth", {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const gates: (() => void)[] = [];
    const calls = installFetch(
      () =>
        new Promise<Response>((resolve) => {
          gates.push(() =>
            resolve(
              sseResponse([
                { type: "response.output_text.delta", delta: items([["안녕", "en"]]) },
                { type: "response.completed", response: { output: [] } },
              ]),
            ),
          );
        }),
    );
    const pending = Array.from({ length: 13 }, (_, index) =>
      send(
        {
          kind: "translate-batch",
          texts: [`Stalled ${String(index)}`],
          targetLanguage: "ko",
          preferredProvider: "codex",
        },
        tabSender,
      ),
    );
    await sleep(20);
    expect(calls).toHaveLength(12);
    expect(gates).toHaveLength(12);

    gates[0]!();
    while (gates.length < 13) await sleep(5);
    expect(calls).toHaveLength(13);
    for (let index = 1; index < 13; index += 1) gates[index]!();
    const replies = await Promise.all(pending);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
  });

  test("returns persistent 429 as an error after bounded retries without falling back", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(
      () => new Response("slow down", { status: 429, headers: { "Retry-After": "0" } }),
    );
    const openai = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(openai.reply).toMatchObject({ ok: false });
    expect((openai.reply as { error: string }).error).toContain("rate limit exceeded (HTTP 429)");
    expect(calls).toHaveLength(3);
    expect(calls.every((call) => call.url.includes("llm.example.com"))).toBe(true);

    env.sync.data.settings = { preferredProvider: "codex", codexModel: "gpt-6.3-astra" };
    await vaultSet("codexAuth", {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const codexCalls = installFetch(
      () => new Response("", { status: 429, headers: { "Retry-After": "0" } }),
    );
    const codex = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "codex" },
      tabSender,
    );
    expect(codex.reply).toMatchObject({ ok: false });
    expect((codex.reply as { error: string }).error).toContain("Codex rate limit exceeded (HTTP 429)");
    expect(codexCalls).toHaveLength(3);
    expect(codexCalls.every((call) => call.url.includes("/backend-api/codex/responses"))).toBe(true);

    // The failed request released its slot, so the next request still runs.
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    installFetch(() => jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }));
    const retry = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(retry.reply).toMatchObject({ ok: true, value: [{ translated: "안녕", provider: "openai-compatible" }] });
  });

  test("retries 429 after Retry-After and keeps every text in the batch", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const times: number[] = [];
    let attempt = 0;
    const calls = installFetch(() => {
      times.push(Date.now());
      attempt += 1;
      if (attempt === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "0.05" } });
      }
      return jsonResponse({
        choices: [{ message: { content: items([["하나", "en"], ["둘", "ja"]]) } }],
      });
    });
    const { reply } = await send(
      {
        kind: "translate-batch",
        texts: ["One", "Two"],
        targetLanguage: "ko",
        preferredProvider: "openai-compatible",
      },
      tabSender,
    );
    expect(reply).toMatchObject({
      ok: true,
      value: [
        { translated: "하나", sourceLanguage: "en", provider: "openai-compatible" },
        { translated: "둘", sourceLanguage: "ja", provider: "openai-compatible" },
      ],
    });
    expect(calls).toHaveLength(2);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(40);
  });

  test("reduces AI concurrency on 429 and restores it one success at a time", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    let attempts = 0;
    const seed = installFetch(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "0" } });
      }
      return jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] });
    });
    const seeded = await send(
      { kind: "translate-batch", texts: ["Seed"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(seeded.reply).toMatchObject({ ok: true });
    expect(seed).toHaveLength(2);

    // 12 -> halved to 6 on the 429, then +1 on the success: 7 requests may run now.
    const gates: (() => void)[] = [];
    const gated = installFetch(
      () =>
        new Promise<Response>((resolve) => {
          gates.push(() => resolve(jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] })));
        }),
    );
    const pending = Array.from({ length: 8 }, (_, index) =>
      send(
        {
          kind: "translate-batch",
          texts: [`After ${String(index)}`],
          targetLanguage: "ko",
          preferredProvider: "openai-compatible",
        },
        tabSender,
      ),
    );
    await sleep(20);
    expect(gated).toHaveLength(7);

    gates[0]!();
    while (gates.length < 8) await sleep(5);
    expect(gated).toHaveLength(8);
    for (let index = 1; index < 8; index += 1) gates[index]!();
    const replies = await Promise.all(pending);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
  });

  test("retries an overloaded 503 response", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    let attempts = 0;
    const calls = installFetch(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("overloaded", { status: 503, headers: { "Retry-After": "0" } });
      }
      return jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] });
    });
    const { reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(reply).toMatchObject({ ok: true, value: [{ translated: "안녕", provider: "openai-compatible" }] });
    expect(calls).toHaveLength(2);
  });

  test("retries Codex 429 after Retry-After", async () => {
    env.sync.data.settings = { preferredProvider: "codex", codexModel: "gpt-6.3-astra" };
    await vaultSet("codexAuth", {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const times: number[] = [];
    let attempts = 0;
    const calls = installFetch(() => {
      times.push(Date.now());
      attempts += 1;
      if (attempts === 1) {
        return new Response("", { status: 429, headers: { "Retry-After": "0.05" } });
      }
      return sseResponse([
        { type: "response.output_text.delta", delta: items([["안녕", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]);
    });
    const { reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "codex" },
      tabSender,
    );
    expect(reply).toMatchObject({ ok: true, value: [{ translated: "안녕", provider: "codex" }] });
    expect(calls).toHaveLength(2);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(40);
  });

  test("does not retry Google rate limits", async () => {
    const calls = installFetch(() => new Response("", { status: 429 }));
    const { reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "google-free" },
      tabSender,
    );
    expect(reply).toMatchObject({ ok: false });
    expect(calls).toHaveLength(1);
  });

  test("fails fast when Retry-After is longer than the inline wait limit", async () => {
    await useOpenAi();
    const calls = installFetch(
      () => new Response("slow down", { status: 429, headers: { "Retry-After": "3600" } }),
    );
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    const firstStarted = Date.now();
    const first = await send(request, tabSender);
    expect(first.reply).toMatchObject({ ok: false });
    expect((first.reply as { error: string }).error).toContain("rate limit");
    expect(calls).toHaveLength(1);
    expect(Date.now() - firstStarted).toBeLessThan(1000);

    const nextStarted = Date.now();
    const next = await send(request, tabSender);
    expect(next.reply).toMatchObject({ ok: false });
    expect((next.reply as { error: string }).error).toContain("rate limit");
    expect(calls).toHaveLength(1);
    expect(Date.now() - nextStarted).toBeLessThan(1000);
  });

  test("caps the cooldown timer for a huge Retry-After", async () => {
    await useOpenAi();
    const calls = installFetch(
      () => new Response("slow down", { status: 429, headers: { "Retry-After": "2592000" } }),
    );
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    expect((await send(request, tabSender)).reply).toMatchObject({ ok: false });
    const started = Date.now();
    expect((await send(request, tabSender)).reply).toMatchObject({ ok: false });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(calls).toHaveLength(1);
  });

  test("rejects queued requests when a long Retry-After starts", async () => {
    await useOpenAi();
    const gates: ((response: Response) => void)[] = [];
    const calls = installFetch(
      () =>
        new Promise<Response>((resolve) => {
          gates.push(resolve);
        }),
    );
    const request = {
      kind: "translate-batch",
      texts: ["Stalled"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    const pending = Array.from({ length: 13 }, () => send(request, tabSender));
    await sleep(20);
    expect(calls).toHaveLength(12);

    gates[0]!(new Response("slow down", { status: 429, headers: { "Retry-After": "3600" } }));
    const queued = await pending[12]!;
    expect(queued.reply).toMatchObject({ ok: false });
    expect((queued.reply as { error: string }).error).toContain("rate limit");
    expect(calls).toHaveLength(12);

    const success = jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] });
    for (let index = 1; index < 12; index += 1) gates[index]!(success);
    await Promise.all(pending.slice(0, 12));
  });

  test("starts fresh concurrency state when the OpenAI address or model changes", async () => {
    await useOpenAi("https://a.example.com/v1", "m1");
    const calls = installFetch((url, init) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      if (url.includes("a.example.com") && model === "m1") {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "3600" } });
      }
      return jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] });
    });
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    expect((await send(request, tabSender)).reply).toMatchObject({ ok: false });

    await useOpenAi("https://b.example.com/v1", "m1");
    expect((await send(request, tabSender)).reply).toMatchObject({ ok: true });

    await useOpenAi("https://a.example.com/v1", "m2");
    expect((await send(request, tabSender)).reply).toMatchObject({ ok: true });
    expect(calls).toHaveLength(3);
  });

  test("cuts AI concurrency on a timeout without retrying the timed-out request", async () => {
    await useOpenAi();
    const timedOut = installFetch(() =>
      Promise.reject(Object.assign(new Error("request timed out"), { name: "TimeoutError" })),
    );
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    const failed = await send(request, tabSender);
    expect(failed.reply).toMatchObject({ ok: false });
    expect((failed.reply as { error: string }).error).toContain("timed out");
    expect(timedOut).toHaveLength(1);

    const gates: (() => void)[] = [];
    const calls = installFetch(
      () =>
        new Promise<Response>((resolve) => {
          gates.push(() => resolve(jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] })));
        }),
    );
    const pending = Array.from({ length: 8 }, () => send(request, tabSender));
    await sleep(20);
    expect(calls).toHaveLength(6);
    for (let index = 0; index < 8; index += 1) {
      while (gates.length <= index) await sleep(5);
      gates[index]!();
    }
    const replies = await Promise.all(pending);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
  });

  test("counts one wave of concurrent 429s as a single cut", async () => {
    await useOpenAi();
    let callCount = 0;
    const firstWave: ((response: Response) => void)[] = [];
    installFetch(() => {
      callCount += 1;
      if (callCount <= 12) {
        return new Promise<Response>((resolve) => {
          firstWave.push(resolve);
        });
      }
      return new Response("slow down", { status: 429, headers: { "Retry-After": "0" } });
    });
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
    };
    const pending = Array.from({ length: 12 }, () => send(request, tabSender));
    await sleep(20);
    expect(firstWave).toHaveLength(12);
    for (const resolve of firstWave) {
      resolve(new Response("slow down", { status: 429, headers: { "Retry-After": "0" } }));
    }
    for (const reply of await Promise.all(pending)) expect(reply.reply).toMatchObject({ ok: false });

    const gates: (() => void)[] = [];
    const calls = installFetch(
      () =>
        new Promise<Response>((resolve) => {
          gates.push(() => resolve(jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] })));
        }),
    );
    const next = Array.from({ length: 8 }, () => send(request, tabSender));
    await sleep(20);
    expect(calls).toHaveLength(6);
    for (let index = 0; index < 8; index += 1) {
      while (gates.length <= index) await sleep(5);
      gates[index]!();
    }
    const replies = await Promise.all(next);
    for (const reply of replies) expect(reply.reply).toMatchObject({ ok: true });
  });

  test("does not retry overloads when the content script owns retries", async () => {
    await useOpenAi();
    let attempts = 0;
    const calls = installFetch(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("slow down", { status: 429, headers: { "Retry-After": "0" } });
      }
      return jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] });
    });
    const request = {
      kind: "translate-batch",
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "openai-compatible",
      retryOnOverload: false,
    };
    const first = await send(request, tabSender);
    expect(first.reply).toMatchObject({ ok: false });
    expect((first.reply as { error: string }).error).toContain("rate limit");
    expect(calls).toHaveLength(1);

    const next = await send(request, tabSender);
    expect(next.reply).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
  });

  test("content batch helper asks background not to retry overloads", async () => {
    const sent: unknown[] = [];
    (globalThis as unknown as { browser: { runtime: { sendMessage: (message: unknown) => Promise<unknown> } } }).browser.runtime.sendMessage =
      async (message) => {
        sent.push(message);
        return { ok: true, value: [] };
      };
    await translateBatchInBackground({
      texts: ["Hi"],
      targetLanguage: "ko",
      preferredProvider: "google-free",
    });
    expect(sent).toEqual([
      {
        kind: "translate-batch",
        retryOnOverload: false,
        texts: ["Hi"],
        targetLanguage: "ko",
        preferredProvider: "google-free",
      },
    ]);
  });

  test("passes multi-text batches to the model and keeps order", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-openai",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["하나", "en"], ["둘", "ja"]]) } }] }),
    );
    const { reply } = await send(
      {
        kind: "translate-batch",
        texts: ["One", "Two"],
        targetLanguage: "ko",
        preferredProvider: "openai-compatible",
      },
      tabSender,
    );
    expect(reply).toMatchObject({
      ok: true,
      value: [
        { translated: "하나", sourceLanguage: "en", provider: "openai-compatible" },
        { translated: "둘", sourceLanguage: "ja", provider: "openai-compatible" },
      ],
    });
    const body = JSON.parse(String(calls[0]!.init.body)) as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages[0]!.content).toContain("same length and order");
    expect(JSON.parse(body.messages[1]!.content)).toEqual(["One", "Two"]);
  });

  test("codex translation uses the model from settings", async () => {
    env.sync.data.settings = { preferredProvider: "codex", codexModel: "custom-codex-model" };
    await vaultSet("codexAuth", {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: items([["안녕", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const { reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "codex" },
      tabSender,
    );
    expect(reply).toMatchObject({ ok: true, value: [{ translated: "안녕", sourceLanguage: "en", provider: "codex" }] });
    expect(JSON.parse(String(calls[0]!.init.body)).model).toBe("custom-codex-model");
  });

  test("content scripts cannot call auth messages; extension pages can", async () => {
    const fromTab = await send({ kind: "codex-logout" }, tabSender);
    expect(fromTab).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });

    const fromPopup = await send({ kind: "codex-status" }, popupSender);
    expect(fromPopup.keptOpen).toBe(true);
    expect(fromPopup.reply).toEqual({ ok: true, value: { loggedIn: false } });
  });

  test("allows only popup.html extension pages for auth messages, including in a tab", async () => {
    const popupInTab: Sender = {
      id: "ext-id",
      url: "chrome-extension://ext-id/popup.html",
      tab: { id: 1 },
    };
    const fromPopupTab = await send({ kind: "codex-status" }, popupInTab);
    expect(fromPopupTab).toEqual({ keptOpen: true, reply: { ok: true, value: { loggedIn: false } } });

    const popupWithQuery: Sender = {
      id: "ext-id",
      url: "chrome-extension://ext-id/popup.html?source=window#top",
      tab: { id: 1 },
    };
    expect(await send({ kind: "codex-status" }, popupWithQuery)).toEqual({
      keptOpen: true,
      reply: { ok: true, value: { loggedIn: false } },
    });

    for (const sender of [
      { id: "ext-id", url: "chrome-extension://ext-id/other.html", tab: { id: 1 } },
      { id: "ext-id", url: "https://example.com/popup.html", tab: { id: 1 } },
    ] satisfies Sender[]) {
      expect(await send({ kind: "codex-status" }, sender)).toEqual({
        keptOpen: false,
        reply: { ok: false, error: "forbidden" },
      });
    }
  });

  test("lists OpenAI models for the popup using only the saved origin's key", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-models",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(() =>
      jsonResponse({ object: "list", data: [{ id: "model-a" }, { id: "model-b" }] }),
    );
    const fromPopup = await send({ kind: "openai-models" }, popupSender);
    expect(fromPopup).toEqual({
      keptOpen: true,
      reply: { ok: true, value: [{ id: "model-a" }, { id: "model-b" }] },
    });
    expect(calls[0]!.url).toBe("https://llm.example.com/v1/models");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-models");

    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://other.example.com/v1",
      openaiModel: "m",
    };
    const before = calls.length;
    await send({ kind: "openai-models" }, popupSender);
    const changed = calls[before]!;
    expect(changed.url).toBe("https://other.example.com/v1/models");
    expect((changed.init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(String(changed.init.body ?? "")).not.toContain("sk-models");

    const fromTab = await send({ kind: "openai-models" }, tabSender);
    expect(fromTab).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });
  });

  test("lists Codex models for the popup using saved tokens and blocks content scripts", async () => {
    await vaultSet("codexAuth", {
      accessToken: "access-models",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    const calls = installFetch(() =>
      jsonResponse({
        models: [
          {
            slug: "gpt-6.3-astra",
            visibility: "list",
            priority: 1,
            supported_reasoning_levels: [{ effort: "high" }],
          },
          { slug: "hidden-model", visibility: "hide", priority: 2 },
        ],
      }),
    );
    const fromPopup = await send({ kind: "codex-models" }, popupSender);
    expect(fromPopup).toEqual({
      keptOpen: true,
      reply: { ok: true, value: [{ id: "gpt-6.3-astra", supportedEfforts: ["high"] }] },
    });
    expect(calls[0]!.url).toBe("https://chatgpt.com/backend-api/codex/models?client_version=0.2.0");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer access-models");

    const fromTab = await send({ kind: "codex-models" }, tabSender);
    expect(fromTab).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });
  });

  test("does not fetch an OpenAI model list without host permission", async () => {
    env = installBrowser({ allowedOrigins: () => false });
    env.sync.data.settings = { preferredProvider: "openai-compatible", openaiBaseUrl: "https://llm.example.com/v1" };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-models",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    const calls = installFetch(() => jsonResponse({ data: [{ id: "model-a" }] }));
    const { reply } = await send({ kind: "openai-models" }, popupSender);
    expect(reply).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  test("content scripts cannot read secrets through any message", async () => {
    await vaultSet("providerSecrets", {
      googleApiKey: "g-secret",
      openaiApiKey: "sk-secret",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    await vaultSet("codexAuth", {
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    });
    expect(await vaultGet("providerSecrets")).toBeDefined();
    for (const kind of ["codex-status", "codex-login-start", "codex-logout", "codex-models"]) {
      const result = await send({ kind }, tabSender);
      expect(result).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });
    }
  });
});

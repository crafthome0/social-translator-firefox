import { beforeEach, describe, expect, test } from "bun:test";
import { handleMessage, type Sender } from "../src/background/handler";
import { clearCache, getCached, primeCache, setCached } from "../src/lib/cache";
import { loadSettings, saveSettings } from "../src/lib/settings";
import { REASONING_EFFORTS, isReasoningEffort } from "../src/lib/translate/effort";
import { translateBatch as translateCodex } from "../src/lib/translate/codex";
import { listModels, translateBatch as translateOpenAi } from "../src/lib/translate/openai-compatible";
import { setCacheScope } from "../src/lib/translate/scope";
import { TranslationError } from "../src/lib/translate/types";
import { vaultSet } from "../src/lib/vault";
import {
  clearVault,
  installBrowser,
  installFetch,
  jsonResponse,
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

async function seedCodexTokens() {
  await vaultSet("codexAuth", {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    idToken: "",
    accountId: "acct-1",
    email: "",
    planType: "",
    expiresAt: Date.now() + 3_600_000,
  });
}

describe("reasoning effort options", () => {
  test("only exposes the values confirmed by OpenAI docs and openai/codex", () => {
    expect([...REASONING_EFFORTS]).toEqual(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
    for (const value of REASONING_EFFORTS) expect(isReasoningEffort(value)).toBe(true);
    for (const value of ["ultra", "persistent", "HIGH", "", null, 3]) {
      expect(isReasoningEffort(value)).toBe(false);
    }
  });
});

describe("reasoning effort settings and cache", () => {
  test("defaults to empty and drops unknown stored effort values", async () => {
    let settings = await loadSettings();
    expect(settings.openaiReasoningEffort).toBe("");
    expect(settings.codexReasoningEffort).toBe("");

    env.sync.data.settings = { openaiReasoningEffort: "ultra", codexReasoningEffort: "persistent" };
    settings = await loadSettings();
    expect(settings.openaiReasoningEffort).toBe("");
    expect(settings.codexReasoningEffort).toBe("");

    await saveSettings({ openaiReasoningEffort: "high", codexReasoningEffort: "low" });
    settings = await loadSettings();
    expect(settings.openaiReasoningEffort).toBe("high");
    expect(settings.codexReasoningEffort).toBe("low");
  });

  test("separates cached translations by effort for both engines", async () => {
    await clearCache();
    await primeCache();
    const base = {
      preferredProvider: "openai-compatible" as const,
      openaiBaseUrl: "https://a.test/v1",
      openaiModel: "m1",
      codexModel: "c1",
    };

    setCacheScope({ ...base, openaiReasoningEffort: "high", codexReasoningEffort: "high" });
    setCached("Hello", "ko", "openai-compatible", "높음");
    setCached("Hello", "ko", "codex", "코덱스 높음");

    setCacheScope({ ...base, openaiReasoningEffort: "low", codexReasoningEffort: "low" });
    expect(getCached("Hello", "ko", "openai-compatible")).toBeUndefined();
    expect(getCached("Hello", "ko", "codex")).toBeUndefined();

    setCacheScope({ ...base, openaiReasoningEffort: "", codexReasoningEffort: "" });
    expect(getCached("Hello", "ko", "openai-compatible")).toBeUndefined();
    expect(getCached("Hello", "ko", "codex")).toBeUndefined();

    setCacheScope({ ...base, openaiReasoningEffort: "high", codexReasoningEffort: "high" });
    expect(getCached("Hello", "ko", "openai-compatible")).toBe("높음");
    expect(getCached("Hello", "ko", "codex")).toBe("코덱스 높음");
    await clearCache();
  });
});

describe("OpenAI-compatible reasoning effort", () => {
  test("sends reasoning_effort only when selected and rejects unknown values", async () => {
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
    const config = { baseUrl: "https://llm.example.com/v1", apiKey: "sk-key", model: "m" };

    await translateOpenAi(["Hello"], "ko", config, "en");
    const without = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect("reasoning_effort" in without).toBe(false);
    expect("reasoning" in without).toBe(false);

    await translateOpenAi(["Hello"], "ko", { ...config, reasoningEffort: "high" }, "en");
    const withHigh = JSON.parse(String(calls[1]!.init.body)) as Record<string, unknown>;
    expect(withHigh.reasoning_effort).toBe("high");
    expect("reasoning" in withHigh).toBe(false);

    const before = calls.length;
    const error = await translateOpenAi(
      ["Hello"],
      "ko",
      { ...config, reasoningEffort: "ultra" as never },
      "en",
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("config");
    expect(calls).toHaveLength(before);
  });

  test("surfaces a server rejection of the effort instead of failing silently", async () => {
    installFetch(() =>
      jsonResponse(
        {
          error: {
            message: "Unsupported value: 'reasoning_effort' does not support 'max' with this model.",
            code: "unsupported_value",
          },
        },
        400,
      ),
    );
    const error = await translateOpenAi(["Hello"], "ko", {
      baseUrl: "https://llm.example.com/v1",
      apiKey: "sk-secret-key",
      model: "m",
      reasoningEffort: "max",
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as Error).message).toContain("HTTP 400");
    expect((error as Error).message).toContain("Unsupported value");
    expect((error as Error).message).not.toContain("sk-secret-key");
  });
});

describe("Codex reasoning effort", () => {
  test("sends reasoning.effort only when selected and rejects unknown values", async () => {
    await seedCodexTokens();
    const calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: items([["안녕", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]),
    );

    await translateCodex(["Hello"], "ko", "gpt-6.3-astra", "en");
    const without = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect("reasoning" in without).toBe(false);

    await translateCodex(["Hello"], "ko", "gpt-6.3-astra", "en", "high");
    const withHigh = JSON.parse(String(calls[1]!.init.body)) as Record<string, unknown>;
    expect(withHigh.reasoning).toEqual({ effort: "high" });

    const before = calls.length;
    const error = await translateCodex(["Hello"], "ko", "gpt-6.3-astra", "en", "ultra" as never).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as TranslationError).reason).toBe("config");
    expect(calls).toHaveLength(before);
  });

  test("surfaces a server rejection of the effort instead of failing silently", async () => {
    await seedCodexTokens();
    installFetch(() =>
      jsonResponse(
        { error: { message: "Unsupported reasoning effort: max", code: "unsupported_value" } },
        400,
      ),
    );
    const error = await translateCodex(["Hello"], "ko", "gpt-6.3-astra", "en", "max").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TranslationError);
    expect((error as Error).message).toContain("HTTP 400");
    expect((error as Error).message).toContain("Unsupported reasoning effort");
  });
});

describe("model list effort metadata", () => {
  test("reads supported efforts from OpenAI-compatible and Codex-shaped responses", async () => {
    installFetch(() =>
      jsonResponse({
        object: "list",
        data: [
          {
            id: "m1",
            supported_reasoning_levels: [
              { effort: "high", description: "high" },
              { effort: "low", description: "low" },
              { effort: "ultra", description: "not in official docs" },
            ],
          },
          {
            id: "m2",
            supported_reasoning_efforts: [{ effort: "medium" }, { effort: "max" }],
          },
          { id: "m3" },
          { id: "m4", supported_reasoning_levels: [] },
          { id: "m5", supported_reasoning_levels: [{ effort: "persistent" }] },
        ],
      }),
    );
    expect(await listModels("https://llm.example.com/v1", "sk")).toEqual([
      { id: "m1", supportedEfforts: ["low", "high"] },
      { id: "m2", supportedEfforts: ["medium", "max"] },
      { id: "m3" },
      { id: "m4", supportedEfforts: [] },
      { id: "m5", supportedEfforts: [] },
    ]);

    installFetch(() =>
      jsonResponse({
        models: [
          {
            slug: "gpt-6.3-astra",
            supported_reasoning_levels: [
              { effort: "medium", description: "medium" },
              { effort: "max", description: "max" },
              { effort: "ultra", description: "not in official docs" },
            ],
          },
        ],
      }),
    );
    expect(await listModels("https://llm.example.com/v1", "sk")).toEqual([
      { id: "gpt-6.3-astra", supportedEfforts: ["medium", "max"] },
    ]);
  });
});

describe("background effort and rejection reporting", () => {
  test("forwards efforts to both engines and records rejections for the popup", async () => {
    env.sync.data.settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://llm.example.com/v1",
      openaiModel: "m",
      openaiReasoningEffort: "max",
      codexModel: "gpt-6.3-astra",
      codexReasoningEffort: "high",
    };
    await vaultSet("providerSecrets", {
      googleApiKey: "",
      openaiApiKey: "sk-key",
      openaiApiKeyOrigin: "https://llm.example.com",
    });
    await seedCodexTokens();

    let calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
    const okOpenAi = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(okOpenAi.reply).toMatchObject({ ok: true });
    expect(JSON.parse(String(calls[0]!.init.body)).reasoning_effort).toBe("max");

    calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: items([["안녕", "en"]]) },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const okCodex = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "codex" },
      tabSender,
    );
    expect(okCodex.reply).toMatchObject({ ok: true });
    expect(JSON.parse(String(calls[0]!.init.body)).reasoning).toEqual({ effort: "high" });

    installFetch(() =>
      jsonResponse(
        { error: { message: "Unsupported value: 'reasoning_effort' does not support 'max'." } },
        400,
      ),
    );
    const rejected = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(rejected.reply).toMatchObject({ ok: false });
    expect((rejected.reply as { error: string }).error).toContain("HTTP 400");
    expect((rejected.reply as { error: string }).error).toContain("Unsupported value");

    const reported = await send({ kind: "translation-error" }, popupSender);
    expect(reported).toEqual({
      keptOpen: true,
      reply: {
        ok: true,
        value: {
          provider: "openai-compatible",
          message: "request failed (HTTP 400): Unsupported value: 'reasoning_effort' does not support 'max'.",
          model: "m",
          effort: "max",
          baseUrl: "https://llm.example.com/v1",
        },
      },
    });

    const fromTab = await send({ kind: "translation-error" }, tabSender);
    expect(fromTab).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });

    installFetch(() =>
      jsonResponse({ choices: [{ message: { content: items([["안녕", "en"]]) } }] }),
    );
    await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "openai-compatible" },
      tabSender,
    );
    expect(await send({ kind: "translation-error" }, popupSender)).toEqual({
      keptOpen: true,
      reply: { ok: true, value: null },
    });
  });
});

import { beforeEach, describe, expect, test } from "bun:test";
import { handleMessage, type Sender } from "../src/background/handler";
import {
  installBrowser,
  installFetch,
  jsonResponse,
  sseResponse,
  type BrowserEnv,
} from "./helpers";

let env: BrowserEnv;

const tabSender: Sender = { id: "ext-id", url: "https://x.com/home", tab: { id: 1 } };
const popupSender: Sender = { id: "ext-id", url: "chrome-extension://ext-id/popup.html" };

beforeEach(() => {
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
    env.local.data.providerSecrets = { googleApiKey: "bad-key", openaiApiKey: "" };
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
    env.local.data.providerSecrets = { googleApiKey: "", openaiApiKey: "stored-key" };
    const calls = installFetch(() =>
      jsonResponse({ choices: [{ message: { content: '["안녕"]' } }] }),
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
      value: [{ translated: "안녕", sourceLanguage: "und", provider: "openai-compatible" }],
    });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer stored-key");
    expect(JSON.parse(String(calls[0]!.init.body)).model).toBe("stored-model");
  });

  test("codex translation uses the model from settings", async () => {
    env.sync.data.settings = { preferredProvider: "codex", codexModel: "custom-codex-model" };
    env.local.data.codexAuth = {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      idToken: "",
      accountId: "acct-1",
      email: "",
      planType: "",
      expiresAt: Date.now() + 3_600_000,
    };
    const calls = installFetch(() =>
      sseResponse([
        { type: "response.output_text.delta", delta: '["안녕"]' },
        { type: "response.completed", response: { output: [] } },
      ]),
    );
    const { reply } = await send(
      { kind: "translate-batch", texts: ["Hi"], targetLanguage: "ko", preferredProvider: "codex" },
      tabSender,
    );
    expect(reply).toMatchObject({ ok: true, value: [{ translated: "안녕", provider: "codex" }] });
    expect(JSON.parse(String(calls[0]!.init.body)).model).toBe("custom-codex-model");
  });

  test("content scripts cannot call auth messages; extension pages can", async () => {
    const fromTab = await send({ kind: "codex-logout" }, tabSender);
    expect(fromTab).toEqual({ keptOpen: false, reply: { ok: false, error: "forbidden" } });

    const fromPopup = await send({ kind: "codex-status" }, popupSender);
    expect(fromPopup.keptOpen).toBe(true);
    expect(fromPopup.reply).toEqual({ ok: true, value: { loggedIn: false } });
  });
});

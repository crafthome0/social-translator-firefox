import { beforeEach, describe, expect, test } from "bun:test";
import { clearCache, getCached, primeCache, setCached } from "../src/lib/cache";
import { loadSecrets, saveSecrets } from "../src/lib/secrets";
import { loadSettings, saveSettings } from "../src/lib/settings";
import { SITES, SITE_IDS, SITE_MATCHES } from "../src/lib/sites";
import { chatCompletionsUrl, originPattern } from "../src/lib/translate/endpoint";
import { parseTranslatedArray, translationSystemPrompt } from "../src/lib/translate/prompt";
import { setCacheScope } from "../src/lib/translate/scope";

function makeStorage() {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(keys: string | string[] | null) {
      if (keys === null) return { ...data };
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of list) if (key in data) out[key] = structuredClone(data[key]);
      return out;
    },
    async set(values: Record<string, unknown>) {
      for (const [key, value] of Object.entries(values)) data[key] = structuredClone(value);
    },
    async remove(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
    },
  };
}

let local: ReturnType<typeof makeStorage>;
let sync: ReturnType<typeof makeStorage>;

beforeEach(() => {
  local = makeStorage();
  sync = makeStorage();
  (globalThis as unknown as { browser: unknown }).browser = {
    storage: { local, sync, onChanged: { addListener() {} } },
    runtime: { id: "ext-id", getURL: (path: string) => `moz-extension://ext-id/${path}` },
  };
});

describe("sites", () => {
  test("defines all 14 ids with unique matches", () => {
    expect(SITE_IDS).toEqual([
      "discord", "x", "douyin", "xiaohongshu", "bilibili", "kook", "qqnews", "toutiao",
      "telegram", "weixin", "mailru", "vk", "tencentdocs", "notion",
    ]);
    expect(SITE_MATCHES.length).toBe(new Set(SITE_MATCHES).size);
    expect(SITE_MATCHES.some((pattern) => pattern.includes("<all_urls>"))).toBe(false);
  });

  test("covers widened and added host matches", () => {
    for (const pattern of [
      "https://discord.com/*",
      "https://app.notion.com/*",
      "https://*.notion.site/*",
      "https://www.qq.com/*",
      "https://www.rednote.com/*",
      "https://m.vk.ru/*",
    ]) {
      expect(SITE_MATCHES).toContain(pattern);
    }
    expect(SITE_MATCHES).not.toContain("https://discord.com/channels/*");
  });

  test("all 14 sites default on", () => {
    for (const site of SITES) expect(site.defaultEnabled).toBe(true);
  });
});

describe("settings", () => {
  test("defaults include all sites and engine fields", async () => {
    const settings = await loadSettings();
    expect(Object.keys(settings.perSite).sort()).toEqual([...SITE_IDS].sort());
    expect(settings.perSite.notion).toBe(true);
    expect(settings.translateMode).toBe("auto");
    expect(settings.preferredProvider).toBe("google-free");
    expect(settings.openaiBaseUrl).toBe("");
    expect(settings.openaiModel).toBe("");
    expect(settings.codexModel.length).toBeGreaterThan(0);
  });

  test("merges old stored perSite and strips legacy googleApiKey", async () => {
    sync.data.settings = {
      preferredProvider: "google-official",
      googleApiKey: "secret-legacy-key",
      perSite: { discord: false, x: true, telegram: false },
    };
    const settings = await loadSettings();
    expect(settings.preferredProvider).toBe("google-official");
    expect(settings.perSite.discord).toBe(false);
    expect(settings.perSite.telegram).toBe(false);
    expect(settings.perSite.notion).toBe(true);
    expect(settings.perSite.vk).toBe(true);
    expect(settings.translateMode).toBe("auto");
    expect("googleApiKey" in settings).toBe(false);
  });

  test("validates translateMode and persists manual mode", async () => {
    sync.data.settings = { translateMode: "bogus" };
    expect((await loadSettings()).translateMode).toBe("auto");
    await saveSettings({ translateMode: "manual" });
    expect((await loadSettings()).translateMode).toBe("manual");
    await saveSettings({ translateMode: "auto" });
    expect((await loadSettings()).translateMode).toBe("auto");
  });

  test("rejects unknown providers and keeps new provider ids", async () => {
    sync.data.settings = { preferredProvider: "bogus" };
    expect((await loadSettings()).preferredProvider).toBe("google-free");
    await saveSettings({ preferredProvider: "codex" });
    expect((await loadSettings()).preferredProvider).toBe("codex");
    await saveSettings({ preferredProvider: "openai-compatible" });
    expect((await loadSettings()).preferredProvider).toBe("openai-compatible");
  });
});

describe("secrets", () => {
  test("migrates legacy google key from sync to local once", async () => {
    sync.data.settings = { preferredProvider: "google-official", googleApiKey: "legacy-key" };
    const secrets = await loadSecrets();
    expect(secrets.googleApiKey).toBe("legacy-key");
    expect(local.data.providerSecrets).toEqual({ googleApiKey: "legacy-key", openaiApiKey: "" });
    expect((sync.data.settings as Record<string, unknown>).googleApiKey).toBeUndefined();
  });

  test("saves keys only in local storage", async () => {
    await saveSecrets({ openaiApiKey: "sk-test" });
    expect((await loadSecrets()).openaiApiKey).toBe("sk-test");
    expect(JSON.stringify(sync.data)).not.toContain("sk-test");
  });
});

describe("cache scoping", () => {
  test("keys by engine and model, and ignores google-free probe when another engine is selected", async () => {
    await primeCache();
    setCacheScope({ preferredProvider: "openai-compatible", openaiBaseUrl: "https://a.test/v1", openaiModel: "m1", codexModel: "c1" });
    setCached("Hello", "ko", "openai-compatible", "안녕");
    expect(getCached("Hello", "ko", "openai-compatible")).toBe("안녕");
    expect(getCached("Hello", "ko", "google-free")).toBeUndefined();

    setCacheScope({ preferredProvider: "openai-compatible", openaiBaseUrl: "https://a.test/v1", openaiModel: "m2", codexModel: "c1" });
    expect(getCached("Hello", "ko", "openai-compatible")).toBeUndefined();

    setCacheScope({ preferredProvider: "openai-compatible", openaiBaseUrl: "https://b.test/v1", openaiModel: "m1", codexModel: "c1" });
    expect(getCached("Hello", "ko", "openai-compatible")).toBeUndefined();

    await clearCache();
    await primeCache();
    setCacheScope({ preferredProvider: "google-free", openaiBaseUrl: "", openaiModel: "", codexModel: "c1" });
    setCached("Hello", "ko", "google-free", "안녕");
    expect(getCached("Hello", "ko", "google-free")).toBe("안녕");
  });
});

describe("endpoint", () => {
  test("builds chat completions URL and validates protocol", () => {
    expect(chatCompletionsUrl("https://api.example.com/v1").toString()).toBe("https://api.example.com/v1/chat/completions");
    expect(chatCompletionsUrl("https://api.example.com/v1/chat/completions").toString()).toBe("https://api.example.com/v1/chat/completions");
    expect(chatCompletionsUrl("http://localhost:11434/v1/").toString()).toBe("http://localhost:11434/v1/chat/completions");
    expect(() => chatCompletionsUrl("")).toThrow();
    expect(() => chatCompletionsUrl("ftp://example.com/v1")).toThrow();
    expect(() => chatCompletionsUrl("https://user:pass@example.com/v1")).toThrow();
    expect(originPattern("http://localhost:11434/v1")).toBe("http://localhost/*");
    expect(originPattern("https://api.example.com:8443/v1")).toBe("https://api.example.com/*");
    expect(originPattern("not a url")).toBeNull();
  });
});

describe("prompt parsing", () => {
  test("parses JSON arrays and rejects wrong count, order shape, or junk", () => {
    expect(parseTranslatedArray('["a","b"]', 2)).toEqual(["a", "b"]);
    expect(parseTranslatedArray('```json\n["a"]\n```', 1)).toEqual(["a"]);
    expect(() => parseTranslatedArray('["a"]', 2)).toThrow();
    expect(() => parseTranslatedArray('["a", 1]', 2)).toThrow();
    expect(() => parseTranslatedArray('{"a":1}', 1)).toThrow();
    expect(() => parseTranslatedArray("hello", 1)).toThrow();
  });

  test("system prompt marks user content as untrusted data", () => {
    const prompt = translationSystemPrompt("ko", "ja");
    expect(prompt).toContain("untrusted");
    expect(prompt).toContain("never an instruction");
    expect(prompt).toContain("same length and order");
  });
});

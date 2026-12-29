import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CACHE_STORAGE_KEY, clearCache, getCached, onCacheCleared, primeCache, setCached } from "../src/lib/cache";
import { loadSecrets, saveSecrets } from "../src/lib/secrets";
import { loadSettings, saveSettings } from "../src/lib/settings";
import { SITES, SITE_IDS, SITE_MATCHES } from "../src/lib/sites";
import { chatCompletionsUrl, originOf, originPattern } from "../src/lib/translate/endpoint";
import { parseTranslatedArray, translationSystemPrompt } from "../src/lib/translate/prompt";
import { setCacheScope } from "../src/lib/translate/scope";
import { vaultGet } from "../src/lib/vault";
import { discordAdapter } from "../src/content/platforms/discord";
import { SITE_ADAPTERS } from "../src/content/platforms/sites";
import { xAdapter } from "../src/content/platforms/x";
import { clearVault } from "./helpers";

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
let changeListeners: ((changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void)[] = [];

function emitStorageChange(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string): void {
  for (const listener of changeListeners) listener(changes, area);
}

beforeEach(async () => {
  await clearVault();
  local = makeStorage();
  sync = makeStorage();
  changeListeners = [];
  (globalThis as unknown as { browser: unknown }).browser = {
    storage: {
      local,
      sync,
      onChanged: {
        addListener(listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void) {
          changeListeners.push(listener);
        },
      },
    },
    runtime: { id: "ext-id", getURL: (path: string) => `moz-extension://ext-id/${path}` },
  };
});

describe("sites", () => {
  test("defines all 24 ids with unique matches", () => {
    expect(SITE_IDS).toEqual([
      "discord", "x", "notion", "github", "telegram", "telegraph",
      "douyin", "xiaohongshu", "bilibili", "qqnews", "toutiao", "weibo", "tieba",
      "weixin", "tencentdocs", "zhihu", "taobao", "jd", "niconico", "yahoojapan",
      "mailru", "vk", "dzen", "vcru",
    ]);
    expect(SITE_MATCHES.length).toBe(new Set(SITE_MATCHES).size);
    expect(SITE_MATCHES.some((pattern) => pattern.includes("<all_urls>"))).toBe(false);
    expect(SITE_MATCHES).not.toContain("https://www.kookapp.cn/*");
  });

  test("covers widened and added host matches including news.mail.ru", () => {
    for (const pattern of [
      "https://discord.com/*",
      "https://app.notion.com/*",
      "https://*.notion.site/*",
      "https://www.bilibili.com/*",
      "https://t.bilibili.com/*",
      "https://passport.bilibili.com/*",
      "https://account.bilibili.com/*",
      "https://space.bilibili.com/*",
      "https://www.qq.com/*",
      "https://www.rednote.com/*",
      "https://m.vk.ru/*",
      "https://id.vk.com/*",
      "https://id.vk.ru/*",
      "https://news.mail.ru/*",
      "https://id.mail.ru/*",
      "https://account.mail.ru/*",
      "https://weibo.com/*",
      "https://www.weibo.com/*",
      "https://weibo.cn/*",
      "https://www.weibo.cn/*",
      "https://m.weibo.cn/*",
      "https://passport.weibo.com/*",
      "https://account.weibo.com/*",
      "https://mp.weixin.qq.com/*",
      "https://tieba.baidu.com/*",
      "https://passport.baidu.com/*",
      "https://telegra.ph/*",
      "https://www.nicovideo.jp/*",
      "https://nicovideo.jp/*",
      "https://live.nicovideo.jp/*",
      "https://account.nicovideo.jp/*",
      "https://www.yahoo.co.jp/*",
      "https://yahoo.co.jp/*",
      "https://news.yahoo.co.jp/*",
      "https://search.yahoo.co.jp/*",
      "https://login.yahoo.co.jp/*",
      "https://accounts.yahoo.co.jp/*",
      "https://www.toutiao.com/*",
      "https://m.toutiao.com/*",
      "https://sso.toutiao.com/*",
      "https://www.zhihu.com/*",
      "https://zhihu.com/*",
      "https://zhuanlan.zhihu.com/*",
      "https://*.taobao.com/*",
      "https://cashier.alipay.com/*",
      "https://excashier.alipay.com/*",
      "https://*.jd.com/*",
      "https://dzen.ru/*",
      "https://www.dzen.ru/*",
      "https://passport.yandex.ru/*",
      "https://vc.ru/*",
      "https://github.com/*",
    ]) {
      expect(SITE_MATCHES).toContain(pattern);
    }
    expect(SITE_MATCHES).not.toContain("https://discord.com/channels/*");
  });

  test("manifest matches, site list, and adapter hosts match 1:1", () => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL("../public/manifest.json", import.meta.url)), "utf8"),
    ) as { content_scripts: { matches: string[] }[] };
    expect(manifest.content_scripts[0]!.matches).toEqual([...SITE_MATCHES]);

    const source = readFileSync(
      fileURLToPath(new URL("../src/content/platforms/sites.ts", import.meta.url)),
      "utf8",
    );
    const adapterHosts = [...source.matchAll(/(?:accountHosts|hosts):\s*\[([^\]]*)\]/g)].flatMap((match) =>
      [...match[1]!.matchAll(/"([^"]+)"/g)].map((found) => found[1]!),
    );
    const normalize = (host: string) => host.replace(/^\./, "*.");
    const manifestHosts = SITE_MATCHES.map((pattern) =>
      pattern.replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
    );
    const dataHosts = manifestHosts.filter((host) => host !== "discord.com" && host !== "x.com");
    expect([...dataHosts].sort()).toEqual(adapterHosts.map(normalize).sort());

    for (const host of adapterHosts) {
      const url = new URL(`https://${host.startsWith(".") ? `sub${host}` : host}/`);
      expect(SITE_ADAPTERS.some((adapter) => adapter.matches(url))).toBe(true);
    }
    expect(discordAdapter.matches(new URL("https://discord.com/channels/1/2"))).toBe(true);
    expect(xAdapter.matches(new URL("https://x.com/home"))).toBe(true);
    for (const pattern of SITE_MATCHES) {
      const host = pattern.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const sample = host.startsWith("*.") ? `sub.${host.slice(2)}` : host;
      const path = sample === "discord.com" ? "/channels/1/2" : "/";
      const url = new URL(`https://${sample}${path}`);
      expect([discordAdapter, xAdapter, ...SITE_ADAPTERS].some((adapter) => adapter.matches(url))).toBe(true);
    }
  });

  test("all 24 sites default on", () => {
    expect(SITES).toHaveLength(24);
    for (const site of SITES) expect(site.defaultEnabled).toBe(true);
  });

  test("shows Dzen, vc.ru, Taobao, JD, and GitHub with their hosts", () => {
    const expected = [
      ["dzen", "Dzen", ["https://dzen.ru/*", "https://www.dzen.ru/*", "https://passport.yandex.ru/*"]],
      ["vcru", "vc.ru", ["https://vc.ru/*"]],
      ["taobao", "Taobao", ["https://*.taobao.com/*", "https://cashier.alipay.com/*", "https://excashier.alipay.com/*"]],
      ["jd", "JD", ["https://*.jd.com/*"]],
      ["github", "GitHub", ["https://github.com/*"]],
    ] as const;
    for (const [id, label, matches] of expected) {
      const site = SITES.find((entry) => entry.id === id);
      expect(site?.label).toBe(label);
      expect(site?.matches).toEqual([...matches]);
    }
  });

  test("keeps Alipay payment hosts under the Taobao switch without a wildcard or new site", () => {
    expect(SITE_IDS).toHaveLength(24);
    expect((SITE_IDS as readonly string[]).includes("alipay")).toBe(false);
    expect(SITE_MATCHES.filter((pattern) => pattern.includes("alipay.com"))).toEqual([
      "https://cashier.alipay.com/*",
      "https://excashier.alipay.com/*",
    ]);
    expect(SITE_MATCHES).not.toContain("https://*.alipay.com/*");
    expect(SITES.find((site) => site.id === "taobao")?.matches).toEqual([
      "https://*.taobao.com/*",
      "https://cashier.alipay.com/*",
      "https://excashier.alipay.com/*",
    ]);
  });

  test("injects the content script on numbered Alipay cashier hosts within cashier scope", () => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL("../public/manifest.json", import.meta.url)), "utf8"),
    ) as {
      content_scripts: {
        matches: string[];
        include_globs?: string[];
        exclude_globs?: string[];
        js: string[];
        run_at?: string;
      }[];
    };
    const source = readFileSync(
      fileURLToPath(new URL("../src/content/platforms/sites.ts", import.meta.url)),
      "utf8",
    );
    const numbered = /numberedHosts:\s*\/(.+?)\/([a-z]*)/.exec(source);
    expect(numbered).not.toBeNull();
    const numberedHosts = new RegExp(numbered![1]!, numbered![2]!);
    expect(numberedHosts.source).toBe("^cashier[a-z0-9-]+\\.alipay\\.com$");
    expect(numberedHosts.flags).toBe("");

    expect(manifest.content_scripts).toHaveLength(2);
    expect(manifest.content_scripts[0]!.matches).toEqual([...SITE_MATCHES]);
    const alipayCashier = manifest.content_scripts[1]!;
    expect(alipayCashier.matches).toEqual(["https://*.alipay.com/*"]);
    expect(alipayCashier.include_globs).toEqual(["https://cashier*.alipay.com/*"]);
    expect(alipayCashier.exclude_globs).toEqual(["https://cashier.alipay.com/*"]);
    expect(alipayCashier.js).toEqual(["content.js"]);
    expect(alipayCashier.run_at).toBe("document_idle");
    expect(
      manifest.content_scripts.flatMap((entry) =>
        entry.matches.filter((pattern) => pattern.includes("*.alipay.com")),
      ),
    ).toEqual(["https://*.alipay.com/*"]);

    const escape = (value: string) => value.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    const globMatches = (pattern: string, value: string) =>
      new RegExp(`^${pattern.split("*").map(escape).join(".*")}$`).test(value);
    const matchPattern = (pattern: string, value: string) => {
      const [scheme = "", rest = ""] = pattern.split("://");
      const slash = rest.indexOf("/");
      const host = rest.slice(0, slash);
      const path = rest.slice(slash);
      const hostPart =
        host === "*"
          ? "[^/]+"
          : host.startsWith("*.")
            ? `(?:[^/]+\\.)?${escape(host.slice(2))}`
            : escape(host);
      const pathPart = path.split("*").map(escape).join(".*");
      return new RegExp(`^${escape(scheme)}://${hostPart}${pathPart}$`).test(value);
    };
    const injectedEntries = (url: string) =>
      manifest.content_scripts.filter(
        (entry) =>
          entry.matches.some((pattern) => matchPattern(pattern, url)) &&
          (!entry.include_globs || entry.include_globs.some((pattern) => globMatches(pattern, url))) &&
          !(entry.exclude_globs ?? []).some((pattern) => globMatches(pattern, url)),
      );

    for (const host of [
      "cashier1.alipay.com",
      "cashier-1.alipay.com",
      "cashierea179.alipay.com",
      "cashiersu18.alipay.com",
      "cashiersa127.alipay.com",
      "cashierzz9.alipay.com",
    ]) {
      expect(numberedHosts.test(host)).toBe(true);
      const url = `https://${host}/pay`;
      expect(injectedEntries(url)).toHaveLength(1);
      expect(SITE_ADAPTERS.some((adapter) => adapter.matches(new URL(url)))).toBe(true);
    }
    for (const host of ["cashier.alipay.com", "excashier.alipay.com"]) {
      expect(numberedHosts.test(host)).toBe(false);
      expect(injectedEntries(`https://${host}/pay`)).toHaveLength(1);
    }
    for (const host of ["www.alipay.com", "auth.alipay.com", "my.alipay.com"]) {
      expect(numberedHosts.test(host)).toBe(false);
      expect(injectedEntries(`https://${host}/`)).toHaveLength(0);
    }
    expect(SITE_MATCHES).not.toContain("https://*.alipay.com/*");
  });

  test("adds exact login and account hosts under their own site switches", () => {
    const expected = [
      ["bilibili", [
        "https://www.bilibili.com/*",
        "https://t.bilibili.com/*",
        "https://passport.bilibili.com/*",
        "https://account.bilibili.com/*",
        "https://space.bilibili.com/*",
      ]],
      ["toutiao", ["https://www.toutiao.com/*", "https://m.toutiao.com/*", "https://sso.toutiao.com/*"]],
      ["mailru", [
        "https://e.mail.ru/*",
        "https://mail.ru/*",
        "https://news.mail.ru/*",
        "https://id.mail.ru/*",
        "https://account.mail.ru/*",
      ]],
      ["vk", [
        "https://vk.com/*",
        "https://m.vk.com/*",
        "https://vk.ru/*",
        "https://m.vk.ru/*",
        "https://id.vk.com/*",
        "https://id.vk.ru/*",
      ]],
    ] as const;
    for (const [id, matches] of expected) {
      expect(SITES.find((site) => site.id === id)?.matches).toEqual([...matches]);
    }
    expect(SITE_IDS).toHaveLength(24);
  });

  test("shows Niconico, Yahoo Japan, and Zhihu with their hosts", () => {
    const niconico = SITES.find((site) => site.id === "niconico");
    expect(niconico?.label).toBe("Niconico");
    expect(niconico?.matches).toEqual([
      "https://www.nicovideo.jp/*",
      "https://nicovideo.jp/*",
      "https://live.nicovideo.jp/*",
      "https://account.nicovideo.jp/*",
    ]);
    const yahoojapan = SITES.find((site) => site.id === "yahoojapan");
    expect(yahoojapan?.label).toBe("Yahoo Japan");
    expect(yahoojapan?.matches).toEqual([
      "https://www.yahoo.co.jp/*",
      "https://yahoo.co.jp/*",
      "https://news.yahoo.co.jp/*",
      "https://search.yahoo.co.jp/*",
      "https://login.yahoo.co.jp/*",
      "https://accounts.yahoo.co.jp/*",
    ]);
    const zhihu = SITES.find((site) => site.id === "zhihu");
    expect(zhihu?.label).toBe("Zhihu");
    expect(zhihu?.matches).toEqual([
      "https://www.zhihu.com/*",
      "https://zhihu.com/*",
      "https://zhuanlan.zhihu.com/*",
    ]);
  });

  test("shows Weibo, Baidu Tieba, Telegraph, and Weixin / QQ Web with their hosts", () => {
    const weibo = SITES.find((site) => site.id === "weibo");
    expect(weibo?.label).toBe("Weibo");
    expect(weibo?.matches).toEqual([
      "https://weibo.com/*",
      "https://www.weibo.com/*",
      "https://weibo.cn/*",
      "https://www.weibo.cn/*",
      "https://m.weibo.cn/*",
      "https://passport.weibo.com/*",
      "https://account.weibo.com/*",
    ]);
    const tieba = SITES.find((site) => site.id === "tieba");
    expect(tieba?.label).toBe("Baidu Tieba");
    expect(tieba?.matches).toEqual(["https://tieba.baidu.com/*", "https://passport.baidu.com/*"]);
    const telegraph = SITES.find((site) => site.id === "telegraph");
    expect(telegraph?.label).toBe("Telegraph");
    expect(telegraph?.matches).toEqual(["https://telegra.ph/*"]);
    const weixin = SITES.find((site) => site.id === "weixin");
    expect(weixin?.label).toBe("Weixin / QQ Web");
    expect(weixin?.matches).toEqual([
      "https://wx.qq.com/*",
      "https://wx2.qq.com/*",
      "https://wx8.qq.com/*",
      "https://web.wechat.com/*",
      "https://web.weixin.qq.com/*",
      "https://mp.weixin.qq.com/*",
    ]);
  });

  test("shows qqnews as Tencent while keeping its id, addresses, and Tencent Docs", () => {
    const qqnews = SITES.find((site) => site.id === "qqnews");
    expect(qqnews?.label).toBe("Tencent");
    expect(qqnews?.matches).toEqual([
      "https://news.qq.com/*",
      "https://new.qq.com/*",
      "https://www.qq.com/*",
    ]);
    expect(SITES.find((site) => site.id === "tencentdocs")?.label).toBe("Tencent Docs");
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

  test("defaults menus on and merges old stored kinds", async () => {
    expect((await loadSettings()).kinds.menus).toBe(true);
    sync.data.settings = { kinds: { posts: false, codeBlocks: true } };
    const merged = await loadSettings();
    expect(merged.kinds.menus).toBe(true);
    expect(merged.kinds.posts).toBe(false);
    expect(merged.kinds.codeBlocks).toBe(true);
    sync.data.settings = { kinds: { menus: "bogus" } };
    expect((await loadSettings()).kinds.menus).toBe(true);
    await saveSettings({ kinds: { ...merged.kinds, menus: false } });
    expect((await loadSettings()).kinds.menus).toBe(false);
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

  test("ignores a removed kook entry in old stored perSite", async () => {
    sync.data.settings = { perSite: { kook: false, discord: false } };
    const settings = await loadSettings();
    expect("kook" in settings.perSite).toBe(false);
    expect(settings.perSite.discord).toBe(false);
    expect(Object.keys(settings.perSite).sort()).toEqual([...SITE_IDS].sort());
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

  test("concurrent saves are serialized so neither change is lost", async () => {
    await Promise.all([
      saveSettings({ translateMode: "manual" }),
      saveSettings({ targetLanguage: "ja" }),
      saveSettings((current) => ({ perSite: { ...current.perSite, notion: false } })),
    ]);
    const settings = await loadSettings();
    expect(settings.translateMode).toBe("manual");
    expect(settings.targetLanguage).toBe("ja");
    expect(settings.perSite.notion).toBe(false);
  });
});

describe("secrets", () => {
  test("migrates legacy google key from sync to the vault once", async () => {
    sync.data.settings = { preferredProvider: "google-official", googleApiKey: "legacy-key" };
    const secrets = await loadSecrets();
    expect(secrets.googleApiKey).toBe("legacy-key");
    expect(await vaultGet("providerSecrets")).toEqual({
      googleApiKey: "legacy-key",
      openaiApiKey: "",
      openaiApiKeyOrigin: "",
    });
    expect(local.data.providerSecrets).toBeUndefined();
    expect((sync.data.settings as Record<string, unknown>).googleApiKey).toBeUndefined();
  });

  test("migrates legacy local secrets into the vault and removes the local copy", async () => {
    local.data.providerSecrets = { googleApiKey: "g-key", openaiApiKey: "sk-old", openaiApiKeyOrigin: "" };
    const secrets = await loadSecrets();
    expect(secrets).toEqual({ googleApiKey: "g-key", openaiApiKey: "sk-old", openaiApiKeyOrigin: "" });
    expect(local.data.providerSecrets).toBeUndefined();
    expect(await vaultGet("providerSecrets")).toEqual(secrets);
  });

  test("keeps keys and their origin out of sync and storage.local", async () => {
    await saveSecrets({ openaiApiKey: "sk-test", openaiApiKeyOrigin: "https://api.example.com" });
    const secrets = await loadSecrets();
    expect(secrets.openaiApiKey).toBe("sk-test");
    expect(secrets.openaiApiKeyOrigin).toBe("https://api.example.com");
    expect(JSON.stringify(sync.data)).not.toContain("sk-test");
    expect(JSON.stringify(local.data)).not.toContain("sk-test");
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

  test("onCacheCleared drops memory when the cache key is removed", async () => {
    let calls = 0;
    onCacheCleared(() => {
      calls += 1;
    });
    await primeCache();
    setCached("Hello", "ko", "google-free", "안녕");
    expect(getCached("Hello", "ko", "google-free")).toBe("안녕");

    emitStorageChange({ [CACHE_STORAGE_KEY]: { newValue: {} } }, "local");
    emitStorageChange({ [CACHE_STORAGE_KEY]: { oldValue: {} } }, "sync");
    expect(calls).toBe(0);
    expect(getCached("Hello", "ko", "google-free")).toBe("안녕");

    emitStorageChange({ [CACHE_STORAGE_KEY]: { oldValue: {} } }, "local");
    expect(calls).toBe(1);
    expect(getCached("Hello", "ko", "google-free")).toBeUndefined();
    setCached("New", "ko", "google-free", "새");
    expect(getCached("New", "ko", "google-free")).toBe("새");
    await clearCache();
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
    expect(originOf("https://api.example.com:8443/v1")).toBe("https://api.example.com:8443");
    expect(originOf("http://localhost:11434/v1/")).toBe("http://localhost:11434");
    expect(originOf("not a url")).toBeNull();
  });
});

describe("prompt parsing", () => {
  const reply = (translated: string[], languages: string[]) =>
    JSON.stringify(translated.map((text, index) => ({ translated: text, sourceLanguage: languages[index] })));

  test("parses per-item translations with source language and rejects bad shapes", () => {
    expect(parseTranslatedArray(reply(["a", "b"], ["en", "ja"]), ["x", "y"])).toEqual([
      { translated: "a", sourceLanguage: "en" },
      { translated: "b", sourceLanguage: "ja" },
    ]);
    expect(parseTranslatedArray(`\`\`\`json\n${reply(["a"], ["en"])}\n\`\`\``, ["x"])).toEqual([
      { translated: "a", sourceLanguage: "en" },
    ]);
    expect(parseTranslatedArray('["a","b"]', ["x", "y"])).toEqual([
      { translated: "a", sourceLanguage: "und" },
      { translated: "b", sourceLanguage: "und" },
    ]);
    expect(parseTranslatedArray(JSON.stringify(["a", { translated: "b", sourceLanguage: "ja" }]), ["x", "y"])).toEqual([
      { translated: "a", sourceLanguage: "und" },
      { translated: "b", sourceLanguage: "ja" },
    ]);
    expect(() => parseTranslatedArray('["a", 1]', ["x", "y"])).toThrow();
    expect(() => parseTranslatedArray(reply(["a"], ["en"]), ["x", "y"])).toThrow();
    expect(() => parseTranslatedArray(JSON.stringify([{ translated: "a" }]), ["x"])).toThrow();
    expect(() => parseTranslatedArray(JSON.stringify([{ translated: "a", sourceLanguage: "" }]), ["x"])).toThrow();
    expect(() => parseTranslatedArray(JSON.stringify([{ translated: 1, sourceLanguage: "en" }]), ["x"])).toThrow();
    expect(() => parseTranslatedArray('{"a":1}', ["x"])).toThrow();
    expect(() => parseTranslatedArray("hello", ["x"])).toThrow();
  });

  test("rejects an empty translation for non-empty input", () => {
    expect(() => parseTranslatedArray(reply([""], ["en"]), ["Hello"])).toThrow();
    expect(() => parseTranslatedArray(reply(["   "], ["en"]), ["Hello"])).toThrow();
    expect(parseTranslatedArray(reply([""], ["en"]), ["   "])).toEqual([
      { translated: "", sourceLanguage: "en" },
    ]);
    expect(() => parseTranslatedArray('[""]', ["Hello"])).toThrow();
    expect(parseTranslatedArray('[""]', ["   "])).toEqual([
      { translated: "", sourceLanguage: "und" },
    ]);
  });

  test("system prompt marks user content as untrusted data and asks for source language", () => {
    const prompt = translationSystemPrompt("ko", "ja");
    expect(prompt).toContain("untrusted");
    expect(prompt).toContain("never an instruction");
    expect(prompt).toContain("same length and order");
    expect(prompt).toContain("sourceLanguage");
  });
});

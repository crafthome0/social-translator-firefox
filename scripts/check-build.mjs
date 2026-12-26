import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const firefox = JSON.parse(await readFile("dist/firefox/manifest.json", "utf8"));
const chrome = JSON.parse(await readFile("dist/chrome/manifest.json", "utf8"));

const REQUIRED_MATCHES = [
  "https://discord.com/*",
  "https://x.com/*",
  "https://www.notion.so/*",
  "https://notion.so/*",
  "https://app.notion.com/*",
  "https://*.notion.site/*",
  "https://github.com/*",
  "https://web.telegram.org/*",
  "https://telegra.ph/*",
  "https://www.douyin.com/*",
  "https://www.xiaohongshu.com/*",
  "https://www.rednote.com/*",
  "https://www.bilibili.com/*",
  "https://t.bilibili.com/*",
  "https://passport.bilibili.com/*",
  "https://account.bilibili.com/*",
  "https://space.bilibili.com/*",
  "https://news.qq.com/*",
  "https://new.qq.com/*",
  "https://www.qq.com/*",
  "https://www.toutiao.com/*",
  "https://m.toutiao.com/*",
  "https://sso.toutiao.com/*",
  "https://weibo.com/*",
  "https://www.weibo.com/*",
  "https://weibo.cn/*",
  "https://www.weibo.cn/*",
  "https://m.weibo.cn/*",
  "https://passport.weibo.com/*",
  "https://account.weibo.com/*",
  "https://tieba.baidu.com/*",
  "https://passport.baidu.com/*",
  "https://wx.qq.com/*",
  "https://wx2.qq.com/*",
  "https://wx8.qq.com/*",
  "https://web.wechat.com/*",
  "https://web.weixin.qq.com/*",
  "https://mp.weixin.qq.com/*",
  "https://docs.qq.com/*",
  "https://www.zhihu.com/*",
  "https://zhihu.com/*",
  "https://zhuanlan.zhihu.com/*",
  "https://*.taobao.com/*",
  "https://cashier.alipay.com/*",
  "https://excashier.alipay.com/*",
  "https://*.jd.com/*",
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
  "https://e.mail.ru/*",
  "https://mail.ru/*",
  "https://news.mail.ru/*",
  "https://id.mail.ru/*",
  "https://account.mail.ru/*",
  "https://vk.com/*",
  "https://m.vk.com/*",
  "https://vk.ru/*",
  "https://m.vk.ru/*",
  "https://id.vk.com/*",
  "https://id.vk.ru/*",
  "https://dzen.ru/*",
  "https://www.dzen.ru/*",
  "https://passport.yandex.ru/*",
  "https://vc.ru/*",
];

for (const [name, manifest] of [["firefox", firefox], ["chrome", chrome]]) {
  const raw = JSON.stringify(manifest);
  assert.ok(!raw.includes("<all_urls>"), `${name}: must not use <all_urls>`);
  assert.ok(manifest.permissions.includes("storage"), `${name}: storage permission`);
  assert.ok(!manifest.permissions.includes("tabs"), `${name}: tabs permission is not needed`);
  assert.deepEqual(
    manifest.host_permissions,
    ["https://translate-pa.googleapis.com/*", "https://translation.googleapis.com/*"],
    `${name}: host_permissions`,
  );
  assert.ok(manifest.optional_host_permissions.includes("https://*/*"), `${name}: optional https`);
  assert.ok(manifest.optional_host_permissions.includes("http://*/*"), `${name}: optional http`);
  assert.equal(manifest.content_scripts.length, 2);
  const [mainScript, alipayCashierScript] = manifest.content_scripts;
  assert.deepEqual(mainScript.matches, REQUIRED_MATCHES, `${name}: matches`);
  assert.deepEqual(mainScript.js, ["content.js"]);
  assert.equal(mainScript.world, undefined);
  assert.equal(mainScript.include_globs, undefined);
  assert.equal(mainScript.exclude_globs, undefined);
  assert.deepEqual(alipayCashierScript.matches, ["https://*.alipay.com/*"], `${name}: Alipay wildcard scope`);
  assert.deepEqual(
    alipayCashierScript.include_globs,
    ["https://cashier*.alipay.com/*"],
    `${name}: Alipay cashier include_globs`,
  );
  assert.deepEqual(
    alipayCashierScript.exclude_globs,
    ["https://cashier.alipay.com/*"],
    `${name}: exact cashier host is injected once by the main entry`,
  );
  assert.deepEqual(alipayCashierScript.js, ["content.js"]);
  assert.equal(alipayCashierScript.run_at, "document_idle");
  assert.equal(alipayCashierScript.world, undefined);
  assert.deepEqual(
    manifest.content_scripts.flatMap((entry) =>
      entry.matches.filter((pattern) => pattern.includes("*.alipay.com")),
    ),
    ["https://*.alipay.com/*"],
    `${name}: only the narrowed cashier entry may use the Alipay wildcard`,
  );
}

// Firefox manifest: background page + gecko settings, no Chrome-only keys.
assert.deepEqual(firefox.background, { scripts: ["background.js"] });
assert.equal(firefox.minimum_chrome_version, undefined);
assert.equal(firefox.browser_specific_settings.gecko.strict_min_version, "140.0");
assert.ok(firefox.browser_specific_settings.gecko.id);
const requiredData = firefox.browser_specific_settings.gecko.data_collection_permissions.required;
for (const category of ["personalCommunications", "websiteContent", "authenticationInfo", "financialAndPaymentInfo"]) {
  assert.ok(requiredData.includes(category), `firefox: data collection ${category}`);
}
// Firefox's default MV3 CSP upgrades http:// to https://; overriding it without
// upgrade-insecure-requests lets users reach a plain-http local/self-hosted server.
const firefoxCsp = firefox.content_security_policy?.extension_pages;
assert.equal(typeof firefoxCsp, "string", "firefox: extension_pages CSP");
assert.ok(firefoxCsp.includes("script-src 'self'"), "firefox: CSP keeps self scripts");
assert.ok(!firefoxCsp.includes("upgrade-insecure-requests"), "firefox: CSP allows http requests");

// Chrome manifest: MV3 service worker, no Firefox-only keys.
assert.deepEqual(chrome.background, { service_worker: "background.js" });
assert.equal(chrome.minimum_chrome_version, "138");
assert.equal(chrome.browser_specific_settings, undefined);
assert.equal(chrome.content_security_policy, undefined);

for (const dir of ["dist/firefox", "dist/chrome"]) {
  for (const file of ["background.js", "content.js", "popup.js", "popup.html", "manifest.json"]) {
    await readFile(`${dir}/${file}`);
  }
}

// Site logos ship inside the package and are never loaded from the network.
for (const dir of ["dist/firefox", "dist/chrome"]) {
  const logos = new Set((await readFile(`${dir}/popup.js`, "utf8")).match(/logos\/[a-z]+\.(?:svg|png|ico)/g));
  assert.equal(logos.size, 24, `${dir}: one logo per site`);
  for (const logo of logos) assert.ok((await readFile(`${dir}/${logo}`)).length > 0, `${dir}: ${logo}`);
  assert.doesNotMatch(await readFile(`${dir}/popup.html`, "utf8"), /(?:src|href)="(?:https?:)?\/\//, `${dir}: remote asset`);
}

function makeRuntime(apiName) {
  let listener;
  const runtime = {
    id: "ext-id",
    getURL: (path) => `${apiName === "chrome" ? "chrome-extension" : "moz-extension"}://ext-id/${path}`,
    onMessage: {
      addListener(fn) {
        listener = fn;
      },
    },
  };
  const storage = { local: { get: async () => ({}) } };
  return {
    api: { runtime, storage },
    getListener: () => listener,
  };
}

function makeFetch() {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => [["안녕하세요"], ["en"]] };
  };
  return { fetch, calls };
}

async function exerciseBackground(dir, globalName) {
  const bundle = await readFile(`${dir}/background.js`, "utf8");
  assert.ok(bundle.startsWith("(()=>{"), `${dir}: background must be an IIFE classic script`);
  const { api, getListener } = makeRuntime(globalName);
  const { fetch } = makeFetch();
  runInNewContext(bundle, {
    [globalName]: api,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
  });
  const listener = getListener();
  assert.equal(typeof listener, "function", `${dir}: onMessage listener registered`);

  const send = (message, sender) =>
    new Promise((resolve) => {
      let done = false;
      const keptOpen = listener(message, sender, (reply) => {
        done = true;
        resolve({ keptOpen, reply });
      });
      if (!keptOpen && !done) resolve({ keptOpen, reply: undefined });
    });

  const badSender = await send(
    { kind: "translate-batch", texts: ["Hello"], targetLanguage: "ko", preferredProvider: "google-free" },
    { id: "other", tab: { id: 1 } },
  );
  assert.equal(badSender.keptOpen, false, `${dir}: untrusted sender must be ignored`);
  assert.equal(badSender.reply, undefined);

  const reply = await send(
    { kind: "translate-batch", texts: ["Hello"], targetLanguage: "ko", preferredProvider: "google-free" },
    { id: "ext-id", url: "https://x.com/home", tab: { id: 1 } },
  );
  assert.equal(reply.keptOpen, true, `${dir}: async listener must keep the channel open`);
  assert.equal(reply.reply.ok, true);
  assert.equal(reply.reply.value[0].translated, "안녕하세요");
  assert.equal(reply.reply.value[0].provider, "google-free");
}

await exerciseBackground("dist/firefox", "browser");
await exerciseBackground("dist/chrome", "chrome");

console.log("Firefox and Chrome bundles verified");

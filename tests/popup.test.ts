import { afterAll, beforeAll, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { SITE_IDS, SITES } from "../src/lib/sites";

interface WebView {
  navigate(url: string): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  close(): void;
}
// shortcut: @types/bun 1.3.10 predates WebView, drop the cast when the types are updated
const { WebView } = Bun as unknown as { WebView: new (size: { width: number; height: number }) => WebView };

const root = fileURLToPath(new URL("..", import.meta.url));
/** Extension storage that, like the real one, outlives the popup. */
const FAKE_API = `<script>
  const area = (name) => ({
    get: async (key) => JSON.parse(localStorage.getItem(name + key) ?? "{}"),
    set: async (values) => {
      if (name === "sync:") {
        window.__syncSetCalls = (window.__syncSetCalls ?? 0) + 1;
        const delay = Number(localStorage.getItem("syncDelay") ?? 5);
        await new Promise((done) => setTimeout(done, delay));
      }
      for (const key in values) localStorage.setItem(name + key, JSON.stringify({ [key]: values[key] }));
      if (name === "sync:" && localStorage.getItem("syncEcho") === "true") {
        const echo = () => {
          window.__emitStorageChange(
            "sync",
            Object.fromEntries(Object.keys(values).map((key) => [key, { newValue: values[key] }])),
          );
          window.__syncEchoes = (window.__syncEchoes ?? 0) + 1;
        };
        const echoDelay = Number(localStorage.getItem("echoDelay") ?? 0);
        if (echoDelay > 0) setTimeout(echo, echoDelay);
        else echo();
      }
    },
  });
  const storageListeners = [];
  window.__emitStorageChange = (areaName, changes) => {
    for (const listener of storageListeners) listener(changes, areaName);
  };
  window.browser = {
    storage: {
      sync: area("sync:"),
      local: area("local:"),
      onChanged: { addListener(listener) { storageListeners.push(listener); } },
    },
    runtime: {
      id: "ext-id",
      ...(localStorage.getItem("noManifest") ? {} : { getManifest: () => (__MANIFEST__) }),
      getURL: (path) => "chrome-extension://ext-id/" + path,
      async sendMessage(message) {
        if (message.kind === "openai-models") {
          window.__openaiModelsRequests = (window.__openaiModelsRequests ?? 0) + 1;
          const delay = Number(localStorage.getItem("modelsDelay") ?? 0);
          if (delay > 0) await new Promise((done) => setTimeout(done, delay));
          return JSON.parse(localStorage.getItem("modelsReply") ?? '{"ok":false,"error":"not mocked"}');
        }
        if (message.kind === "codex-models") {
          window.__codexModelsRequests = (window.__codexModelsRequests ?? 0) + 1;
          if (localStorage.getItem("permissionGranted") === "false") {
            return { ok: false, error: "TranslationError: Codex host permission not granted" };
          }
          const delay = Number(localStorage.getItem("codexModelsDelay") ?? 0);
          if (delay > 0) await new Promise((done) => setTimeout(done, delay));
          return JSON.parse(localStorage.getItem("codexModelsReply") ?? '{"ok":false,"error":"not mocked"}');
        }
        if (message.kind === "translation-error") {
          return JSON.parse(localStorage.getItem("translationErrorReply") ?? '{"ok":true,"value":null}');
        }
        if (message.kind === "codex-status") {
          return JSON.parse(localStorage.getItem("codexStatusReply") ?? '{"ok":true,"value":{"loggedIn":false}}');
        }
        return { ok: false, error: "not mocked" };
      },
    },
    permissions: {
      async contains() {
        return localStorage.getItem("permissionGranted") !== "false";
      },
      async request({ origins }) {
        window.__permissionRequests = window.__permissionRequests ?? [];
        window.__permissionRequests.push(origins);
        localStorage.setItem("permissionGranted", "true");
        return true;
      },
    },
    tabs: { async create() {} },
    windows: {
      async create(options) {
        window.__windowCreateCalls = window.__windowCreateCalls ?? [];
        window.__windowCreateCalls.push(options);
      },
    },
  };
</script>`;

let server: ReturnType<typeof Bun.serve>;
let view: WebView;
const run = <T>(expression: string) => view.evaluate(expression) as Promise<T>;
/** Waits less than the 5s test timeout: an evaluate() left hanging would also fail every later test. */
const waitUntil = async (condition: string, timeoutMs = 3000) => {
  const met = await run<boolean>(`(async () => {
    const deadline = Date.now() + ${timeoutMs};
    while (!(${condition})) {
      if (Date.now() > deadline) return false;
      await new Promise((done) => setTimeout(done, 10));
    }
    return true;
  })()`);
  if (!met) throw new Error(`not met within ${timeoutMs}ms: ${condition}`);
};
/** Fake saves land late, so a test must see its own save stored before it seeds or clears storage. */
const waitStored = (expected: Record<string, unknown>) =>
  waitUntil(`Object.entries(${JSON.stringify(expected)}).every(
    ([key, value]) => JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings?.[key] === value,
  )`);
const open = async () => {
  await view.navigate(server.url.href);
  await waitUntil(`document.querySelector("#cache-info").textContent`);
  await run(`Promise.all([...document.images].map((image) => image.decode())).then(() => undefined)`);
};
const visible = () =>
  run<boolean[]>(`["kind-posts", "source-auto", "site-list"].map((id) => document.getElementById(id).checkVisibility())`);
const wait = (ms: number) => run(`new Promise((done) => setTimeout(done, ${ms}))`);
const resetAll = async () => {
  await view.navigate(`${server.url.origin}/blank`);
  await run(`(async () => {
    localStorage.clear();
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase("social-translator-secrets");
      request.onsuccess = request.onerror = request.onblocked = () => resolve(undefined);
    });
  })()`);
};
const readSecret = () =>
  run<Record<string, unknown> | null>(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("social-translator-secrets", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const value = await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readonly");
      const get = tx.objectStore("kv").get("providerSecrets");
      get.onsuccess = () => resolve(get.result ?? null);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return value;
  })()`);

beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [`${root}src/popup/index.ts`], target: "browser", format: "esm" });
  const script = await built.outputs[0]!.text();
  const fakeApi = FAKE_API.replace("__MANIFEST__", await Bun.file(`${root}public/manifest.json`).text());
  const html = (await Bun.file(`${root}public/popup.html`).text()).replace("<body>", `<body>${fakeApi}`);
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") return new Response(html, { headers: { "content-type": "text/html" } });
      if (pathname === "/blank") return new Response("<!doctype html><title>blank</title>");
      if (pathname === "/popup.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
      return new Response(Bun.file(`${root}public${pathname}`));
    },
  });
  view = new WebView({ width: 330, height: 900 });
});
afterAll(() => {
  view.close();
  void server.stop(true);
});

test("every site shows its own packaged logo beside its name", async () => {
  await open();
  const rows = await run<{ name: string; src: string; width: number }[]>(
    `[...document.querySelectorAll("#site-list label")].map((row) => {
      const image = row.querySelector("img");
      return { name: row.textContent, src: new URL(image.src).pathname, width: image.naturalWidth };
    })`,
  );
  expect(rows.map(({ name }) => name)).toEqual(SITES.map(({ label }) => label));
  rows.forEach(({ src, width }, index) => {
    expect(src).toStartWith(`/logos/${SITES[index]!.id}.`);
    expect(width).toBeGreaterThan(0);
  });
});

test("sites are grouped by country in the existing site list", async () => {
  await open();
  const groups = await run<{ country: string; ids: string[] }[]>(
    `[...document.querySelectorAll("#site-list .site-group")].map((group) => ({
      country: group.querySelector(".site-country")?.textContent,
      ids: [...group.querySelectorAll("input[data-site]")].map((box) => box.dataset.site),
    }))`,
  );
  expect(groups).toEqual([
    { country: "국제", ids: ["discord", "x", "notion", "github", "telegram", "telegraph"] },
    {
      country: "중국",
      ids: ["douyin", "xiaohongshu", "bilibili", "qqnews", "toutiao", "weibo", "tieba", "weixin", "tencentdocs", "zhihu", "taobao", "jd"],
    },
    { country: "일본", ids: ["niconico", "yahoojapan"] },
    { country: "러시아", ids: ["mailru", "vk", "dzen", "vcru"] },
  ]);
  expect(await run<number>(`document.querySelectorAll("#site-list input[data-site]").length`)).toBe(SITE_IDS.length);
});

test("removes the address grant button and puts 모델 불러오기 beside the model field", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "openai-compatible", openaiBaseUrl: "https://llm.example.com/v1" },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "model-a" }] }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#openai-model-pick option").length >= 1`);
  const info = await run<{
    grant: boolean;
    grantText: boolean;
    button: string | null;
    nextToPick: boolean;
    pickLabel: string | null;
    directBelow: boolean;
    inputLabel: string | null;
    inputVisible: boolean;
    buttonInInputRow: boolean;
    type: string | null;
  }>(`(() => {
    const pickRow = document.getElementById("openai-model-pick-row");
    const pick = document.getElementById("openai-model-pick");
    const inputRow = document.getElementById("openai-model-row");
    const input = document.getElementById("openai-model");
    const button = document.getElementById("openai-models-load");
    return {
      grant: Boolean(document.getElementById("openai-grant")),
      grantText: [...document.querySelectorAll("button")].some((node) => node.textContent === "주소 접근 허용"),
      button: button?.textContent ?? null,
      nextToPick: Boolean(button && pick && button.parentElement === pickRow && pick.nextElementSibling === button),
      pickLabel: pickRow?.querySelector("span")?.textContent ?? null,
      directBelow: Boolean(inputRow && pickRow && (pickRow.compareDocumentPosition(inputRow) & Node.DOCUMENT_POSITION_FOLLOWING)),
      inputLabel: document.getElementById("openai-model-label")?.textContent ?? null,
      inputVisible: Boolean(input?.checkVisibility()),
      buttonInInputRow: Boolean(button && inputRow?.contains(button)),
      type: button?.type ?? null,
    };
  })()`);
  expect(info).toEqual({
    grant: false,
    grantText: false,
    button: "모델 불러오기",
    nextToPick: true,
    pickLabel: "모델",
    directBelow: true,
    inputLabel: "직접 입력",
    inputVisible: true,
    buttonInInputRow: false,
    type: "button",
  });

  await run(`localStorage.setItem("modelsReply", JSON.stringify({ ok: false, error: "HTTP 404" }))`);
  await open();
  await waitUntil(`!document.getElementById("openai-model-error").hidden`);
  expect(
    await run<{ pickHidden: boolean; label: string | null; nextToInput: boolean }>(`(() => {
      const inputRow = document.getElementById("openai-model-row");
      const input = document.getElementById("openai-model");
      const button = document.getElementById("openai-models-load");
      return {
        pickHidden: !document.getElementById("openai-model-pick-row").checkVisibility(),
        label: document.getElementById("openai-model-label")?.textContent ?? null,
        nextToInput: Boolean(button && input && button.parentElement === inputRow && input.nextElementSibling === button),
      };
    })()`),
  ).toEqual({ pickHidden: true, label: "모델", nextToInput: true });
  await resetAll();
});

test("모델 불러오기 requests permission inside the click and then lists models", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("permissionGranted", "false");
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "openai-compatible", openaiBaseUrl: "https://llm.example.com/v1" },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "model-a" }, { id: "model-b" }] }));
  })()`);
  await open();
  await waitUntil(`document.getElementById("openai-permission").textContent === "허용 필요"`);
  expect(await run<number>(`document.querySelectorAll("#openai-model-list option").length`)).toBe(0);
  const click = await run<{ requests: string[][]; options: number }>(`(() => {
    window.__permissionRequests = [];
    document.getElementById("openai-models-load").click();
    return {
      requests: window.__permissionRequests.slice(),
      options: document.querySelectorAll("#openai-model-list option").length,
    };
  })()`);
  expect(click.requests).toEqual([["https://llm.example.com/*"]]);
  expect(click.options).toBe(0);
  await waitUntil(`document.querySelectorAll("#openai-model-list option").length >= 2`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-model-list option")].map((option) => option.value)`),
  ).toEqual(["model-a", "model-b"]);
  expect(await run<string>(`document.getElementById("openai-permission").textContent`)).toBe("허용됨");
  expect(await run<boolean>(`document.getElementById("openai-model-pick-row").checkVisibility()`)).toBe(true);
  await resetAll();
});

test("direct model typing still gets permission when the server has no model list", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("permissionGranted", "false");
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "typed-model",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: false, error: "HTTP 404" }));
  })()`);
  await open();
  await waitUntil(`document.getElementById("openai-permission").textContent === "허용 필요"`);
  expect(await run<boolean>(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "typed-model";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input.disabled === false && input.value === "typed-model";
  })()`)).toBe(true);
  await run(`(() => {
    window.__permissionRequests = [];
    document.getElementById("openai-models-load").click();
  })()`);
  expect(await run<string[][]>(`window.__permissionRequests`)).toEqual([["https://llm.example.com/*"]]);
  await waitUntil(`!document.getElementById("openai-model-error").hidden`);
  expect(await run<string>(`document.getElementById("openai-model-error").textContent`)).toBe(
    "모델 목록을 불러오지 못했어요",
  );
  expect(await run<string>(`document.getElementById("openai-permission").textContent`)).toBe("허용됨");
  expect(await run<boolean>(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "typed-after";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input.disabled === false && input.value === "typed-after";
  })()`)).toBe(true);
  await resetAll();
});

test("opens the popup in a separate window", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({
    settings: { preferredProvider: "openai-compatible" },
  }))`);
  await open();
  expect(
    await run<Record<string, unknown>>(`(() => {
      const button = document.getElementById("open-window");
      const icon = button?.querySelector("svg");
      return {
        text: button?.textContent.trim() ?? null,
        label: button?.getAttribute("aria-label") ?? null,
        title: button?.title ?? null,
        iconHidden: icon?.getAttribute("aria-hidden") ?? null,
        iconStroke: icon?.getAttribute("stroke") ?? null,
        iconVisible: Boolean(icon?.checkVisibility() && icon.getBoundingClientRect().width > 0),
        type: button?.type ?? null,
        inHeader: Boolean(button?.closest(".title-row")),
      };
    })()`),
  ).toEqual({
    text: "",
    label: "별도 창으로 열기",
    title: "별도 창으로 열기",
    iconHidden: "true",
    iconStroke: "currentColor",
    iconVisible: true,
    type: "button",
    inHeader: true,
  });
  await run(`(() => {
    window.__windowCreateCalls = [];
    document.getElementById("open-window").click();
  })()`);
  await run(`new Promise((done) => setTimeout(done, 10))`);
  expect(
    await run<{ url: string; type: string; width: number; height: number }[]>(`window.__windowCreateCalls`),
  ).toEqual([{ url: "chrome-extension://ext-id/popup.html", type: "popup", width: 360, height: 760 }]);
  await resetAll();
});

/** Runs in a window as narrow as the toolbar popup. */
const atPopupWidth = async (body: () => Promise<void>) => {
  const wide = view;
  view = new WebView({ width: 300, height: 900 });
  try {
    await body();
  } finally {
    view.close();
    view = wide;
  }
};

test("shows only the manifest version beside the title, on one line at 300px", async () => {
  const { version } = (await Bun.file(`${root}public/manifest.json`).json()) as { version: string };
  await atPopupWidth(async () => {
    await open();
    expect(
      await run<Record<string, unknown>>(`(() => {
        const title = document.querySelector(".title-row h1");
        const version = document.getElementById("version");
        const [a, b, c] = [title, version, document.getElementById("open-window")].map((node) => node.getBoundingClientRect());
        return {
          title: title.textContent,
          version: version.textContent,
          besideTitle: title.nextElementSibling === version,
          inOrder: a.right <= b.left && b.right <= c.left,
          oneLine: a.height < 30 && b.height < 30 && b.top < a.bottom && a.top < b.bottom,
        };
      })()`),
    ).toEqual({ title: "Social Translator", version: `v${version}`, besideTitle: true, inOrder: true, oneLine: true });

    await run(`localStorage.setItem("noManifest", "1")`);
    await open();
    expect(await run<string>(`document.getElementById("version").textContent`)).toBe("");
    await run(`localStorage.removeItem("noManifest")`);
  });
});

test("nothing overflows sideways at 300px with any engine, long values, or model pickers", async () => {
  const long = "long-value-".repeat(20);
  /** Names of the elements past the body's content edge, plus the page itself when it scrolls sideways. */
  const overflowing = () =>
    run<string[]>(`(() => {
      const page = document.documentElement;
      const body = document.body;
      const edge = body.getBoundingClientRect().right - parseFloat(getComputedStyle(body).paddingRight);
      const past = [...document.querySelectorAll("fieldset, label, span, p, input, select, button, .model-row, .title-row")]
        .filter((node) => node.checkVisibility() && node.getBoundingClientRect().right > edge + 0.01)
        .map((node) => node.id || node.tagName);
      if (page.scrollWidth > page.clientWidth) past.push("page " + page.scrollWidth + " > " + page.clientWidth);
      return past;
    })()`);
  const failures: string[] = [];
  await atPopupWidth(async () => {
    for (const withModels of [false, true]) {
      for (const engine of ["google-free", "google-official", "openai-compatible", "codex"]) {
        await resetAll();
        const reply = withModels ? { ok: true, value: [{ id: long }] } : { ok: false, error: long };
        await run(`(() => {
          localStorage.setItem("sync:settings", JSON.stringify({ settings: ${JSON.stringify({
            preferredProvider: engine,
            openaiBaseUrl: `https://${"sub.".repeat(20)}example.com/v1`,
            openaiModel: long,
            codexModel: long,
            sourceLanguages: ["en"],
          })} }));
          localStorage.setItem("modelsReply", ${JSON.stringify(JSON.stringify(reply))});
          localStorage.setItem("codexModelsReply", ${JSON.stringify(JSON.stringify(reply))});
          localStorage.setItem("codexStatusReply", ${JSON.stringify(
            JSON.stringify({ ok: true, value: { loggedIn: true, email: `${long}@example.com` } }),
          )});
        })()`);
        await open();
        const section = { "openai-compatible": "openai", codex: "codex" }[engine];
        if (section) {
          await waitUntil(
            withModels
              ? `document.getElementById("${section}-model-pick").checkVisibility()`
              : `document.getElementById("${section}-model-error").checkVisibility()`,
          );
        }
        await run(`["google-api-key", "openai-api-key"].forEach((id) => { document.getElementById(id).value = "${long}"; })`);
        const past = await overflowing();
        if (past.length > 0) failures.push(`${engine}${withModels ? " with models" : ""}: ${past.join(", ")}`);
        if (section) {
          expect(
            await run<number>(`document.getElementById("${section}-model").getBoundingClientRect().width`),
          ).toBeGreaterThan(60);
        }
      }
    }
    await resetAll();
  });
  expect(failures).toEqual([]);
}, 20_000);

test("ignores a removed kook entry in old stored settings", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({ settings: { perSite: { kook: false, discord: false } } }))`);
  await open();
  const rows = await run<{ id: string; checked: boolean }[]>(
    `[...document.querySelectorAll("#site-list label")].map((row) => {
      const box = row.querySelector("input[data-site]");
      return { id: box.dataset.site, checked: box.checked };
    })`,
  );
  expect(rows.map(({ id }) => id)).toEqual([...SITE_IDS]);
  expect(rows.some(({ id }) => id === "kook")).toBe(false);
  expect(rows.find(({ id }) => id === "discord")?.checked).toBe(false);
  expect(rows.filter(({ checked }) => checked)).toHaveLength(SITE_IDS.length - 1);
  await resetAll();
});

test("site group offers 전체 켜짐 and 전체 꺼짐 buttons in the existing button style", async () => {
  await run(`localStorage.clear()`);
  await open();
  const buttons = await run<{ text: string; type: string; inSite: boolean; sameStyle: boolean }[]>(
    `["sites-on", "sites-off"].map((id) => {
      const button = document.getElementById(id);
      const fieldset = button.closest("fieldset");
      const legend = fieldset.querySelector("legend").textContent;
      const existing = getComputedStyle(document.getElementById("clear-cache"));
      const style = getComputedStyle(button);
      return {
        text: button.textContent,
        type: button.type,
        inSite: legend === "사이트",
        sameStyle: ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "cursor", "fontSize", "borderStyle"].every(
          (key) => style[key] === existing[key],
        ),
      };
    })`,
  );
  expect(buttons).toEqual([
    { text: "전체 켜짐", type: "button", inSite: true, sameStyle: true },
    { text: "전체 꺼짐", type: "button", inSite: true, sameStyle: true },
  ]);
});

test("site bulk buttons change all checkboxes with one save and keep concurrent changes", async () => {
  await run(`localStorage.clear()`);
  await open();
  expect(
    await run<boolean>(`[...document.querySelectorAll("#site-list input[data-site]")].every((box) => box.checked)`),
  ).toBe(true);

  await run(`(() => {
    window.__syncSetCalls = 0;
    document.getElementById("sites-off").click();
    const enabled = document.getElementById("enabled");
    enabled.checked = false;
    enabled.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored && stored.enabled === false && Object.values(stored.perSite).every((value) => value === false));
  })()`);
  expect(
    await run<boolean>(`[...document.querySelectorAll("#site-list input[data-site]")].every((box) => !box.checked)`),
  ).toBe(true);
  const saved = await run<{ enabled: boolean; perSite: Record<string, boolean> }>(
    `JSON.parse(localStorage.getItem("sync:settings")).settings`,
  );
  expect(saved.enabled).toBe(false);
  expect(Object.keys(saved.perSite).sort()).toEqual([...SITE_IDS].sort());
  expect(Object.values(saved.perSite).every((value) => value === false)).toBe(true);
  expect(await run<number>(`window.__syncSetCalls`)).toBe(2);

  await run(`(() => {
    window.__syncSetCalls = 0;
    document.getElementById("sites-on").click();
  })()`);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored && Object.values(stored.perSite).every((value) => value === true));
  })()`);
  await wait(30);
  expect(
    await run<boolean>(`[...document.querySelectorAll("#site-list input[data-site]")].every((box) => box.checked)`),
  ).toBe(true);
  expect(await run<number>(`window.__syncSetCalls`)).toBe(1);
  const after = await run<{ enabled: boolean; perSite: Record<string, boolean> }>(
    `JSON.parse(localStorage.getItem("sync:settings")).settings`,
  );
  expect(after.enabled).toBe(false);
  expect(Object.values(after.perSite).every((value) => value === true)).toBe(true);
  await run(`localStorage.clear()`);
});

test("kind bulk buttons change all translation scope checkboxes with one save and keep concurrent changes", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({
    settings: {
      kinds: { posts: true, bios: true, names: false, channelNames: true, hashtags: true, menus: true, codeBlocks: false },
    },
  }))`);
  await open();
  const buttons = await run<{ text: string | null; type: string | null; inKinds: boolean; sameStyle: boolean }[]>(
    `["kinds-on", "kinds-off"].map((id) => {
      const button = document.getElementById(id);
      const existing = document.getElementById("sites-on");
      const style = button && getComputedStyle(button);
      const siteStyle = existing && getComputedStyle(existing);
      return {
        text: button?.textContent ?? null,
        type: button?.type ?? null,
        inKinds: Boolean(button?.closest("#section-kinds")),
        sameStyle: Boolean(style && siteStyle) && ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "cursor", "fontSize", "borderStyle"].every(
          (key) => style[key] === siteStyle[key],
        ),
      };
    })`,
  );
  expect(buttons).toEqual([
    { text: "전체 켜짐", type: "button", inKinds: true, sameStyle: true },
    { text: "전체 꺼짐", type: "button", inKinds: true, sameStyle: true },
  ]);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#section-kinds input[type=checkbox]")].map((box) => box.id)`),
  ).toEqual([
    "kind-posts",
    "kind-bios",
    "kind-names",
    "kind-channels",
    "kind-hashtags",
    "kind-menus",
    "kind-code",
    "show-toggle",
    "override-native",
  ]);

  await run(`(() => {
    window.__syncSetCalls = 0;
    document.getElementById("kinds-off").click();
    const enabled = document.getElementById("enabled");
    enabled.checked = false;
    enabled.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(
    await run<boolean>(`[...document.querySelectorAll("#section-kinds input[type=checkbox]")].every((box) => !box.checked)`),
  ).toBe(true);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored && stored.enabled === false && Object.values(stored.kinds).every((value) => value === false));
  })()`);
  const off = await run<{
    enabled: boolean;
    kinds: Record<string, boolean>;
    showToggle: boolean;
    overrideNative: boolean;
  }>(`JSON.parse(localStorage.getItem("sync:settings")).settings`);
  expect(off.enabled).toBe(false);
  expect(off.kinds).toEqual({
    posts: false,
    bios: false,
    names: false,
    channelNames: false,
    hashtags: false,
    menus: false,
    codeBlocks: false,
  });
  expect(off.showToggle).toBe(false);
  expect(off.overrideNative).toBe(false);
  expect(await run<number>(`window.__syncSetCalls`)).toBe(2);

  await run(`(() => {
    window.__syncSetCalls = 0;
    document.getElementById("kinds-on").click();
  })()`);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored && Object.values(stored.kinds).every((value) => value === true) && stored.showToggle === true && stored.overrideNative === true);
  })()`);
  await wait(30);
  expect(
    await run<boolean>(`[...document.querySelectorAll("#section-kinds input[type=checkbox]")].every((box) => box.checked)`),
  ).toBe(true);
  expect(await run<number>(`window.__syncSetCalls`)).toBe(1);
  const on = await run<{
    enabled: boolean;
    kinds: Record<string, boolean>;
    showToggle: boolean;
    overrideNative: boolean;
  }>(`JSON.parse(localStorage.getItem("sync:settings")).settings`);
  expect(on.enabled).toBe(false);
  expect(on.kinds).toEqual({
    posts: true,
    bios: true,
    names: true,
    channelNames: true,
    hashtags: true,
    menus: true,
    codeBlocks: true,
  });
  expect(on.showToggle).toBe(true);
  expect(on.overrideNative).toBe(true);
  await resetAll();
});

test("offers a 메뉴·버튼 kind checkbox in the existing row style and saves it", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({ settings: { kinds: { posts: false } } }))`);
  await open();
  const row = await run<{
    label: string;
    type: string;
    checked: boolean;
    inKinds: boolean;
    sameShape: boolean;
    sameStyle: boolean;
  }>(`(() => {
    const box = document.getElementById("kind-menus");
    const row = box?.closest("label");
    const existingRow = document.getElementById("kind-posts")?.closest("label");
    const style = row && getComputedStyle(row);
    const existing = existingRow && getComputedStyle(existingRow);
    return {
      label: row?.querySelector("span")?.textContent,
      type: box?.type,
      checked: box?.checked,
      inKinds: Boolean(row?.closest("#section-kinds")),
      sameShape: Boolean(row) && row.children.length === 2 && row.children[0].tagName === "SPAN" && row.children[1] === box,
      sameStyle: Boolean(style && existing) && ["display", "justifyContent", "alignItems", "gap", "marginBottom", "fontSize"].every(
        (key) => style[key] === existing[key],
      ),
    };
  })()`);
  expect(row).toEqual({
    label: "메뉴·버튼",
    type: "checkbox",
    checked: true,
    inKinds: true,
    sameShape: true,
    sameStyle: true,
  });
  expect(await run<boolean>(`document.getElementById("kind-posts").checked`)).toBe(false);

  await run(`(() => {
    const box = document.getElementById("kind-menus");
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored?.kinds?.menus === false);
  })()`);
  const saved = await run<Record<string, boolean>>(
    `JSON.parse(localStorage.getItem("sync:settings")).settings.kinds`,
  );
  expect(saved).toEqual({
    posts: false,
    bios: true,
    names: false,
    channelNames: true,
    hashtags: true,
    menus: false,
    codeBlocks: false,
  });
  await resetAll();
});

test("a separate popup saves only the changed kind and keeps concurrent changes", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({
    settings: {
      kinds: { posts: true, bios: true, names: true, channelNames: true, hashtags: true, menus: true, codeBlocks: false },
    },
  }))`);
  await open();
  await run(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings"));
    stored.settings.kinds.names = false;
    stored.settings.kinds.menus = false;
    localStorage.setItem("sync:settings", JSON.stringify(stored));
    const box = document.getElementById("kind-hashtags");
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings")).settings.kinds.hashtags === false`);
  await wait(30);
  expect(await run<Record<string, boolean>>(`JSON.parse(localStorage.getItem("sync:settings")).settings.kinds`)).toEqual({
    posts: true,
    bios: true,
    names: false,
    channelNames: true,
    hashtags: false,
    menus: false,
    codeBlocks: false,
  });
  await resetAll();
});

test("a separate popup reflects settings changes in translation scope and source languages", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({
    settings: {
      kinds: { posts: true, bios: true, names: true, channelNames: true, hashtags: true, menus: true, codeBlocks: false },
      showToggle: true,
      overrideNative: true,
      sourceLanguages: [],
      targetOverrides: {},
    },
  }))`);
  await open();
  await run(`(() => {
    const settings = {
      ...JSON.parse(localStorage.getItem("sync:settings")).settings,
      kinds: { posts: false, bios: true, names: false, channelNames: false, hashtags: false, menus: false, codeBlocks: true },
      showToggle: false,
      overrideNative: false,
      sourceLanguages: ["ja"],
      targetOverrides: { ja: "en" },
    };
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  const read = () =>
    run<{
      kinds: boolean[];
      showToggle: boolean;
      overrideNative: boolean;
      sourceAuto: boolean;
      sourceHidden: boolean;
      sourceJa: boolean;
      sourceKo: boolean;
      intoJa: string;
    }>(`(() => ({
      kinds: ["kind-posts", "kind-bios", "kind-names", "kind-channels", "kind-hashtags", "kind-menus", "kind-code"].map(
        (id) => document.getElementById(id).checked,
      ),
      showToggle: document.getElementById("show-toggle").checked,
      overrideNative: document.getElementById("override-native").checked,
      sourceAuto: document.getElementById("source-auto").checked,
      sourceHidden: document.getElementById("source-list").hidden,
      sourceJa: document.querySelector('input[data-lang="ja"]').checked,
      sourceKo: document.querySelector('input[data-lang="ko"]').checked,
      intoJa: document.querySelector('select[data-into="ja"]').value,
    }))()`);
  expect(await read()).toEqual({
    kinds: [false, true, false, false, false, false, true],
    showToggle: false,
    overrideNative: false,
    sourceAuto: false,
    sourceHidden: false,
    sourceJa: true,
    sourceKo: false,
    intoJa: "en",
  });

  await run(`(() => {
    const settings = {
      ...JSON.parse(localStorage.getItem("sync:settings")).settings,
      sourceLanguages: [],
      targetOverrides: {},
    };
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  expect(await read()).toMatchObject({
    sourceAuto: true,
    sourceHidden: true,
    sourceJa: false,
    sourceKo: false,
    intoJa: "",
  });
  await resetAll();
});

test("a separate popup keeps a locally unchecked source-auto state when another setting changes", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({ settings: { sourceLanguages: [] } }))`);
  await open();
  await run(`(() => {
    const auto = document.getElementById("source-auto");
    auto.checked = false;
    auto.dispatchEvent(new Event("change", { bubbles: true }));
    const settings = JSON.parse(localStorage.getItem("sync:settings")).settings;
    settings.kinds = { ...(settings.kinds ?? {}), hashtags: false };
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  expect(
    await run<{ sourceAuto: boolean; sourceHidden: boolean; hashtags: boolean }>(`({
      sourceAuto: document.getElementById("source-auto").checked,
      sourceHidden: document.getElementById("source-list").hidden,
      hashtags: document.getElementById("kind-hashtags").checked,
    })`),
  ).toEqual({ sourceAuto: false, sourceHidden: false, hashtags: false });
  await resetAll();
});

test("a separate popup saves only the changed source language and override and keeps concurrent changes", async () => {
  await resetAll();
  await run(`localStorage.setItem("sync:settings", JSON.stringify({
    settings: { sourceLanguages: ["ja"], targetOverrides: { ja: "en" } },
  }))`);
  await open();

  await run(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings"));
    stored.settings.sourceLanguages = ["ja", "zh"];
    stored.settings.targetOverrides = { ja: "en", zh: "ko" };
    localStorage.setItem("sync:settings", JSON.stringify(stored));
    const box = document.querySelector('input[data-lang="fr"]');
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`(JSON.parse(localStorage.getItem("sync:settings")).settings.sourceLanguages ?? []).includes("fr")`);
  await wait(30);
  expect(
    await run<{ sourceLanguages: string[]; targetOverrides: Record<string, string> }>(`({
      sourceLanguages: JSON.parse(localStorage.getItem("sync:settings")).settings.sourceLanguages,
      targetOverrides: JSON.parse(localStorage.getItem("sync:settings")).settings.targetOverrides,
    })`),
  ).toEqual({
    sourceLanguages: ["ja", "zh", "fr"],
    targetOverrides: { ja: "en", zh: "ko" },
  });

  await run(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings"));
    stored.settings.sourceLanguages = ["ja", "zh", "fr", "de"];
    stored.settings.targetOverrides = { ja: "en", zh: "ko", de: "ja" };
    localStorage.setItem("sync:settings", JSON.stringify(stored));
    const into = document.querySelector('select[data-into="fr"]');
    into.value = "en";
    into.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings")).settings.targetOverrides?.fr === "en"`);
  await wait(30);
  expect(
    await run<{ sourceLanguages: string[]; targetOverrides: Record<string, string> }>(`({
      sourceLanguages: JSON.parse(localStorage.getItem("sync:settings")).settings.sourceLanguages,
      targetOverrides: JSON.parse(localStorage.getItem("sync:settings")).settings.targetOverrides,
    })`),
  ).toEqual({
    sourceLanguages: ["ja", "zh", "fr", "de"],
    targetOverrides: { ja: "en", zh: "ko", de: "ja", fr: "en" },
  });

  await run(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings"));
    stored.settings.sourceLanguages = ["ja", "zh", "fr", "de"];
    stored.settings.targetOverrides = { ja: "en", zh: "ko", de: "ja", fr: "en", es: "pt" };
    localStorage.setItem("sync:settings", JSON.stringify(stored));
    const auto = document.getElementById("source-auto");
    auto.checked = true;
    auto.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`(JSON.parse(localStorage.getItem("sync:settings")).settings.sourceLanguages ?? []).length === 0`);
  await wait(30);
  expect(
    await run<Record<string, string>>(`JSON.parse(localStorage.getItem("sync:settings")).settings.targetOverrides`),
  ).toEqual({ ja: "en", zh: "ko", de: "ja", fr: "en", es: "pt" });
  await resetAll();
});

test("a separate popup reflects every settings field live and leaves a focused input alone", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        enabled: true,
        targetLanguage: "ko",
        translateMode: "auto",
        preferredProvider: "google-free",
        openaiBaseUrl: "",
        openaiModel: "",
        openaiReasoningEffort: "",
        codexModel: "gpt-6.3-astra",
        codexReasoningEffort: "",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [] }));
  })()`);
  await open();
  const perSite = Object.fromEntries(SITE_IDS.map((id) => [id, id !== "x" && id !== "taobao"]));
  const remote = {
    enabled: false,
    targetLanguage: "ja",
    translateMode: "manual",
    preferredProvider: "openai-compatible",
    openaiBaseUrl: "https://llm.example.com/v1",
    openaiModel: "gpt-remote",
    openaiReasoningEffort: "high",
    codexModel: "codex-remote",
    codexReasoningEffort: "low",
    perSite,
  };
  const emit = (settings: unknown) =>
    run(`(() => {
      localStorage.setItem("sync:settings", JSON.stringify({ settings: ${JSON.stringify(settings)} }));
      window.__emitStorageChange("sync", { settings: { newValue: ${JSON.stringify(settings)} } });
    })()`);
  await emit(remote);
  expect(
    await run<{
      enabled: boolean;
      target: string;
      mode: string;
      provider: string;
      googleHidden: boolean;
      openaiHidden: boolean;
      codexHidden: boolean;
      openaiBaseUrl: string;
      openaiModel: string;
      openaiEffort: string;
      codexModel: string;
      codexEffort: string;
      sites: Record<string, boolean>;
    }>(`(() => ({
      enabled: document.getElementById("enabled").checked,
      target: document.getElementById("target").value,
      mode: document.getElementById("translate-mode").value,
      provider: document.getElementById("provider").value,
      googleHidden: !document.getElementById("google-key-row").checkVisibility(),
      openaiHidden: !document.getElementById("openai-settings").checkVisibility(),
      codexHidden: !document.getElementById("codex-settings").checkVisibility(),
      openaiBaseUrl: document.getElementById("openai-base-url").value,
      openaiModel: document.getElementById("openai-model").value,
      openaiEffort: document.getElementById("openai-effort").value,
      codexModel: document.getElementById("codex-model").value,
      codexEffort: document.getElementById("codex-effort").value,
      sites: Object.fromEntries([...document.querySelectorAll("#site-list input[data-site]")].map((box) => [box.dataset.site, box.checked])),
    }))()`),
  ).toEqual({
    enabled: false,
    target: "ja",
    mode: "manual",
    provider: "openai-compatible",
    googleHidden: true,
    openaiHidden: false,
    codexHidden: true,
    openaiBaseUrl: "https://llm.example.com/v1",
    openaiModel: "gpt-remote",
    openaiEffort: "high",
    codexModel: "codex-remote",
    codexEffort: "low",
    sites: perSite,
  });

  await run(`(() => {
    document.hasFocus = () => true;
    const input = document.getElementById("openai-model");
    input.value = "typing-model";
    input.focus();
  })()`);
  const focusedRemote = {
    ...remote,
    openaiBaseUrl: "https://other.example.com/v1",
    openaiModel: "remote-model",
    codexModel: "remote-codex",
  };
  await emit(focusedRemote);
  expect(
    await run<{ active: boolean; openaiModel: string; openaiBaseUrl: string; codexModel: string }>(`(() => ({
      active: document.activeElement === document.getElementById("openai-model"),
      openaiModel: document.getElementById("openai-model").value,
      openaiBaseUrl: document.getElementById("openai-base-url").value,
      codexModel: document.getElementById("codex-model").value,
    }))()`),
  ).toEqual({
    active: true,
    openaiModel: "typing-model",
    openaiBaseUrl: "https://other.example.com/v1",
    codexModel: "remote-codex",
  });
  await run(`document.getElementById("openai-model").blur()`);
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("remote-model");

  await emit({ ...focusedRemote, preferredProvider: "codex" });
  expect(
    await run<{ googleHidden: boolean; openaiHidden: boolean; codexHidden: boolean }>(`(() => ({
      googleHidden: !document.getElementById("google-key-row").checkVisibility(),
      openaiHidden: !document.getElementById("openai-settings").checkVisibility(),
      codexHidden: !document.getElementById("codex-settings").checkVisibility(),
    }))()`),
  ).toEqual({ googleHidden: true, openaiHidden: true, codexHidden: false });
  await resetAll();
});

test("an inactive popup window applies remote edits while an input still has focus", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://old.example.com/v1",
        openaiModel: "old-model",
        codexModel: "old-codex",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [] }));
  })()`);
  await open();
  await run(`(() => {
    document.hasFocus = () => false;
    document.getElementById("openai-base-url").focus();
  })()`);
  const remote = {
    preferredProvider: "openai-compatible",
    openaiBaseUrl: "https://new.example.com/v1",
    openaiModel: "new-model",
    codexModel: "new-codex",
  };
  await run(`(() => {
    const settings = ${JSON.stringify(remote)};
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  expect(
    await run<{ active: boolean; url: string; model: string; codex: string }>(`(() => ({
      active: document.activeElement === document.getElementById("openai-base-url"),
      url: document.getElementById("openai-base-url").value,
      model: document.getElementById("openai-model").value,
      codex: document.getElementById("codex-model").value,
    }))()`),
  ).toEqual({
    active: true,
    url: "https://new.example.com/v1",
    model: "new-model",
    codex: "new-codex",
  });
  await resetAll();
});

test("모델 불러오기 keeps the newer remote URL instead of saving the old focused value", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://old.example.com/v1",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [] }));
  })()`);
  await open();
  await run(`(() => {
    document.hasFocus = () => true;
    document.getElementById("openai-base-url").focus();
    const settings = {
      preferredProvider: "openai-compatible",
      openaiBaseUrl: "https://new.example.com/v1",
    };
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  expect(await run<string>(`document.getElementById("openai-base-url").value`)).toBe(
    "https://old.example.com/v1",
  );
  await run(`document.getElementById("openai-models-load").click()`);
  await wait(50);
  expect(await run<string>(`document.getElementById("openai-base-url").value`)).toBe(
    "https://new.example.com/v1",
  );
  expect(
    await run<string>(`JSON.parse(localStorage.getItem("sync:settings")).settings.openaiBaseUrl`),
  ).toBe("https://new.example.com/v1");
  await resetAll();
});

test("a remote change skipped during a pending debounce applies once the save finishes", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "old-model",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [] }));
  })()`);
  await open();
  await run(`(() => {
    document.hasFocus = () => true;
    const input = document.getElementById("openai-model");
    input.focus();
    input.value = "local-model";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.hasFocus = () => false;
    const settings = JSON.parse(localStorage.getItem("sync:settings")).settings;
    settings.openaiModel = "remote-model";
    localStorage.setItem("sync:settings", JSON.stringify({ settings }));
    window.__emitStorageChange("sync", { settings: { newValue: settings } });
  })()`);
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("local-model");
  await wait(550);
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("remote-model");
  expect(
    await run<string>(`JSON.parse(localStorage.getItem("sync:settings")).settings.openaiModel`),
  ).toBe("remote-model");
  await resetAll();
});

const SYNCED_FIELDS = [
  { id: "openai-base-url", key: "openaiBaseUrl", old: "https://old.example.co/v1", remote: "https://remote.example.co/v1", first: "https://api.example.co", typed: "https://api.example.com/v1" },
  { id: "openai-model", key: "openaiModel", old: "old-model", remote: "remote-model", first: "gpt", typed: "gpt-typed" },
  { id: "codex-model", key: "codexModel", old: "old-codex", remote: "remote-codex", first: "codex", typed: "codex-typed" },
] as const;
type SyncedField = (typeof SYNCED_FIELDS)[number];

/** Opens the popup focused on one field, with own saves echoed back like the real storage does. */
const openFocused = async (field: SyncedField, storage: Record<string, string> = {}) => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({ settings: ${JSON.stringify({
      preferredProvider: field.key === "codexModel" ? "codex" : "openai-compatible",
      ...Object.fromEntries(SYNCED_FIELDS.map(({ key, old }) => [key, old])),
    })} }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [] }));
    localStorage.setItem("codexModelsReply", JSON.stringify({ ok: true, value: [] }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: true } }));
    localStorage.setItem("syncEcho", "true");
    for (const [key, value] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(key, value);
  })()`);
  await open();
  if (field.key === "codexModel") await waitUntil(`window.__codexModelsRequests === 1`);
  await run(`(() => {
    document.hasFocus = () => true;
    const input = document.getElementById("${field.id}");
    input.focus();
    window.__type = (value) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    window.__remote = (value) => {
      const settings = { ...JSON.parse(localStorage.getItem("sync:settings")).settings, ${field.key}: value };
      localStorage.setItem("sync:settings", JSON.stringify({ settings }));
      window.__emitStorageChange("sync", { settings: { newValue: settings } });
    };
  })()`);
  expect(await run<string>(`document.activeElement.id`)).toBe(field.id);
};
const readField = (field: SyncedField) =>
  run<{ shown: string; stored: string }>(`({
    shown: document.getElementById("${field.id}").value,
    stored: JSON.parse(localStorage.getItem("sync:settings")).settings.${field.key},
  })`);
const loadModels = async (field: SyncedField) => {
  const provider = field.key === "codexModel" ? "codex" : "openai";
  await run(`(() => {
    window.__permissionRequests = [];
    window.__${provider}ModelsRequests = 0;
    document.getElementById("${provider}-models-load").click();
  })()`);
  await waitUntil(`window.__${provider}ModelsRequests > 0`);
  await wait(100);
};

for (const field of SYNCED_FIELDS) {
  for (const [timing, storage] of [
    ["before the save resolves", { syncDelay: "60" }],
    ["after the save resolved", { echoDelay: "60" }],
  ] as const) {
    test(`${field.key}: an own save echoed ${timing} never replaces what the user typed next`, async () => {
      await openFocused(field, storage);
      await run(`window.__type(${JSON.stringify(field.first)})`);
      await waitUntil(`(() => {
        if (window.__syncSetCalls !== 1) return false;
        window.__type(${JSON.stringify(field.typed)});
        return true;
      })()`);
      expect(await run<number>(`window.__syncEchoes ?? 0`)).toBe(0);
      await waitUntil(`window.__syncEchoes === 1`);
      await run(`document.getElementById("${field.id}").blur()`);
      expect((await readField(field)).shown).toBe(field.typed);
      await loadModels(field);
      if (field.key === "openaiBaseUrl") {
        expect(await run<string[][]>(`window.__permissionRequests`)).toEqual([["https://api.example.com/*"]]);
      }
      await waitStored({ [field.key]: field.typed });
      await wait(550);
      expect(await readField(field)).toEqual({ shown: field.typed, stored: field.typed });
      await resetAll();
    });
  }

  test(`${field.key}: typing after a remote change arrived keeps the typed value when the window goes inactive`, async () => {
    await openFocused(field);
    await run(`(() => {
      window.__remote(${JSON.stringify(field.remote)});
      window.__type(${JSON.stringify(field.typed)});
      // Another setting saved meanwhile reports the same remote value once more.
      const enabled = document.getElementById("enabled");
      enabled.checked = false;
      enabled.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await wait(50);
    await run(`(() => {
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
    })()`);
    expect((await readField(field)).shown).toBe(field.typed);
    await wait(550);
    expect(await readField(field)).toEqual({ shown: field.typed, stored: field.typed });
    await resetAll();
  });

  test(`${field.key}: a remote change that was undone is neither shown nor saved`, async () => {
    await openFocused(field);
    await run(`(() => {
      window.__remote(${JSON.stringify(field.remote)});
      window.__remote(${JSON.stringify(field.old)});
      document.getElementById("${field.id}").blur();
    })()`);
    expect((await readField(field)).shown).toBe(field.old);
    await loadModels(field);
    expect(await readField(field)).toEqual({ shown: field.old, stored: field.old });

    await run(`(() => {
      document.getElementById("${field.id}").focus();
      window.__type(${JSON.stringify(field.typed)});
      window.__remote(${JSON.stringify(field.remote)});
      window.__remote(${JSON.stringify(field.old)});
    })()`);
    await wait(550);
    await run(`document.getElementById("${field.id}").blur()`);
    await wait(50);
    expect(await readField(field)).toEqual({ shown: field.typed, stored: field.typed });
    await resetAll();
  });

  for (const [name, echoDelay, blurAfter, winner] of [
    ["blur before the save", "0", 100, field.remote],
    ["blur after the save", "0", 550, field.remote],
    // The late echo proves the typed value was written last.
    ["own echo after the save finished", "60", 550, field.typed],
  ] as const) {
    test(`${field.key}: a remote change during a debounce leaves field and storage equal, ${name}`, async () => {
      await openFocused(field, { echoDelay });
      await run(`(() => {
        window.__type(${JSON.stringify(field.typed)});
        window.__remote(${JSON.stringify(field.remote)});
      })()`);
      expect((await readField(field)).shown).toBe(field.typed);
      await wait(blurAfter);
      await run(`document.getElementById("${field.id}").blur()`);
      expect((await readField(field)).shown).toBe(winner);
      await wait(550);
      expect(await readField(field)).toEqual({ shown: winner, stored: winner });
      await resetAll();
    });
  }
}

const countRequests = () =>
  run<{ models: number; saves: number }>(`({ models: window.__openaiModelsRequests ?? 0, saves: window.__syncSetCalls ?? 0 })`);
const resetRequests = () => run(`(() => { window.__openaiModelsRequests = 0; window.__syncSetCalls = 0; })()`);

for (const field of SYNCED_FIELDS) {
  test(`${field.key}: a blur that applied a remote value cancels the rest of the debounce`, async () => {
    await openFocused(field, { echoDelay: "60" });
    await resetRequests();
    await run(`window.__type(${JSON.stringify(field.typed)})`);
    await wait(50);
    await run(`window.__remote(${JSON.stringify(field.remote)})`);
    await wait(50);
    await run(`document.getElementById("${field.id}").blur()`);
    expect((await readField(field)).shown).toBe(field.remote);
    await wait(50);
    await run(`document.getElementById("${field.id}").focus()`);
    await wait(50);
    await run(`window.__remote(${JSON.stringify(`${field.remote}2`)})`);
    await wait(500);
    expect(await readField(field)).toEqual({ shown: field.remote, stored: `${field.remote}2` });
    expect(await countRequests()).toEqual({ models: field.key === "openaiBaseUrl" ? 1 : 0, saves: 0 });
    await run(`document.getElementById("${field.id}").blur()`);
    await wait(50);
    expect(await readField(field)).toEqual({ shown: `${field.remote}2`, stored: `${field.remote}2` });
    await resetAll();
  });

  test(`${field.key}: saving another setting keeps a held-back remote value`, async () => {
    await openFocused(field);
    await run(`(() => {
      window.__type(${JSON.stringify(field.typed)});
      window.__remote(${JSON.stringify(field.remote)});
    })()`);
    await waitStored({ [field.key]: field.typed });
    await wait(50);
    await run(`(() => {
      const enabled = document.getElementById("enabled");
      enabled.checked = false;
      enabled.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitStored({ enabled: false });
    await run(`document.getElementById("${field.id}").blur()`);
    expect((await readField(field)).shown).toBe(field.remote);
    await wait(50);
    expect(await readField(field)).toEqual({ shown: field.remote, stored: field.remote });
    await resetAll();
  });

  test(`${field.key}: surrounding spaces do not hide the own echo`, async () => {
    await openFocused(field, { echoDelay: "60" });
    await run(`(() => {
      window.__type(${JSON.stringify(`${field.typed} `)});
      window.__remote(${JSON.stringify(field.remote)});
    })()`);
    await waitUntil(`window.__syncEchoes === 1`);
    await run(`document.getElementById("${field.id}").blur()`);
    await wait(100);
    const { shown, stored } = await readField(field);
    expect({ shown: shown.trim(), stored }).toEqual({ shown: field.typed, stored: field.typed });
    await resetAll();
  });
}

for (const field of SYNCED_FIELDS.filter(({ key }) => key !== "openaiBaseUrl")) {
  const models = JSON.stringify({ ok: true, value: [{ id: "picked" }, { id: "other" }] });
  const pick = async () => {
    await waitUntil(`document.querySelectorAll("#${field.id}-pick option").length >= 2`);
    await run(`(() => {
      window.__type(${JSON.stringify(field.typed)});
      document.getElementById("${field.id}").blur();
      const pick = document.getElementById("${field.id}-pick");
      pick.value = "picked";
      pick.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
  };

  test(`${field.key}: picking a model cancels the debounce of the text typed before`, async () => {
    await openFocused(field, { modelsReply: models, codexModelsReply: models });
    await resetRequests();
    await pick();
    await waitStored({ [field.key]: "picked" });
    await run(`window.__remote(${JSON.stringify(field.remote)})`);
    expect((await readField(field)).shown).toBe(field.remote);
    await wait(550);
    expect(await readField(field)).toEqual({ shown: field.remote, stored: field.remote });
    expect((await countRequests()).saves).toBe(1);
    await resetAll();
  });

  test(`${field.key}: a remote value shown while an own save lands stays shown and stored`, async () => {
    await openFocused(field, { modelsReply: models, codexModelsReply: models, syncDelay: "60" });
    await pick();
    await run(`window.__remote(${JSON.stringify(field.remote)})`);
    expect((await readField(field)).shown).toBe(field.remote);
    await wait(300);
    expect(await readField(field)).toEqual({ shown: field.remote, stored: field.remote });
    await resetAll();
  });
}

test("a remote URL applies at once in an inactive window while the model list is still loading", async () => {
  const [field] = SYNCED_FIELDS;
  await openFocused(field, { modelsDelay: "700" });
  await resetRequests();
  await run(`window.__type(${JSON.stringify(field.typed)})`);
  await waitUntil(`window.__openaiModelsRequests === 1`);
  await run(`(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
    window.__remote(${JSON.stringify(field.remote)});
  })()`);
  expect(await readField(field)).toEqual({ shown: field.remote, stored: field.remote });
  await resetAll();
});

test("a URL typed with surrounding spaces requests the model list once", async () => {
  const [field] = SYNCED_FIELDS;
  await openFocused(field, { echoDelay: "60" });
  await resetRequests();
  await run(`(() => {
    window.__type(${JSON.stringify(` ${field.typed} `)});
    document.getElementById("${field.id}").blur();
  })()`);
  await waitUntil(`window.__syncEchoes === 1`);
  await wait(100);
  expect((await readField(field)).stored).toBe(field.typed);
  expect(await countRequests()).toEqual({ models: 1, saves: 1 });
  await resetAll();
});

test("모델 불러오기 right after typing saves at once, binds the key and requests the model list once", async () => {
  const [field] = SYNCED_FIELDS;
  await openFocused(field);
  await run(`window.__type("")`);
  await waitStored({ openaiBaseUrl: "" });
  await run(`(() => {
    const key = document.getElementById("openai-api-key");
    key.value = "sk-first";
    key.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "" });
  // A URL from another window enables the button without tying the key to it.
  await run(`(() => {
    document.getElementById("${field.id}").blur();
    window.__remote(${JSON.stringify(field.remote)});
  })()`);
  await waitUntil(`!document.getElementById("openai-models-load").disabled`);
  await wait(50);
  await resetRequests();
  await run(`(() => {
    // The prompt stays open: the popup may be closed before it is answered.
    const answer = new Promise((done) => { window.__answerPrompt = () => done(true); });
    browser.permissions.request = () => answer;
    window.__type(${JSON.stringify(field.typed)});
    document.getElementById("openai-models-load").click();
  })()`);
  await wait(50);
  expect((await readField(field)).stored).toBe(field.typed);
  await run(`window.__answerPrompt()`);
  await wait(550);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "https://api.example.com" });
  expect((await countRequests()).models).toBe(1);
  await resetAll();
});

test("rapid perSite, kind, source and override changes all survive a delayed save echo", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("syncDelay", "60");
    localStorage.setItem("syncEcho", "true");
  })()`);
  await open();

  await run(`(() => {
    const first = document.querySelector('input[data-site="discord"]');
    const second = document.querySelector('input[data-site="x"]');
    first.checked = false;
    first.dispatchEvent(new Event("change", { bubbles: true }));
    setTimeout(() => {
      second.checked = false;
      second.dispatchEvent(new Event("change", { bubbles: true }));
    }, 30);
  })()`);
  await wait(220);
  expect(
    await run<{ discord: boolean; x: boolean }>(`(() => {
      const perSite = JSON.parse(localStorage.getItem("sync:settings")).settings.perSite;
      return { discord: perSite.discord, x: perSite.x };
    })()`),
  ).toEqual({ discord: false, x: false });

  await run(`(() => {
    const first = document.getElementById("kind-posts");
    const second = document.getElementById("kind-bios");
    first.checked = false;
    first.dispatchEvent(new Event("change", { bubbles: true }));
    setTimeout(() => {
      second.checked = false;
      second.dispatchEvent(new Event("change", { bubbles: true }));
    }, 30);
  })()`);
  await wait(220);
  expect(
    await run<{ posts: boolean; bios: boolean }>(`(() => {
      const kinds = JSON.parse(localStorage.getItem("sync:settings")).settings.kinds;
      return { posts: kinds.posts, bios: kinds.bios };
    })()`),
  ).toEqual({ posts: false, bios: false });

  await run(`(() => {
    const first = document.querySelector('input[data-lang="ja"]');
    const second = document.querySelector('input[data-lang="ko"]');
    first.checked = true;
    first.dispatchEvent(new Event("change", { bubbles: true }));
    setTimeout(() => {
      second.checked = true;
      second.dispatchEvent(new Event("change", { bubbles: true }));
    }, 30);
  })()`);
  await wait(220);
  expect(
    await run<string[]>(`JSON.parse(localStorage.getItem("sync:settings")).settings.sourceLanguages`),
  ).toEqual(["ko", "ja"]);

  await run(`(() => {
    const first = document.querySelector('select[data-into="ja"]');
    const second = document.querySelector('select[data-into="ko"]');
    first.value = "en";
    first.dispatchEvent(new Event("change", { bubbles: true }));
    setTimeout(() => {
      second.value = "fr";
      second.dispatchEvent(new Event("change", { bubbles: true }));
    }, 30);
  })()`);
  await wait(220);
  expect(
    await run<Record<string, string>>(`JSON.parse(localStorage.getItem("sync:settings")).settings.targetOverrides`),
  ).toEqual({ ja: "en", ko: "fr" });
  await resetAll();
});

test("own settings saves do not trigger a second OpenAI model list request", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("syncEcho", "true");
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "google-free",
        openaiBaseUrl: "https://a.example.com/v1",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "model-a" }] }));
  })()`);
  await open();
  await run(`window.__openaiModelsRequests = 0`);

  await run(`(() => {
    const select = document.getElementById("provider");
    select.value = "openai-compatible";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await wait(150);
  expect(await run<number>(`window.__openaiModelsRequests`)).toBe(1);

  await run(`window.__openaiModelsRequests = 0`);
  await run(`(() => {
    const url = document.getElementById("openai-base-url");
    url.value = "https://b.example.com/v1";
    url.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(650);
  expect(await run<number>(`window.__openaiModelsRequests`)).toBe(1);
  await resetAll();
});

test("sections fold and stay as the user left them", async () => {
  await open();
  expect(await visible()).toEqual([true, true, true]);
  // Native buttons in the tab order, which is what makes Enter and Space work.
  expect(await run<boolean>(`[...document.querySelectorAll("legend button")].every((button) => (button.focus(), document.activeElement === button))`)).toBe(true);
  await run(`document.querySelector('[aria-controls="section-kinds"]').click()`);
  await run(`document.querySelector('[aria-controls="site-list"]').click()`);
  expect(await visible()).toEqual([false, true, false]);
  expect(await run<string[]>(`[...document.querySelectorAll("legend button")].map((button) => button.ariaExpanded)`)).toEqual(["false", "true", "false"]);

  await open();
  expect(await visible()).toEqual([false, true, false]);
  await run(`document.querySelector('[aria-controls="section-kinds"]').click()`);
  await open();
  expect(await visible()).toEqual([true, true, false]);
});

test("offers server models in the model input datalist and falls back to free typing on failure", async () => {
  await open();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "custom-model",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-a" }, { id: "gpt-b" }] }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#openai-model-list option").length >= 2`);
  expect(await run<string | null>(`document.getElementById("openai-model").getAttribute("list")`)).toBe("openai-model-list");
  expect(await run<string[]>(`[...document.querySelectorAll("#openai-model-list option")].map((option) => option.value)`)).toEqual(["gpt-a", "gpt-b"]);
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("custom-model");

  await run(`localStorage.setItem("modelsReply", JSON.stringify({ ok: false, error: "HTTP 404" }))`);
  await open();
  await run(`(async () => { await new Promise((done) => setTimeout(done, 30)); })()`);
  expect(await run<number>(`document.querySelectorAll("#openai-model-list option").length`)).toBe(0);
  expect(await run<boolean>(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "typed-model";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input.disabled === false && input.value === "typed-model";
  })()`)).toBe(true);
  await waitStored({ openaiModel: "typed-model" });
  await run(`localStorage.clear()`);
});

test("effort selects default to 기본값, save choices, and follow model support info", async () => {
  await run(`localStorage.clear()`);
  await open();
  const efforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
  for (const id of ["openai-effort", "codex-effort"]) {
    expect(
      await run<string[]>(`[...document.querySelectorAll("#${id} option")].map((option) => option.value)`),
    ).toEqual(["", ...efforts]);
    expect(await run<string>(`document.querySelector("#${id} option").textContent`)).toBe("기본값");
    expect(
      await run<boolean>(`(() => {
        const select = document.getElementById("${id}");
        const model = document.getElementById("${id.replace("-effort", "-model")}");
        return Boolean(select.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_PRECEDING);
      })()`),
    ).toBe(true);
  }

  await run(`(() => {
    const openai = document.getElementById("openai-effort");
    openai.value = "high";
    openai.dispatchEvent(new Event("change", { bubbles: true }));
    const codex = document.getElementById("codex-effort");
    codex.value = "low";
    codex.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitUntil(`(() => {
    const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
    return Boolean(stored?.openaiReasoningEffort === "high" && stored?.codexReasoningEffort === "low");
  })()`);

  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "gpt-a",
        openaiReasoningEffort: "high",
        codexModel: "gpt-6.3-astra",
        codexReasoningEffort: "low",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({
      ok: true,
      value: [
        { id: "gpt-a", supportedEfforts: ["low", "high"] },
        { id: "gpt-b", supportedEfforts: [] },
      ],
    }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#openai-effort option").length === 3`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-effort option")].map((option) => option.value)`),
  ).toEqual(["", "low", "high"]);
  expect(await run<string>(`document.getElementById("openai-effort").value`)).toBe("high");
  expect(await run<boolean>(`document.getElementById("openai-effort-error").hidden`)).toBe(true);

  await run(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "gpt-b";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-effort option")].map((option) => option.value)`),
  ).toEqual(["", "high"]);
  expect(await run<string>(`document.getElementById("openai-effort").value`)).toBe("high");
  expect(await run<boolean>(`document.getElementById("openai-effort-error").checkVisibility()`)).toBe(true);
  expect(await run<string>(`document.getElementById("openai-effort-error").textContent`)).toBe(
    "지원하지 않는 추론 강도: high",
  );

  await run(`(() => {
    const select = document.getElementById("openai-effort");
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-effort option")].map((option) => option.value)`),
  ).toEqual([""]);
  expect(await run<boolean>(`document.getElementById("openai-effort-error").hidden`)).toBe(true);

  await run(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "gpt-c";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-effort option")].map((option) => option.value)`),
  ).toEqual(["", ...efforts]);
  await waitStored({ openaiModel: "gpt-c", openaiReasoningEffort: "" });
  await run(`localStorage.clear()`);
});

test("shows a server effort rejection in the popup and hides it when the selection changes", async () => {
  await run(`(() => {
    localStorage.clear();
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "gpt-a",
        openaiReasoningEffort: "max",
        codexModel: "gpt-6.3-astra",
        codexReasoningEffort: "low",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-a" }] }));
    localStorage.setItem("translationErrorReply", JSON.stringify({
      ok: true,
      value: {
        provider: "openai-compatible",
        message: "request failed (HTTP 400): Unsupported value: 'reasoning_effort'",
        model: "gpt-a",
        effort: "max",
        baseUrl: "https://llm.example.com/v1",
      },
    }));
  })()`);
  await open();
  await waitUntil(`!document.getElementById("openai-effort-error").hidden`);
  expect(await run<string>(`document.getElementById("openai-effort-error").textContent`)).toContain("HTTP 400");
  expect(await run<boolean>(`document.getElementById("openai-effort-error").checkVisibility()`)).toBe(true);

  await run(`(() => {
    const select = document.getElementById("openai-effort");
    select.value = "low";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<boolean>(`document.getElementById("openai-effort-error").hidden`)).toBe(true);
  await waitStored({ openaiReasoningEffort: "low" });

  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "codex",
        codexModel: "gpt-6.3-astra",
        codexReasoningEffort: "high",
      },
    }));
    localStorage.setItem("translationErrorReply", JSON.stringify({
      ok: true,
      value: {
        provider: "codex",
        message: "Codex request failed (HTTP 400): Unsupported reasoning effort: high",
        model: "gpt-6.3-astra",
        effort: "high",
      },
    }));
  })()`);
  await open();
  await waitUntil(`!document.getElementById("codex-effort-error").hidden`);
  expect(await run<string>(`document.getElementById("codex-effort-error").textContent`)).toContain("HTTP 400");
  expect(await run<boolean>(`document.getElementById("codex-effort-error").checkVisibility()`)).toBe(true);

  await run(`(() => {
    const select = document.getElementById("codex-effort");
    select.value = "low";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<boolean>(`document.getElementById("codex-effort-error").hidden`)).toBe(true);
  await waitStored({ codexReasoningEffort: "low" });
  await run(`localStorage.clear()`);
});

test("keeps the OpenAI key when the address changes, binds a key entered first, and never moves it to a new origin", async () => {
  await resetAll();
  await open();
  await run(`(() => {
    const key = document.getElementById("openai-api-key");
    key.value = "sk-first";
    key.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "" });

  await run(`(() => {
    const url = document.getElementById("openai-base-url");
    url.value = "https://llm.example.com/v1";
    url.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "https://llm.example.com" });
  expect(await run<string>(`document.getElementById("openai-api-key").value`)).toBe("sk-first");

  await open();
  expect(await run<string>(`document.getElementById("openai-api-key").value`)).toBe("sk-first");

  await run(`(() => {
    const url = document.getElementById("openai-base-url");
    url.value = "https://other.example.com/v1";
    url.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "https://llm.example.com" });
  expect(await run<string>(`JSON.parse(localStorage.getItem("sync:settings")).settings.openaiBaseUrl`)).toBe(
    "https://other.example.com/v1",
  );

  await open();
  expect(await run<string>(`document.getElementById("openai-api-key").value`)).toBe("");
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "https://llm.example.com" });

  await run(`(() => {
    const url = document.getElementById("openai-base-url");
    url.value = "https://llm.example.com/v1";
    url.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await run<string>(`document.getElementById("openai-api-key").value`)).toBe("sk-first");
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-first", openaiApiKeyOrigin: "https://llm.example.com" });
  await resetAll();
});

test("offers all server models in a picker even when a model is already set, keeps direct typing, and reports list failures", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: {
        preferredProvider: "openai-compatible",
        openaiBaseUrl: "https://llm.example.com/v1",
        openaiModel: "custom-model",
      },
    }));
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-a" }, { id: "gpt-b" }] }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#openai-model-pick option").length >= 3`);
  expect(await run<boolean>(`document.getElementById("openai-model-pick-row").checkVisibility()`)).toBe(true);
  expect(await run<string>(`document.getElementById("openai-model-label").textContent`)).toBe("직접 입력");
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-model-pick option")].map((option) => option.value)`),
  ).toEqual(["custom-model", "gpt-a", "gpt-b"]);
  expect(await run<string>(`document.getElementById("openai-model-pick").value`)).toBe("custom-model");
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("custom-model");
  expect(await run<boolean>(`document.getElementById("openai-model").checkVisibility()`)).toBe(true);

  await run(`(() => {
    const pick = document.getElementById("openai-model-pick");
    pick.value = "gpt-b";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<string>(`document.getElementById("openai-model").value`)).toBe("gpt-b");
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings?.openaiModel === "gpt-b"`);

  await run(`(() => {
    const input = document.getElementById("openai-model");
    input.value = "typed-model";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#openai-model-pick option")].map((option) => option.value)`),
  ).toEqual(["typed-model", "gpt-a", "gpt-b"]);
  expect(await run<string>(`document.getElementById("openai-model-pick").value`)).toBe("typed-model");
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings?.openaiModel === "typed-model"`);

  await run(`localStorage.setItem("modelsReply", JSON.stringify({ ok: false, error: "HTTP 404" }))`);
  await open();
  await waitUntil(`!document.getElementById("openai-model-error").hidden`);
  expect(await run<boolean>(`document.getElementById("openai-model-pick-row").checkVisibility()`)).toBe(false);
  expect(await run<string>(`document.getElementById("openai-model-label").textContent`)).toBe("모델");
  expect(await run<string>(`document.getElementById("openai-model-error").textContent`)).toBe(
    "모델 목록을 불러오지 못했어요",
  );
  expect(
    await run<boolean>(`(() => {
      const input = document.getElementById("openai-model");
      input.value = "typed-after-failure";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.disabled === false && input.value === "typed-after-failure";
    })()`),
  ).toBe(true);
  await resetAll();
});

test("offers the Codex model list in a picker with direct typing and a short failure notice", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "codex", codexModel: "gpt-6.3-astra" },
    }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: true } }));
    localStorage.setItem("codexModelsReply", JSON.stringify({
      ok: true,
      value: [
        { id: "gpt-6.3-astra", supportedEfforts: ["low", "high"] },
        { id: "gpt-6.2-sol", supportedEfforts: ["medium"] },
      ],
    }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#codex-model-pick option").length >= 2`);
  expect(await run<boolean>(`document.getElementById("codex-model-pick-row").checkVisibility()`)).toBe(true);
  expect(await run<string>(`document.getElementById("codex-model-label").textContent`)).toBe("직접 입력");
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-model-pick option")].map((option) => option.value)`),
  ).toEqual(["gpt-6.3-astra", "gpt-6.2-sol"]);
  expect(await run<string>(`document.getElementById("codex-model-pick").value`)).toBe("gpt-6.3-astra");
  expect(await run<string>(`document.getElementById("codex-model").value`)).toBe("gpt-6.3-astra");
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-effort option")].map((option) => option.value)`),
  ).toEqual(["", "low", "high"]);

  await run(`(() => {
    const pick = document.getElementById("codex-model-pick");
    pick.value = "gpt-6.2-sol";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<string>(`document.getElementById("codex-model").value`)).toBe("gpt-6.2-sol");
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-effort option")].map((option) => option.value)`),
  ).toEqual(["", "medium"]);
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings?.codexModel === "gpt-6.2-sol"`);

  await run(`(() => {
    const input = document.getElementById("codex-model");
    input.value = "custom-codex";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-model-pick option")].map((option) => option.value)`),
  ).toEqual(["custom-codex", "gpt-6.3-astra", "gpt-6.2-sol"]);
  expect(await run<string>(`document.getElementById("codex-model-pick").value`)).toBe("custom-codex");
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-effort option")].map((option) => option.value)`),
  ).toEqual(["", "none", "minimal", "low", "medium", "high", "xhigh", "max"]);
  await waitUntil(`JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings?.codexModel === "custom-codex"`);

  await run(`localStorage.setItem("codexModelsReply", JSON.stringify({ ok: false, error: "HTTP 500" }))`);
  await open();
  await waitUntil(`!document.getElementById("codex-model-error").hidden`);
  expect(await run<boolean>(`document.getElementById("codex-model-pick-row").checkVisibility()`)).toBe(false);
  expect(await run<string>(`document.getElementById("codex-model-label").textContent`)).toBe("모델");
  expect(await run<string>(`document.getElementById("codex-model-error").textContent`)).toBe(
    "모델 목록을 불러오지 못했어요",
  );
  expect(
    await run<boolean>(`(() => {
      const input = document.getElementById("codex-model");
      input.value = "typed-codex";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return input.disabled === false && input.value === "typed-codex";
    })()`),
  ).toBe(true);
  await resetAll();
});

test("Codex section puts 모델 불러오기 beside the model field and reloads the Codex model list", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "codex", codexModel: "gpt-6.3-astra" },
    }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: true } }));
    localStorage.setItem("codexModelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-6.3-astra" }] }));
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#codex-model-pick option").length >= 1`);
  expect(
    await run<{
      button: string | null;
      type: string | null;
      inCodex: boolean;
      nextToPick: boolean;
      sameStyle: boolean;
    }>(`(() => {
      const pickRow = document.getElementById("codex-model-pick-row");
      const pick = document.getElementById("codex-model-pick");
      const button = document.getElementById("codex-models-load");
      const openaiButton = document.getElementById("openai-models-load");
      const style = button && getComputedStyle(button);
      const openaiStyle = openaiButton && getComputedStyle(openaiButton);
      return {
        button: button?.textContent ?? null,
        type: button?.type ?? null,
        inCodex: Boolean(button?.closest("#codex-settings")),
        nextToPick: Boolean(button && pick && button.parentElement === pickRow && pick.nextElementSibling === button),
        sameStyle: Boolean(style && openaiStyle) && ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "marginBottom", "fontSize", "whiteSpace", "cursor", "borderStyle"].every(
          (key) => style[key] === openaiStyle[key],
        ),
      };
    })()`),
  ).toEqual({
    button: "모델 불러오기",
    type: "button",
    inCodex: true,
    nextToPick: true,
    sameStyle: true,
  });

  await run(`(() => {
    localStorage.setItem("codexModelsReply", JSON.stringify({
      ok: true,
      value: [{ id: "gpt-6.3-astra" }, { id: "gpt-6.2-sol" }],
    }));
    document.getElementById("codex-models-load").click();
  })()`);
  await waitUntil(`document.querySelectorAll("#codex-model-pick option").length >= 2`);
  expect(
    await run<string[]>(`[...document.querySelectorAll("#codex-model-pick option")].map((option) => option.value)`),
  ).toEqual(["gpt-6.3-astra", "gpt-6.2-sol"]);

  await run(`(() => {
    localStorage.setItem("codexModelsReply", JSON.stringify({ ok: false, error: "HTTP 500" }));
    document.getElementById("codex-models-load").click();
  })()`);
  await waitUntil(`!document.getElementById("codex-model-error").hidden`);
  expect(
    await run<{ pickHidden: boolean; label: string | null; error: string; nextToInput: boolean }>(`(() => {
      const inputRow = document.getElementById("codex-model-row");
      const input = document.getElementById("codex-model");
      const button = document.getElementById("codex-models-load");
      return {
        pickHidden: !document.getElementById("codex-model-pick-row").checkVisibility(),
        label: document.getElementById("codex-model-label")?.textContent ?? null,
        error: document.getElementById("codex-model-error").textContent,
        nextToInput: Boolean(button && input && button.parentElement === inputRow && input.nextElementSibling === button),
      };
    })()`),
  ).toEqual({
    pickHidden: true,
    label: "모델",
    error: "모델 목록을 불러오지 못했어요",
    nextToInput: true,
  });
  await resetAll();
});

test("Codex 모델 불러오기 distinguishes login and permission failures and recovers by requesting permission", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "codex" },
    }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: false } }));
  })()`);
  await open();
  await run(`document.getElementById("codex-models-load").click()`);
  await waitUntil(`!document.getElementById("codex-model-error").hidden`);
  expect(await run<string>(`document.getElementById("codex-model-error").textContent`)).toBe(
    "로그인이 필요해요",
  );
  expect(await run<boolean>(`document.getElementById("codex-models-load").disabled`)).toBe(false);

  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "codex" },
    }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: true } }));
    localStorage.setItem("codexModelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-6.3-astra" }] }));
    localStorage.setItem("permissionGranted", "false");
  })()`);
  await open();
  await waitUntil(`document.getElementById("codex-status").textContent === "로그인됨"`);
  await waitUntil(`!document.getElementById("codex-model-error").hidden`);
  expect(await run<string>(`document.getElementById("codex-model-error").textContent`)).toBe(
    "권한이 필요해요",
  );
  await run(`(() => {
    window.__permissionRequests = [];
    window.__codexModelsRequests = 0;
    document.getElementById("codex-models-load").click();
  })()`);
  await waitUntil(`document.querySelectorAll("#codex-model-pick option").length >= 1`);
  expect(await run<string[][]>(`window.__permissionRequests`)).toEqual([
    ["https://auth.openai.com/*", "https://chatgpt.com/*"],
  ]);
  expect(await run<number>(`window.__codexModelsRequests`)).toBe(1);
  expect(await run<boolean>(`document.getElementById("codex-model-error").hidden`)).toBe(true);
  await resetAll();
});

test("Codex 모델 불러오기 disables the button while a request is in flight", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { preferredProvider: "codex" },
    }));
    localStorage.setItem("codexStatusReply", JSON.stringify({ ok: true, value: { loggedIn: true } }));
    localStorage.setItem("codexModelsReply", JSON.stringify({ ok: true, value: [{ id: "gpt-6.3-astra" }] }));
    localStorage.setItem("codexModelsDelay", "120");
  })()`);
  await open();
  await waitUntil(`document.querySelectorAll("#codex-model-pick option").length >= 1`);
  const states = await run<boolean[]>(`(() => {
    window.__codexModelsRequests = 0;
    window.__permissionRequests = [];
    const button = document.getElementById("codex-models-load");
    const states = [];
    for (let i = 0; i < 5; i += 1) {
      button.click();
      states.push(button.disabled);
    }
    return states;
  })()`);
  expect(states).toEqual([true, true, true, true, true]);
  await wait(200);
  expect(await run<number>(`window.__codexModelsRequests`)).toBe(1);
  expect(await run<number>(`window.__permissionRequests.length`)).toBe(1);
  expect(await run<boolean>(`document.getElementById("codex-models-load").disabled`)).toBe(false);
  await resetAll();
});

test("does not bind a legacy key without an origin when only the address changes", async () => {
  await resetAll();
  await run(`(() => {
    localStorage.setItem("sync:settings", JSON.stringify({
      settings: { openaiBaseUrl: "https://old.example.com/v1" },
    }));
    localStorage.setItem("local:providerSecrets", JSON.stringify({
      providerSecrets: { googleApiKey: "", openaiApiKey: "sk-legacy", openaiApiKeyOrigin: "" },
    }));
  })()`);
  await open();
  expect(await run<string>(`document.getElementById("openai-api-key").value`)).toBe("");
  await run(`(() => {
    const url = document.getElementById("openai-base-url");
    url.value = "https://new.example.com/v1";
    url.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await wait(500);
  expect(await readSecret()).toMatchObject({ openaiApiKey: "sk-legacy", openaiApiKeyOrigin: "" });
  await resetAll();
});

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
        await new Promise((done) => setTimeout(done, 5));
      }
      for (const key in values) localStorage.setItem(name + key, JSON.stringify({ [key]: values[key] }));
    },
  });
  window.browser = {
    storage: { sync: area("sync:"), local: area("local:"), onChanged: { addListener() {} } },
    runtime: {
      async sendMessage(message) {
        if (message.kind === "openai-models") {
          return JSON.parse(localStorage.getItem("modelsReply") ?? '{"ok":false,"error":"not mocked"}');
        }
        if (message.kind === "translation-error") {
          return JSON.parse(localStorage.getItem("translationErrorReply") ?? '{"ok":true,"value":null}');
        }
        if (message.kind === "codex-status") return { ok: true, value: { loggedIn: false } };
        return { ok: false, error: "not mocked" };
      },
    },
    permissions: { async contains() { return true; }, async request() { return true; } },
    tabs: { async create() {} },
  };
</script>`;

let server: ReturnType<typeof Bun.serve>;
let view: WebView;
const run = <T>(expression: string) => view.evaluate(expression) as Promise<T>;
const open = async () => {
  await view.navigate(server.url.href);
  await run(`(async () => {
    while (!document.querySelector("#cache-info").textContent) await new Promise((done) => setTimeout(done, 10));
    await Promise.all([...document.images].map((image) => image.decode()));
  })()`);
};
const visible = () =>
  run<boolean[]>(`["kind-posts", "source-auto", "site-list"].map((id) => document.getElementById(id).checkVisibility())`);

beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [`${root}src/popup/index.ts`], target: "browser", format: "esm" });
  const script = await built.outputs[0]!.text();
  const html = (await Bun.file(`${root}public/popup.html`).text()).replace("<body>", `<body>${FAKE_API}`);
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") return new Response(html, { headers: { "content-type": "text/html" } });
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
  await run(`(async () => {
    while (true) {
      const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
      if (stored && stored.enabled === false && Object.values(stored.perSite).every((value) => value === false)) break;
      await new Promise((done) => setTimeout(done, 10));
    }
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
  await run(`(async () => {
    while (true) {
      const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
      if (stored && Object.values(stored.perSite).every((value) => value === true)) break;
      await new Promise((done) => setTimeout(done, 10));
    }
    await new Promise((done) => setTimeout(done, 30));
  })()`);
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
  await run(`(async () => {
    while (document.querySelectorAll("#openai-model-list option").length < 2) {
      await new Promise((done) => setTimeout(done, 10));
    }
  })()`);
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
  await run(`(async () => {
    while (true) {
      const stored = JSON.parse(localStorage.getItem("sync:settings") ?? "{}").settings;
      if (stored?.openaiReasoningEffort === "high" && stored?.codexReasoningEffort === "low") break;
      await new Promise((done) => setTimeout(done, 10));
    }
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
  await run(`(async () => {
    while (document.querySelectorAll("#openai-effort option").length !== 3) {
      await new Promise((done) => setTimeout(done, 10));
    }
  })()`);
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
  await run(`(async () => {
    while (document.getElementById("openai-effort-error").hidden) {
      await new Promise((done) => setTimeout(done, 10));
    }
  })()`);
  expect(await run<string>(`document.getElementById("openai-effort-error").textContent`)).toContain("HTTP 400");
  expect(await run<boolean>(`document.getElementById("openai-effort-error").checkVisibility()`)).toBe(true);

  await run(`(() => {
    const select = document.getElementById("openai-effort");
    select.value = "low";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<boolean>(`document.getElementById("openai-effort-error").hidden`)).toBe(true);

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
  await run(`(async () => {
    while (document.getElementById("codex-effort-error").hidden) {
      await new Promise((done) => setTimeout(done, 10));
    }
  })()`);
  expect(await run<string>(`document.getElementById("codex-effort-error").textContent`)).toContain("HTTP 400");
  expect(await run<boolean>(`document.getElementById("codex-effort-error").checkVisibility()`)).toBe(true);

  await run(`(() => {
    const select = document.getElementById("codex-effort");
    select.value = "low";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  expect(await run<boolean>(`document.getElementById("codex-effort-error").hidden`)).toBe(true);
  await run(`localStorage.clear()`);
});

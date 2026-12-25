import { afterAll, beforeAll, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { SITES } from "../src/lib/sites";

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
    set: async (values) => { for (const key in values) localStorage.setItem(name + key, JSON.stringify({ [key]: values[key] })); },
  });
  window.browser = {
    storage: { sync: area("sync:"), local: area("local:"), onChanged: { addListener() {} } },
    runtime: {
      async sendMessage(message) {
        if (message.kind === "openai-models") {
          return JSON.parse(localStorage.getItem("modelsReply") ?? '{"ok":false,"error":"not mocked"}');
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
    localStorage.setItem("modelsReply", JSON.stringify({ ok: true, value: ["gpt-a", "gpt-b"] }));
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

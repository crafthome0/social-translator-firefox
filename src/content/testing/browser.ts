import { fileURLToPath } from "node:url";

/**
 * Runs the real content script in a real browser page, with a fake extension API.
 *
 * `Bun.WebView` is the system WebKit, so layout, shadow DOM, contenteditable and
 * MutationObserver are the genuine ones and no DOM library has to be installed.
 */

interface WebView {
  navigate(url: string): Promise<void>;
  evaluate(expression: string): Promise<unknown>;
  close(): void;
}

// shortcut: @types/bun 1.3.10 predates WebView, drop the cast when the types are updated
const { WebView } = Bun as unknown as { WebView: new (size: { width: number; height: number }) => WebView };

const ENTRY = fileURLToPath(new URL("../index.ts", import.meta.url));

export interface Page {
  /** Evaluates in the page; the expression may be a promise. */
  run<T>(expression: string): Promise<T>;
  /** Texts sent to the background so far. */
  sent(): Promise<string[]>;
  /** What the overlay panel lists, or null when there is no panel. */
  panel(): Promise<string[] | null>;
  close(): void;
}

/** Long enough for the scan debounce plus the fake reply. */
export const SETTLE = "await new Promise((done) => setTimeout(done, 450));";

export async function openPage(
  url: string,
  html: string,
  options: { settings?: object; replyDelay?: number } = {},
): Promise<Page> {
  const built = await Bun.build({
    entrypoints: [ENTRY],
    target: "browser",
    format: "iife",
    define: { "location.href": JSON.stringify(url) },
  });
  const script = await built.outputs[0]!.text();
  const view = new WebView({ width: 1200, height: 900 });
  await view.navigate("data:text/html,<!doctype html><title>fixture</title>");
  const run = <T>(expression: string) => view.evaluate(expression) as Promise<T>;
  await run(`(async () => {
    document.body.setHTMLUnsafe(${JSON.stringify(html)});
    window.initialHtml = document.body.innerHTML;
    window.sentTexts = [];
    const settings = ${JSON.stringify({ targetLanguage: "ko", ...options.settings })};
    const listeners = [];
    window.changeSettings = (patch) => {
      Object.assign(settings, patch);
      for (const listener of listeners) listener({ settings: { newValue: { ...settings } } }, "sync");
    };
    window.browser = {
      storage: {
        sync: { get: async () => ({ settings }), set: async () => {} },
        local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
        onChanged: { addListener: (listener) => listeners.push(listener) },
      },
      runtime: {
        onMessage: { addListener() {} },
        sendMessage: async ({ texts }) => {
          if (window.failing) return { ok: false, error: "fake failure" };
          sentTexts.push(...texts);
          await new Promise((done) => setTimeout(done, ${options.replyDelay ?? 0}));
          return { ok: true, value: texts.map((text) => ({ translated: "번역:" + text, sourceLanguage: "xx", provider: "google-free" })) };
        },
      },
    };
    const script = document.createElement("script");
    script.textContent = ${JSON.stringify(script)};
    document.head.append(script);
    ${SETTLE}
  })()`);
  return {
    run,
    sent: () => run("sentTexts"),
    panel: () =>
      run(`(() => {
        const host = document.getElementById("social-translator-panel");
        return host ? [...host.shadowRoot.querySelectorAll("li")].map((item) => item.textContent) : null;
      })()`),
    close: () => view.close(),
  };
}

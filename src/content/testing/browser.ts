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
  /** The translations listed outside the page's HTML. */
  panel(): Promise<string[]>;
  /** The translations standing below their messages, in page order. */
  below(): Promise<string[]>;
  /** Titles of the page-wide buttons. */
  buttons(): Promise<string[]>;
  /** Presses one, then waits for the result. */
  press(title: string): Promise<void>;
  close(): void;
}

/** Long enough for the scan debounce plus the fake reply. */
export const SETTLE = "await new Promise((done) => setTimeout(done, 450));";

const layerItems = (tag: string) =>
  `[...(document.getElementById("social-translator-layer")?.shadowRoot.querySelectorAll("${tag}") ?? [])]`;

export async function openPage(
  url: string,
  html: string,
  options: { settings?: object; replyDelay?: number; realSweep?: boolean } = {},
): Promise<Page> {
  const built = await Bun.build({
    entrypoints: [ENTRY],
    target: "browser",
    format: "iife",
    define: { "location.href": "fakeLocation.href" },
  });
  const script = await built.outputs[0]!.text();
  const view = new WebView({ width: 1200, height: 900 });
  await view.navigate("data:text/html,<!doctype html><title>fixture</title>");
  const run = <T>(expression: string) => view.evaluate(expression) as Promise<T>;
  await run(`(async () => {
    // The 3 s sweep, ten times faster unless a test needs the gap between two of them.
    const interval = window.setInterval;
    window.setInterval = (callback, delay) => interval(callback, delay / ${options.realSweep ? 1 : 10});
    window.fakeLocation = { href: ${JSON.stringify(url)} };
    document.body.setHTMLUnsafe(${JSON.stringify(html)});
    window.initialHtml = document.body.innerHTML;
    // Every node including shadow trees, with each element's attributes.
    window.readTree = () => {
      const walk = (root) => [...root.childNodes].flatMap((node) => [
        node,
        ...(node.shadowRoot ? walk(node.shadowRoot) : []),
        ...walk(node),
      ]);
      return walk(document.body).map((node) => ({
        node,
        parent: node.parentNode,
        text: node.nodeType === 3 ? node.data : [...(node.attributes ?? [])].map((a) => a.name + "=" + a.value).join("|"),
      }));
    };
    window.initialTree = readTree();
    /** Differences from the page as the site made it; \`text\` includes attributes and wording. */
    window.changes = (compare) => {
      const now = readTree();
      const seen = new Set(now.map(({ node }) => node));
      const before = new Set(initialTree.map(({ node }) => node));
      const name = ({ node }) => node.nodeName + (node.outerHTML ?? "");
      return [
        ...now.filter(({ node }) => !before.has(node)).map((entry) => "added " + name(entry)),
        ...initialTree.filter(({ node }) => !seen.has(node)).map((entry) => "removed " + name(entry)),
        ...(now.length === initialTree.length
          ? now.filter((entry, index) =>
              entry.node !== initialTree[index].node || entry.parent !== initialTree[index].parent ||
              (compare === "text" && entry.text !== initialTree[index].text)).map((entry) => "changed " + name(entry))
          : []),
      ];
    };
    window.clicked = [];
    for (const { node } of initialTree) {
      if (node.nodeType === 1) node.addEventListener("click", (event) => { event.preventDefault(); if (event.target === node) clicked.push(node); });
    }
    window.sentTexts = [];
    /** Each message to the background, and how many were open at once. */
    window.requests = [];
    window.open = 0;
    window.mostOpen = 0;
    /** One result per text; tests replace it to play a particular engine. */
    window.answer = (text) => ({ translated: "번역:" + text, sourceLanguage: "xx" });
    const local = {};
    const changed = (key, newValue) => {
      const oldValue = local[key];
      if (newValue === undefined) delete local[key]; else local[key] = newValue;
      if (oldValue !== undefined || newValue !== undefined)
        for (const listener of listeners) listener({ [key]: { oldValue, newValue } }, "local");
    };
    window.localStore = local;
    window.clearStored = (key) => changed(key, undefined);
    const settings = ${JSON.stringify({ targetLanguage: "ko", ...options.settings })};
    const listeners = [];
    window.changeSettings = (patch) => {
      Object.assign(settings, patch);
      for (const listener of listeners) listener({ settings: { newValue: { ...settings } } }, "sync");
    };
    window.browser = {
      storage: {
        sync: { get: async () => ({ settings }), set: async () => {} },
        local: {
          get: async () => structuredClone(local),
          set: async (values) => { for (const key in values) changed(key, structuredClone(values[key])); },
          remove: async (key) => changed(key, undefined),
        },
        onChanged: { addListener: (listener) => listeners.push(listener) },
      },
      runtime: {
        onMessage: { addListener() {} },
        sendMessage: async (message) => {
          const { texts, preferredProvider } = message;
          sentTexts.push(...texts);
          requests.push(message);
          mostOpen = Math.max(mostOpen, ++open);
          try {
            if (window.failing) return { ok: false, error: "fake failure" };
            await new Promise((done) => setTimeout(done, ${options.replyDelay ?? 0}));
            return { ok: true, value: texts.map((text) => ({ ...answer(text, message, texts), provider: preferredProvider })) };
          } finally {
            open -= 1;
          }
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
    panel: () => run(`${layerItems("li")}.map((item) => item.textContent)`),
    below: () =>
      run(`[...document.querySelectorAll("[data-social-translator-below]")].map((block) => block.shadowRoot.querySelector("p").textContent)`),
    buttons: () => run(`${layerItems("button")}.map((item) => item.textContent.replace("\u{1F310} ", ""))`),
    press: (title) =>
      run(`(async () => { ${layerItems("button")}.find((item) => item.textContent.includes("${title}")).click(); ${SETTLE} })()`),
    close: () => view.close(),
  };
}

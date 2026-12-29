import { afterEach, describe, expect, test } from "bun:test";
import { valuePatterns } from "./personal";
import { splitSecrets } from "./secrets";
import { openPage, SETTLE, type Page } from "./testing/browser";

/** What was found by using 0.3.0 on real pages. The markup is theirs; every word, name, number and address is made up. */

let page: Page;
afterEach(() => page?.close());
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const change = (settings: object) => page.run(`(async () => { changeSettings(${JSON.stringify(settings)}); ${SETTLE} })()`);
const wait = (ms: number) => page.run(`new Promise((done) => setTimeout(done, ${ms}))`);
const leftovers = () => page.run<string[]>(`changes("text")`);
const manual = { settings: { translateMode: "manual" } };

describe("Telegraph is translated in the article itself", () => {
  const URL_ = "https://telegra.ph/Sample-Article-01-02";
  const article = (inner = "") => `<div class="tl_page"><main class="tl_article"><header class="tl_article_header"><h1 dir="auto">Sample article title</h1><address><a rel="author">Somebody Made Up</a><time>January 02, 2026</time></address></header>
    <article id="_tl_editor" class="tl_article_content ql-container ql-disabled"><div id="doc" class="ql-editor" contenteditable="false"><p id="one">The <strong>first part</strong> of a made-up text</p><h4>A heading here</h4><ul><li>An item of the list</li></ul><blockquote>Some quoted words</blockquote>${inner}</div><div class="ql-clipboard" contenteditable="true" tabindex="-1"></div></article>
    <aside class="tl_article_buttons"><button id="_edit_button" class="button edit_button">Edit</button><button id="_publish_button" class="button publish_button">Publish</button></aside></main></div>`;
  const TITLE = ".tl_article_header h1";

  test("its title and text, with nothing in the panel, and back again", async () => {
    page = await openPage(URL_, article());
    expect(all(await page.sent())).toEqual(all(["Sample article title", "first part", "of a made-up text", "A heading here", "An item of the list", "Some quoted words", "Edit", "Publish"]));
    expect(await text(TITLE)).toBe("번역:Sample article title");
    expect(await text("#one")).toBe("The 번역:first part 번역:of a made-up text");
    expect(await text("address")).toBe("Somebody Made UpJanuary 02, 2026");
    expect(await page.panel()).toEqual([]);
    expect(await page.run<string[]>("changes()")).toEqual([]);
    await page.press("원문 보기");
    expect(await leftovers()).toEqual([]);
    await page.press("번역 보기");
    await change({ enabled: false });
    expect(await page.run<boolean>("document.body.innerHTML === initialHtml")).toBe(true);
  });

  test("only what is on screen is sent", async () => {
    page = await openPage(URL_, article(`<div style="height:950px"></div><p id="far">Something further down</p>`));
    expect(await page.sent()).not.toContain("Something further down");
    await page.run(`(async () => { far.scrollIntoView(); ${SETTLE} })()`);
    expect(await text("#far")).toBe("번역:Something further down");
  });

  test("Edit finds the author's own words, and nothing is left of the translation once it is on", async () => {
    page = await openPage(URL_, article());
    // The page's own handler: it reads the captions, then turns the editor on.
    await page.run(`_edit_button.addEventListener("click", () => { window.read = document.querySelector("${TITLE}").textContent + "|" + doc.textContent; document.querySelector("main").classList.add("tl_article_edit"); doc.contentEditable = "true"; }), _edit_button.click()`);
    const own = "The first part of a made-up textA heading hereAn item of the listSome quoted words";
    expect(await page.run<string>("read")).toBe(`Sample article title|${own}`);
    const clean = async () => {
      expect(await text("#doc")).toBe(own);
      expect(await text(TITLE)).toBe("Sample article title");
      expect(await page.run<number>(`document.querySelectorAll(".tl_article_content [data-social-translator], .tl_article_content [data-social-translator-replaced], ${TITLE}[data-social-translator-replaced]").length`)).toBe(0);
    };
    await clean();
    await page.run(`one.firstChild.data = "A private draft "`);
    await wait(900);
    expect((await page.sent()).filter((each) => each.includes("draft"))).toEqual([]);
    expect(await text("#one")).toBe("A private draft first part of a made-up text");
    // Read again when the author is done.
    await page.run(`(async () => { document.querySelector("main").classList.remove("tl_article_edit"); doc.contentEditable = "false"; ${SETTLE}${SETTLE} })()`);
    expect(await text(TITLE)).toBe("번역:Sample article title");
  });

  test("the editor switched on by other means has the original back before anyone can type", async () => {
    page = await openPage(URL_, article());
    expect(await page.run<string>(`(async () => { doc.contentEditable = "true"; await null; return document.querySelector("${TITLE}").textContent + "|" + one.outerHTML; })()`)).toBe(
      `Sample article title|<p id="one">The <strong>first part</strong> of a made-up text</p>`,
    );
  });

  test("undoing in the editor does not bring the translation back", async () => {
    page = await openPage(URL_, article());
    // Quill also records what happens to its text while it is off, and undoes that later.
    await page.run(`(async () => { const node = one.lastChild; const translated = node.data; doc.contentEditable = "true"; await null;
      doc.addEventListener("keydown", (event) => { if (event.key === "z") node.data = translated; });
      doc.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true })); })()`);
    await wait(50);
    expect(await text("#one")).toBe("The first part of a made-up text");
  });

  /** Undoes in the way of `undo`, with the text in a new node as Quill puts it in where nothing of the old one was left. */
  const undone = async (undo: string, put = `strong.replaceChildren(translated)`) => {
    page = await openPage(URL_, article());
    await page.run(`(async () => { const strong = one.querySelector("strong"); const translated = strong.firstChild.data; doc.contentEditable = "true"; await null;
      const bring = () => { ${put}; };
      ${undo} })()`);
    await wait(50);
  };
  const onKey = (init: string) => `doc.addEventListener("keydown", bring); doc.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, bubbles: true, ${init} }));`;
  const onInput = (type: string) => `doc.dispatchEvent(new InputEvent("beforeinput", { inputType: "${type}", bubbles: true })); bring();`;

  for (const [name, undo] of [
    ["the key", onKey(`key: "z", code: "KeyZ"`)],
    ["the key on another keyboard", onKey(`key: "z", code: "KeyW"`)],
    ["the browser's menu", onInput("historyUndo")],
  ] as const) {
    test(`nor when it comes back in a new text node, undone with ${name}`, async () => {
      await undone(undo);
      expect(await page.run<string>("one.outerHTML")).toBe(`<p id="one">The <strong>first part</strong> of a made-up text</p>`);
    });
  }

  test("nor in a paragraph that is new as a whole", async () => {
    await undone(onInput("historyUndo"), `const p = document.createElement("p"); p.id = "one"; p.append(translated); one.replaceWith(p)`);
    expect(await text("#one")).toBe("first part");
  });

  test("the very same words are left alone when the author types them, also when something else is undone", async () => {
    await undone(onInput("insertText"));
    expect(await text("#one strong")).toBe("번역:first part");
    await page.run(`(() => { ${onInput("historyUndo").replace("bring()", `one.lastChild.data = " of a text"`)} })()`);
    await wait(50);
    expect(await text("#one")).toBe("The 번역:first part of a text");
  });

  for (const [name, url, html] of [
    // Its editor is off while it loads a kept draft, and while the finished article is sent.
    ["a new article whose editor is off for a moment", "https://telegra.ph/", article()],
    ["an article that is being saved", URL_, article().replace('class="tl_article"', 'class="tl_article tl_article_saving"')],
    ["an article that is being edited", URL_, article().replace('class="tl_article"', 'class="tl_article tl_article_edit"').replace('class="ql-editor" contenteditable="false"', 'class="ql-editor" contenteditable="true"')],
  ] as const) {
    test(`${name} is neither read nor changed`, async () => {
      for (const options of [{}, manual]) {
        page = await openPage(url, html, options);
        if (options === manual) await page.press("번역 보기");
        expect(all(await page.sent())).toEqual(["Edit", "Publish"]);
        expect(await text("main")).toContain("The first part of a made-up textA heading here");
        page.close();
      }
    });
  }
});

describe("public Notion pages are translated in place", () => {
  const TOP = `<header><div class="notion-topbar"><div class="notranslate shadow-cursor-breadcrumb"><div role="button"><div class="notranslate">Made-up handbook</div></div></div></div></header>`;
  const LEAF = `data-content-editable-leaf="true"`;
  const PUBLIC = `${TOP}<main class="notion-frame"><div class="whenContentEditable" data-content-editable-root="true"><div class="layout"><div class="notion-selectable notion-page-block"><h1 id="title" class="content-editable-leaf-rtl" contenteditable="false"><span>Made-up handbook title</span></h1></div>
      <div class="notion-page-content"><div class="notion-selectable notion-page-block"><div contenteditable="false"><a role="link" href="/Next-0123456789abcdef0123456789abcdef"><div><div class="notion-record-icon notranslate"><span>📄</span></div><span><div id="link" class="notranslate">The next page here</div></span></div></a></div></div>
        <div class="notion-selectable notion-text-block"><div><div id="body" class="content-editable-leaf-rtl" contenteditable="false">A paragraph with <a class="notion-link-token" href="/x"><span>a link inside</span></a></div></div></div></div></div></div></main>`;
  const BOARD = `<div class="notion-board-view"><div class="notion-selectable notion-page-block notion-collection-item"><a href="/Card-0123456789abcdef0123456789abcdee"><div><div id="card" contenteditable="false" placeholder="Untitled">Plan the made-up launch</div></div></a></div>
      <div class="notion-selectable notion-page-block notion-collection-item"><a href="/Card-0123456789abcdef0123456789abcded"><div id="leaf" ${LEAF} contenteditable="false">Another card on the board</div></a></div></div>`;

  for (const url of ["https://example.notion.site/Page-1", "https://www.notion.so/Page-1", "https://app.notion.com/p/1"]) {
    test(url, async () => {
      page = await openPage(url, PUBLIC + BOARD);
      expect(all(await page.sent())).toEqual(all(["Made-up handbook title", "The next page here", "A paragraph with", "a link inside", "Plan the made-up launch", "Another card on the board"]));
      for (const [id, was] of [["#title", "Made-up handbook title"], ["#link", "The next page here"], ["#card", "Plan the made-up launch"], ["#leaf", "Another card on the board"]] as const) expect(await text(id)).toBe(`번역:${was}`);
      expect(await text("#body")).toBe("번역:A paragraph with 번역:a link inside");
      expect(await text(".notion-topbar")).toBe("Made-up handbook");
      expect(await page.panel()).toEqual([]);
      expect(await page.run<string[]>("changes()")).toEqual([]);
      await page.press("원문 보기");
      expect(await leftovers()).toEqual([]);
    });
  }

  test("an editor is neither read nor changed, in whichever way it is one", async () => {
    const editors = `<div class="notion-page-block"><h1 contenteditable="true" ${LEAF}>A title of my own</h1></div>
      <div data-content-editable-root="true" contenteditable="true"><div ${LEAF}>A private paragraph</div><div ${LEAF} contenteditable="false">An island in it</div>
      <div class="notion-collection-item"><div contenteditable="false">A card in it</div></div></div><div class="notion-page-content"><div ${LEAF} contenteditable="true">Another block of mine</div><a href="/Mine-0123456789abcdef0123456789abcdef"><span class="notranslate">A page of my own</span></a></div>`;
    for (const options of [{}, manual]) {
      page = await openPage("https://www.notion.so/Page-1", editors, options);
      if (options === manual) await page.press("번역 보기");
      await wait(600);
      expect(await page.sent()).toEqual([]);
      expect(await page.panel()).toEqual([]);
      expect(await page.run<boolean>("document.body.innerHTML === initialHtml")).toBe(true);
      page.close();
    }
  });

  test("a card or a page that becomes an editor has its original back first", async () => {
    page = await openPage("https://www.notion.so/Page-1", PUBLIC + BOARD);
    const turn = (selector: string, id: string) => page.run<string>(`(async () => { document.querySelector("${selector}").contentEditable = "true"; await null; return ${id}.outerHTML; })()`);
    expect(await turn("#leaf", "leaf")).toBe(`<div id="leaf" ${LEAF} contenteditable="true">Another card on the board</div>`);
    expect(await turn(".whenContentEditable", "body")).not.toMatch(/번역|social-translator/);
    await wait(900);
    expect(await text("#body")).toBe("A paragraph with a link inside");
    expect(await text("#card")).toBe("번역:Plan the made-up launch");
  });

  /**
   * As its script does ("DOMLock", read in December 2026): everything in the root is put back, latest first, except in a void or
   * around an error, and a change around the caret is saved as typing. Attributes of the root itself, `style` and `dir` are let be.
   */
  const GUARD = `window.typed = []; window.voids = 0; { const root = document.querySelector("[data-content-editable-root]"); const watch = () => guard.observe(root, { subtree: true, childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true });
    const guard = new MutationObserver((records) => { for (const { type, target, attributeName, oldValue, addedNodes, removedNodes, nextSibling } of records.reverse()) { const el = target.nodeType === 3 ? target.parentElement : target;
      if (type === "attributes" && (target === root || attributeName === "style" || attributeName === "dir")) continue;
      if (el.closest("[data-content-editable-root], [data-content-editable-void]") !== root || el.closest("[data-content-editable-error]")) continue;
      if (type === "characterData" && el.contains(getSelection().anchorNode)) typed.push(target.data);
      if (type === "characterData") target.data = oldValue; else if (type === "attributes") oldValue === null ? target.removeAttribute(attributeName) : target.setAttribute(attributeName, oldValue);
      else { for (const node of removedNodes) target.insertBefore(node, nextSibling); for (const node of addedNodes) node.remove(); } }
      guard.disconnect(); watch(); }); watch();
    new MutationObserver((records) => (voids += records.filter(({ target, attributeName }) => target.hasAttribute(attributeName)).length)).observe(document.body, { subtree: true, attributeFilter: ["data-content-editable-void"] }); }`;
  const guarded = (html: string) => page.run(`(async () => { document.body.innerHTML = ${JSON.stringify(html)}; ${GUARD} ${SETTLE}${SETTLE} })()`);

  test("although the page puts back every text it did not change itself", async () => {
    page = await openPage("https://example.notion.site/Page-1", "");
    await guarded(PUBLIC);
    await wait(900);
    expect(await text("#title")).toBe("번역:Made-up handbook title");
    expect(await text("#body")).toBe("번역:A paragraph with 번역:a link inside");
    await page.run(`body.querySelector("a").addEventListener("click", (event) => (event.preventDefault(), window.read = body.textContent)), body.querySelector("a").click()`);
    await wait(100);
    expect(await text("#body")).toBe("번역:A paragraph with 번역:a link inside");
    await page.press("원문 보기");
    expect(await text("#title")).toBe("Made-up handbook title");
    expect(await text("#body")).toBe("A paragraph with a link inside");
    expect(await page.run<number>(`document.querySelectorAll("[data-social-translator], [data-social-translator-replaced]").length`)).toBe(0);
  });

  const LEFT = `document.querySelectorAll("[data-content-editable-void], [data-content-editable-error], [data-social-translator], [data-social-translator-replaced], [data-social-translator-pending]").length`;

  for (const [name, leave] of [
    ["the original is asked for", () => page.press("원문 보기")],
    ["the extension is turned off", () => change({ enabled: false })],
    ["the document becomes an editor", () => page.run(`(async () => { document.querySelector("[data-content-editable-root]").contentEditable = "true"; ${SETTLE} })()`)],
  ] as const) {
    test(`and nothing at all is left in it when ${name}`, async () => {
      page = await openPage("https://example.notion.site/Page-1", "");
      await guarded(PUBLIC);
      expect(await text("#body")).toBe("번역:A paragraph with 번역:a link inside");
      expect(await page.run<number>(LEFT)).toBeGreaterThan(0);
      await leave();
      expect(await page.run<number>(LEFT)).toBe(0);
      expect(await page.run<string>("body.outerHTML")).toBe(`<div id="body" class="content-editable-leaf-rtl" contenteditable="false">A paragraph with <a class="notion-link-token" href="/x"><span>a link inside</span></a></div>`);
      // What the page guards, it still does.
      expect(await page.run<string>(`(async () => { document.querySelector("#title span").firstChild.data = "Something else"; await null; await null; return title.textContent; })()`)).toBe("Made-up handbook title");
    });
  }

  for (const [name, leave] of [
    ["the original is asked for", () => page.press("원문 보기")],
    ["the extension is turned off", () => change({ enabled: false })],
  ] as const) {
    test(`nor by a guard that only wakes for the void itself, when ${name}`, async () => {
      page = await openPage("https://example.notion.site/Page-1", "");
      const narrow = GUARD.replace("attributes: true, attributeOldValue: true", `attributeFilter: ["data-content-editable-void"], attributeOldValue: true`);
      expect(narrow).not.toBe(GUARD);
      // One block: a second one would put the end of the pause off by itself.
      const block = `<div data-content-editable-root="true"><div class="notion-selectable notion-text-block"><div id="body" class="content-editable-leaf-rtl" contenteditable="false">A single paragraph</div></div></div>`;
      await page.run(`(async () => { document.body.innerHTML = ${JSON.stringify(block)}; ${narrow} ${SETTLE}${SETTLE} })()`);
      expect(await text("#body")).toBe("번역:A single paragraph");
      expect(await page.run<number>(`document.querySelectorAll("[data-content-editable-void]").length`)).toBe(1);
      await leave();
      expect(await text("#body")).toBe("A single paragraph");
      expect(await page.run<number>(`document.querySelectorAll("[data-content-editable-void]").length`)).toBe(0);
      expect(await page.run<number>(LEFT)).toBe(0);
    });
  }

  test("a mark of the page's own around an error stays", async () => {
    page = await openPage("https://example.notion.site/Page-1", "");
    await guarded(PUBLIC);
    await page.run(`document.querySelector("[data-content-editable-root]").setAttribute("data-content-editable-error", "true")`);
    await page.press("원문 보기");
    expect(await page.run<string | null>(`document.querySelector("[data-content-editable-root]").getAttribute("data-content-editable-error")`)).toBe("true");
    expect(await page.run<number>(`document.querySelectorAll("[data-content-editable-void]").length`)).toBe(0);
  });

  const SIDEBAR = `<div class="notion-sidebar-container"></div>`;

  test("a public page is one also with a sidebar", async () => {
    page = await openPage("https://example.notion.site/Page-1", "");
    await guarded(SIDEBAR + PUBLIC);
    await wait(900);
    expect(await text("#title")).toBe("번역:Made-up handbook title");
    expect(await text("#body")).toBe("번역:A paragraph with 번역:a link inside");
  });

  for (const [name, url, html] of [
    ["a workspace whose sidebar is not there", "https://www.notion.so/Page-1", PUBLIC],
    ["the app whose sidebar is not there", "https://app.notion.com/p/1", PUBLIC],
    ["a page of a site that can be edited", "https://example.notion.site/Page-1", `${PUBLIC}<div contenteditable="true">A comment of mine</div>`],
  ] as const) {
    test(`${name} never gets a void, where typing would be lost`, async () => {
      page = await openPage(url, "");
      await guarded(html);
      await wait(700);
      expect(await page.run<number>("voids")).toBe(0);
    });
  }

  test("a text the page puts back is not translated again and again", async () => {
    page = await openPage("https://www.notion.so/Page-1", "");
    await guarded(SIDEBAR + PUBLIC);
    await page.run(`(() => { window.writes = 0; new MutationObserver((records) => (writes += records.length)).observe(document.querySelector("main"), { subtree: true, characterData: true, attributes: true }); })()`);
    // Several sweeps.
    await wait(1500);
    expect(await page.run<number>("writes")).toBe(0);
    expect(await text("#body")).toBe("A paragraph with a link inside");
    expect(await page.buttons()).toEqual([]);
  });

  /** Does something right after a translation is written, when the page has just put the original back. */
  const meanwhile = (action: string, on = "body") => page.run(`(async () => { document.body.innerHTML = ${JSON.stringify(PUBLIC)}; ${GUARD}
    let once = false; new MutationObserver(() => { if (once) return; once = true; ${action} }).observe(${on}, { subtree: true, characterData: true }); ${SETTLE} })()`);

  for (const [name, edit] of [["the document", `document.querySelector("[data-content-editable-root]").contentEditable = "true"`], ["the whole page", `document.designMode = "on"`]] as const) {
    test(`nor is it written again where ${name} was made an editor in between`, async () => {
      page = await openPage("https://example.notion.site/Page-1", "");
      await meanwhile(`${edit}; queueMicrotask(() => queueMicrotask(() => (window.seen = body.outerHTML)))`);
      expect(await page.run<string>("seen")).not.toMatch(/번역|social-translator|void/);
      expect(await page.run<string>("body.outerHTML")).not.toMatch(/번역|social-translator|void/);
    });
  }

  test("or where the original is lent to a click", async () => {
    page = await openPage("https://example.notion.site/Page-1", "");
    // Two microtasks later whatever was still to be written has been, and the next frame is not there yet.
    await meanwhile(`link.addEventListener("click", (event) => event.preventDefault()); link.click(); queueMicrotask(() => queueMicrotask(() => (window.lent = link.textContent)))`, "link");
    expect(await page.run<string>("lent")).toBe("The next page here");
    await wait(900);
    expect(await text("#link")).toBe("번역:The next page here");
  });

  test("in a workspace nothing is written where the caret is, which would be saved", async () => {
    page = await openPage("https://www.notion.so/Page-1", "");
    await guarded(`<div class="notion-sidebar-container"></div>${PUBLIC}`);
    await page.run(`(async () => { getSelection().collapse(body.firstChild, 3); document.body.append(document.createElement("i")); ${SETTLE}${SETTLE}${SETTLE} })()`);
    expect(await page.run<string[]>("typed")).toEqual([]);
    expect(await text("#body")).toBe("A paragraph with a link inside");
    expect(await page.run<number>(`document.querySelectorAll("[data-content-editable-void]").length`)).toBe(0);
  });

  test("nor where a selection ends", async () => {
    page = await openPage("https://www.notion.so/Page-1", "");
    await page.run(`(async () => { document.body.innerHTML = ${JSON.stringify(`<p id="outside">2026</p>${PUBLIC}`)}; getSelection().setBaseAndExtent(outside.firstChild, 0, body.firstChild, 3); ${SETTLE}${SETTLE} })()`);
    expect(await text("#title")).toBe("번역:Made-up handbook title");
    expect(await text("#body")).toBe("A paragraph with a link inside");
  });

  test("links to further pages keep their names where only the title can be edited", async () => {
    const title = `<h1 id="title" class="content-editable-leaf-rtl" contenteditable="false">`;
    expect(PUBLIC).toContain(title);
    page = await openPage("https://www.notion.so/Page-1", PUBLIC.replace(title, title.replace("false", "true")));
    expect(await page.sent()).not.toContain("The next page here");
    expect(await text("#link")).toBe("The next page here");
    page.close();
    // Its title can also turn into an editor later, or come later.
    for (const edit of [`title.contentEditable = "true"`, `title.outerHTML = '<h1 id="title" contenteditable="true">A title of my own</h1>'`]) {
      page = await openPage("https://www.notion.so/Page-1", PUBLIC);
      expect(await text("#link")).toBe("번역:The next page here");
      await page.run(`(async () => { ${edit}; ${SETTLE} })()`);
      expect(await text("#link")).toBe("The next page here");
      page.close();
    }
  });

  test("the sidebar and the way to a page keep their names", async () => {
    page = await openPage(
      "https://www.notion.so/Page-0123456789abcdef0123456789abcdef",
      `<nav class="notion-sidebar"><div class="notion-outliner-private"><div class="notion-selectable notion-page-block"><a role="link" href="/Secret-0123456789abcdef0123456789abcdee"><div class="notranslate">A secret plan of mine</div></a></div></div></nav>${TOP}`,
    );
    expect(await page.sent()).toEqual([]);
  });
});

test("Tencent Docs keeps the panel", async () => {
  page = await openPage("https://docs.qq.com/aio/p/1", `<div contenteditable="false" data-content-editable-leaf="true">示例智能文档的标题</div>`);
  expect(await page.panel()).toEqual(["번역:示例智能文档的标题"]);
  expect(await page.run<boolean>("document.body.innerHTML === initialHtml")).toBe(true);
});

describe("Mail.ru's front page, whose classes end in a hash", () => {
  const PORTAL = `<div class="News_news__7e0cf60c"><div><div class="NewsItem_newsItem__5f8e3137"><a class="NewsItem_newsItem__link__5f8e3137"><div class="NewsItem_newsItem__textWrapper__5f8e3137"><div class="NewsItem_newsItem__title__5f8e3137">Вымышленная главная новость, заголовок которой длиннее пятидесяти знаков</div><span class="NewsItem_newsItem__desc__5f8e3137">Вымышленное описание этой новости, тоже достаточно длинное для проверки</span></div></a></div></div></div>
    <a class="Horoscope_horoscope__5de87d1a"><div class="Horoscope_horoscope__content__5de87d1a"><div class="Horoscope_horoscope__title__5de87d1a">Гороскоп</div><div class="Horoscope_horoscope__subtitle__5de87d1a">Выдуманное предсказание на сегодня, написанное только для этой проверки</div></div></a>
    <a class="Cloud_cloud__ac41d26a"><div class="Cloud_cloud__content__ac41d26a"><div class="Cloud_cloud__title__ac41d26a">Облако</div><div class="Cloud_cloud__subtitle__ac41d26a">Место для файлов</div></div></a>
    <div class="WidgetsLine_widgetsLine__d537864d"><div class="Today_today__b75be10b">вторник, 2 января</div><a class="Tv_tv__24aaa391"><span class="Tv_tv__title__24aaa391">Телепрограмма</span></a></div>
    <a class="tgb__link tgb_border"><div class="tgb__body"><div class="tgb__title">Вымышленное объявление для проверки баннера, длиннее пятидесяти знаков</div><div class="tgb__desc has_disclaimer">Описание объявления</div></div></a>
    <div class="trg-b-close-block-wrapper"><div class="trg-b-option-wrapper trg-b-scrollbar first-page"><div class="trg-b-option-base hide-adv">Скрыть объявление</div><div class="trg-b-option-base about-adv">О рекламодателе</div><div class="trg-b-option-base copy-id"><span class="copy-id-text">Скопировать код</span><i class="trg-b-list-id">abcd-1234-efgh-5</i></div></div></div>`;
  const SENT = [
    "Вымышленная главная новость, заголовок которой длиннее пятидесяти знаков", "Вымышленное описание этой новости, тоже достаточно длинное для проверки", "Гороскоп",
    "Выдуманное предсказание на сегодня, написанное только для этой проверки", "Облако", "Место для файлов", "вторник, 2 января", "Телепрограмма",
    "Вымышленное объявление для проверки баннера, длиннее пятидесяти знаков", "Описание объявления",
  ];

  test("headlines and cards are translated, also with menus off, but not what an ad offers to do", async () => {
    for (const menus of [true, false]) {
      page = await openPage("https://mail.ru/", PORTAL, { settings: { kinds: { menus } } });
      expect(all(await page.sent())).toEqual(all(SENT));
      await page.press("원문 보기");
      expect(await leftovers()).toEqual([]);
      page.close();
    }
  });
});

describe("goods on Taobao", () => {
  const card = (title: string) => `<div class="tb-pick-content-item"><a class="item-link" href="//item.taobao.com/item.htm?id=1"><div class="info-wrapper double-line"><div class="info-wrapper-title"><span class="info-wrapper-title-text">${title}</span></div></div><div class="price-wrapper"><span class="price-unit">¥</span><span class="price-value">45</span></div></a></div>`;
  const GOODS = [
    "2026新款 304不锈钢保温杯 500ml 大容量便携水杯", "A12 无线蓝牙耳机 5.3 降噪运动款", "儿童轨道车玩具5号电池款男孩礼物", "家用路由器大户型3室2厅穿墙王", "赛道遥控车双人4座儿童可坐", "公路自行车2号色变速", "路亚竿2号线轮套装",
    "街舞练功服女1号色", "花园浇水软管4号接头", "道具剑模型5号手办", "管道疏通器3号弹簧", "电路板维修3号焊锡", "床单 180*200cm 纯棉四件套", "收纳箱 30*200*150mm 加厚", "充电方式：Type-C 快充台灯", "连接方式：蓝牙5.3 无线键盘", "适用手机：苹果15磁吸支架",
  ];
  const cut = (line: string) => splitSecrets(line, valuePatterns(false)).filter(({ secret, text }) => secret && text).map(({ text }) => text).join("|");

  test("a model, a size or a capacity in a name is no personal value", () => {
    expect(GOODS.map((name) => [name, cut(name)])).toEqual(GOODS.map((name) => [name, ""]));
  });

  test("real values are still kept", () => {
    const whole = [
      "浙江省杭州市西湖区文三路1号示例小区2栋301室", "文三路1号", "示例大道88号", "人民路12号3单元401室", "幸福小区5栋2单元301室", "沿江公路12号", "示例大厦3座501室", "中关村大街1号", "学府花园3号", "李家村12号", "弄堂路3弄5号", "轨道街5号",
      "小区3号楼2单元", "广东省示例市轨道路5号电池厂宿舍", "示例路5号电池厂宿舍", "138****1234", "13800001234", "6222 0000 1111 2222", "9876543210123",
    ];
    expect(whole.map(cut)).toEqual(whole);
    for (const [line, value] of [["建设银行*1234", "1234"], ["6222*1234", "1234"], ["尾号 1234", "1234"], ["联系方式：wx某某", "wx某某"], ["方式：wx某某", "wx某某"], ["手机：某某1234", "某某1234"], ["支付方式：某某银行", "某某银行"], ["订单号：9876543210123", "9876543210123"], ["您的验证码 884213", "884213"], ["密钥：abc123def", "abc123def"]] as const) expect([line, cut(line)]).toEqual([line, value]);
  });

  test("whoever is behind a label without a colon is kept back", async () => {
    page = await openPage(
      "https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm",
      `<table><tr><th>联系方式</th><td>示例用户甲</td></tr></table><table><tr><th>联系方式</th><th>商品</th></tr><tr><td>示例用户乙</td><td>示例保温杯</td></tr></table>
        <div><span>联系方式</span><span>示例用户丙</span></div><div><span>联系方式：</span><span>示例用户丁</span></div><div><span>充电方式</span><span>磁吸底座快充</span></div>`,
    );
    const sent = await page.sent();
    expect(sent.filter((each) => each.includes("示例用户"))).toEqual([]);
    for (const each of ["联系方式", "示例保温杯", "充电方式", "磁吸底座快充"]) expect(sent).toContain(each);
  });

  test("in every card of the front page, also in a grid named so", async () => {
    page = await openPage("https://www.taobao.com/", `<div class="gridCard--a1b2">${card(GOODS[0]!)}</div>${GOODS.slice(1).map(card).join("")}`);
    expect(all(await page.sent())).toEqual(all(GOODS));
  });

  test("banners, entries, tabs and the invitation to log in", async () => {
    page = await openPage(
      "https://www.taobao.com/",
      `<a class="home-ad-banner-item"><div class="home-ad-banner-item-content-container"><div class="home-ad-banner-item-title-top">示例补贴</div><div class="home-ad-banner-item-title-middle">示例大促会场</div><div class="home-ad-banner-item-subtitle">示例说明，先到先得</div></div></a>
        <a class="business-entry-title-card-top"><div class="business-entry-title-card-top-title">示例频道入口</div></a><div class="member-logout J_UserMemberLogout"><div class="login-guide-title">登录后更精彩示例</div><div class="login-guide-desc">查看示例优惠和更多内容</div></div>
        <div class="smallTabList"><div class="smallTabWrapper"><div class="smallTabTitle">示例好物</div></div></div>`,
      { settings: { kinds: { menus: true } } },
    );
    expect(all(await page.sent())).toEqual(all(["示例补贴", "示例大促会场", "示例说明，先到先得", "示例频道入口", "登录后更精彩示例", "查看示例优惠和更多内容", "示例好物"]));
  });

  const load = (titles: string[]) => page.run(`(async () => { feed.insertAdjacentHTML("beforeend", ${JSON.stringify(titles.map(card).join(""))}); ${SETTLE}${SETTLE} })()`);
  const shown = () => page.run<string[]>(`[...document.querySelectorAll(".info-wrapper-title")].map((el) => el.textContent)`);
  const translated = (titles: string[]) => titles.map((title) => `번역:${title}`);

  test("cards that load later are translated by themselves", async () => {
    page = await openPage("https://www.taobao.com/", `<div id="feed">${card(GOODS[0]!)}</div>`);
    await load(GOODS.slice(1, 4));
    expect(await shown()).toEqual(translated(GOODS.slice(0, 4)));
    await load(GOODS.slice(4, 8));
    expect(await shown()).toEqual(translated(GOODS.slice(0, 8)));
  });

  test("or all of them with the next press", async () => {
    page = await openPage("https://www.taobao.com/", `<div id="feed">${card(GOODS[0]!)}</div>`, manual);
    await page.press("번역 보기");
    await load(GOODS.slice(1, 6));
    expect(await shown()).toEqual([...translated(GOODS.slice(0, 1)), ...GOODS.slice(1, 6)]);
    await page.press("번역 보기");
    expect(await shown()).toEqual(translated(GOODS.slice(0, 6)));
  });
});

describe("the name on top of a VK profile", () => {
  const PROFILE = `<div data-testid="profile-info"><span id="owner_page_name" data-testid="profile-owner-name">Alice<div><div>Sample</div></div></span></div><div data-testid="profile-full-info"><span id="info">Вымышленное описание</span></div>
    <div class="copy_post_header"><h6 class="CopyPost__author"><a class="CopyPost__authorLink" href="/made_up_club">Вымышленное сообщество</a></h6></div><div data-testid="showmoretext-in"><div>Это вымышленная запись для проверки</div></div>`;
  const NAMES = ["Alice", "Sample", "Вымышленное сообщество"];

  test("a language model gets it apart from the labels, and its answer is not kept for the whole site", async () => {
    page = await openPage("https://vk.com/id1000001", `<nav><a href="/feed">Новости дня</a><a href="/video">Все видео</a></nav>${PROFILE}`, { settings: { preferredProvider: "openai-compatible", kinds: { names: true, menus: true } } });
    expect(await text("#owner_page_name")).toBe("번역:Alice번역:Sample");
    const requests = await page.run<string[][]>("requests.map(({ texts }) => texts)");
    const withName = requests.filter((texts) => texts.includes("Alice"));
    expect(withName.length).toBe(1);
    expect(withName.flat()).not.toContain("Новости дня");
    // Until the answers are stored.
    await wait(1800);
    const siteWide = (await page.run<string[]>("Object.keys(localStore.translations)")).filter((key) => key.includes("\u0003"));
    expect(siteWide.join()).toContain("Новости дня");
    expect(siteWide.join()).not.toMatch(/Alice|Sample/);
  });

  for (const url of ["https://vk.ru/made_up_person", "https://vk.com/id1000001", "https://vk.com/feed"]) {
    test(`${url}: hangs on the setting for names`, async () => {
      page = await openPage(url, PROFILE);
      expect((await page.sent()).filter((each) => NAMES.includes(each))).toEqual([]);
      expect(await page.sent()).toContain("Это вымышленная запись для проверки");
      expect(await text("#owner_page_name")).toBe("AliceSample");
      await change({ kinds: { names: true } });
      expect(await text("#owner_page_name")).toBe("번역:Alice번역:Sample");
      expect(await text(".CopyPost__authorLink")).toBe("번역:Вымышленное сообщество");
      await change({ kinds: { names: false } });
      expect(await text("#owner_page_name")).toBe("AliceSample");
      expect(await text(".CopyPost__authorLink")).toBe("Вымышленное сообщество");
    });
  }
});

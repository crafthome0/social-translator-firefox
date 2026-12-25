import { afterEach, describe, expect, test } from "bun:test";
import { SITE_ADAPTERS } from "./platforms/sites";
import { openPage, SETTLE, type Page } from "./testing/browser";
import { FIXTURES } from "./testing/fixtures";

let page: Page;
afterEach(() => page?.close());

const PUBLIC = "https://www.toutiao.com/article/1/";
const post = (inner: string) => `<div class="article-content"><h1 id="post">${inner}</h1></div>`;

/** Every kind of place a user types, holding a draft. */
const EDITORS = `<div id="editors">
  <div contenteditable="true"><p class="content">草稿内容一</p></div>
  <div contenteditable=""><span contenteditable="false">草稿内容二</span></div>
  <div contenteditable="plaintext-only">草稿内容三</div>
  <div role="textbox">草稿内容四</div>
  <div data-slate-editor="true">草稿内容五</div>
  <div class="ProseMirror">草稿内容六</div>
  <textarea>草稿内容七</textarea>
  <input value="草稿内容八"><input type="password" value="密码内容">
  <input autocomplete="one-time-code" value="验证码内容">
</div>`;

/** What people put inside a post: a mention, an emoji, formatting, a link, a line break. */
const RICH = `<a class="mention" href="/u/1">@某人</a><img class="emoji" alt="[笑]" src="data:,"><b>重点<i>内容</i></b><a class="link" href="/t/2">链接文字</a><br><!--v-if-->第二行`;

/** Discord and X keep the button they always had on a post. */
const inPageButton = (id: string) => id === "discord" || id === "x";
const overlaid = (url: string) =>
  SITE_ADAPTERS.find((site) => site.matches(new URL(url)))?.display === "overlay";
/** Telegram gets a block of ours below each message, and nothing else. */
const hasBlocks = (url: string) => SITE_ADAPTERS.find((site) => site.matches(new URL(url)))?.display === "below";
const OUR_BLOCK = /^added (DIV<div data-social-translator-below|STYLE<style>|P<p |#text)/;
/** Structural changes to the page, other than that button. */
const structure = async () =>
  (await page.run<string[]>("changes()")).filter((change) => !/^added (BUTTON<button [^>]*data-social-translator-toggle|#text)/.test(change));

describe("fixed HTML per site", () => {
  for (const { id, url, html, sent, evidence } of FIXTURES) {
    test(`${id} (${evidence}) ${url}`, async () => {
      page = await openPage(url, html);
      expect((await page.sent()).sort()).toEqual([...sent].sort());
      const shown = overlaid(url)
        ? await page.panel()
        : await page.run<string[]>(`readTree().filter(({ node }) => node.nodeType === 3).map(({ text }) => text)`);
      for (const text of sent) expect(shown.join("|")).toContain(`번역:${text}`);
      if (!overlaid(url)) expect(await page.panel()).toEqual([]);
    });

    test(`${id} keeps its HTML, and gets it back exactly: ${url}`, async () => {
      const before = html.slice(0, html.indexOf(sent[0]!));
      // Card titles are links already, and HTML has no links inside links.
      const inLink = before.lastIndexOf("<a ") > before.lastIndexOf("</a>");
      const rich = inLink ? RICH.replace(/<(\/?)a\b/g, "<$1span") : RICH;
      page = await openPage(url, html.replace(sent[0]!, sent[0]! + rich));
      expect((await page.sent()).length).toBeGreaterThan(sent.length);

      // Translated: the same nodes in the same places, only text and our marks differ.
      if (overlaid(url)) expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
      else if (hasBlocks(url)) {
        expect((await page.run<string[]>("changes()")).filter((change) => !OUR_BLOCK.test(change))).toEqual([]);
        // Not one of the page's own nodes moved or reads differently.
        expect(await page.run<boolean>(`((now) => initialTree.every(({ node, parent, text }) => { const entry = now.find((each) => each.node === node); return entry?.parent === parent && entry.text === text; }))(readTree())`)).toBe(true);
      } else expect(await structure()).toEqual([]);
      expect(await page.run<string[]>(`readTree().filter(({ node }) => node.nodeType === 3 && node.data.includes("某人") && !node.getRootNode().host?.hasAttribute("data-social-translator-below")).map(({ text }) => text)`)).toEqual(["@某人"]);
      const links = await page.run<number>(`(() => {
        const inside = initialTree.map(({ node }) => node).filter((node) => node.matches?.(".mention, .emoji, .link, b, i"));
        inside.forEach((node) => node.click());
        return inside.every((node) => clicked.includes(node)) ? inside.length : -1;
      })()`);
      // The five of RICH, plus any the site's own markup has; -1 if a single click was lost.
      expect(links).toBeGreaterThanOrEqual(5);

      // The user's own way back to the original.
      if (inPageButton(id)) {
        await page.run(`[...document.querySelectorAll("[data-social-translator-toggle]")].forEach((button) => button.click())`);
        expect(await page.run<string>("document.body.textContent")).not.toContain("번역:");
      } else {
        await page.press("원문 보기");
        expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
        await page.press("번역 보기");
        expect(await page.buttons()).toEqual(["원문 보기"]);
      }

      // Switched off: not a node, attribute or character left over.
      await page.run("changeSettings({ enabled: false })");
      expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
      expect(await page.run<boolean>(`!document.getElementById("social-translator-layer")`)).toBe(true);
    });
  }
});

describe("getting the original back", () => {
  test("after the site re-rendered part of a translated post", async () => {
    page = await openPage(PUBLIC, post(`珍贵画面<b id="part">第二部分</b>`));
    await page.run(`(async () => { part.replaceChildren("新的部分"); ${SETTLE} })()`);
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面번역:新的部分");
    expect((await page.sent()).filter((text) => text.includes("번역:"))).toEqual([]);
    await page.run("changeSettings({ enabled: false })");
    expect(await page.run<string>("post.outerHTML")).toBe(`<h1 id="post">珍贵画面<b id="part">新的部分</b></h1>`);
  });

  test("while a reply is still on its way", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { replyDelay: 600 });
    await page.run(`(async () => { changeSettings({ enabled: false }); ${SETTLE}${SETTLE} })()`);
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
  });

  test("when the text is hidden by then", async () => {
    page = await openPage(PUBLIC, `<div id="tab">${post("珍贵画面")}</div>`);
    await page.run(`tab.hidden = true, changeSettings({ enabled: false }), tab.hidden = false`);
    expect(await page.run<string>("post.outerHTML")).toBe(`<h1 id="post">珍贵画面</h1>`);
  });

  test("on X, with the caption under a hashtag search", async () => {
    page = await openPage(
      "https://x.com/search",
      `<div><div style="border-radius:9999px"><input data-testid="SearchBox_Search_Input" value="#架空の話題です"></div></div>`,
    );
    expect(await page.sent()).toEqual(["架空の話題です"]);
    await page.run("changeSettings({ enabled: false })");
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
  });

  test("Discord's one button switches a whole message back and forth, also after a re-render", async () => {
    const { url, html } = FIXTURES.find(({ id }) => id === "discord")!;
    page = await openPage(url, html);
    const message = `document.getElementById("chat-messages-1-2")`;
    const toggle = `${message}.querySelector("[data-social-translator-toggle]").click()`;
    const translated = () => page.run<number>(`${message}.textContent.split("번역:").length - 1`);
    expect(await page.run<number>(`${message}.querySelectorAll("[data-social-translator-toggle]").length`)).toBe(1);
    await page.run(`(async () => { document.querySelector("#message-content-2 span").replaceChildren("大家晚上好"); ${SETTLE} })()`);
    expect(await translated()).toBe(4);
    await page.run(toggle);
    expect(await translated()).toBe(0);
    await page.run(toggle);
    expect(await translated()).toBe(4);
  });
});

describe("editors are never written to or read", () => {
  // The editors go inside each site's own content element, where its selectors reach.
  for (const { id, url, html } of FIXTURES) {
    test(`${id} ${url}`, async () => {
      page = await openPage(url, html);
      const before = await page.run<string>(`(async () => {
        const site = ${JSON.stringify(html)};
        const holder = document.createElement("div");
        holder.setHTMLUnsafe(site + ${JSON.stringify(EDITORS)});
        document.body.append(holder);
        const target = [...holder.querySelectorAll("p, h1, pre, .message, .text-content, .message-content, .wall_reply_text, [data-testid], [data-feed-ad-click-refer], .title")]
          .find((el) => !el.closest("#editors")) ?? holder;
        target.append(holder.querySelector("#editors"));
        window.editors = document.getElementById("editors");
        const before = editors.outerHTML;
        ${SETTLE}
        return before;
      })()`);
      expect(await page.run<string>("editors.outerHTML")).toBe(before);
      expect((await page.sent()).filter((text) => /草稿|密码|验证码/.test(text))).toEqual([]);
    });
  }

  test("Discord's message box", async () => {
    page = await openPage(
      "https://discord.com/channels/1/2",
      `<ol data-list-id="chat-messages"><li id="chat-messages-1-2"><div id="message-content-2">你好朋友们</div>
        <div class="channelTextArea"><div role="textbox" data-slate-editor="true" contenteditable="true"><span>草稿内容</span></div></div></li></ol>
        <div role="dialog"><div contenteditable="true"><span>草稿内容</span></div></div>`,
    );
    expect(await page.sent()).toEqual(["你好朋友们"]);
    expect(await page.run<string>(`[...document.querySelectorAll("[contenteditable]")].map((e) => e.textContent).join()`)).toBe("草稿内容,草稿内容");
  });
});

describe("text that turns into an editor", () => {
  test("gets its original back before the user can type", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"));
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
    // One microtask turn, i.e. earlier than any input event.
    expect(await page.run<string>(`(async () => { post.contentEditable = "true"; await null; return post.outerHTML; })()`)).toBe(
      `<h1 id="post" contenteditable="true">珍贵画面</h1>`,
    );
    expect(await page.run<string>(`(async () => { ${SETTLE} return post.textContent; })()`)).toBe("珍贵画面");
    // Translated again once the user is done.
    expect(await page.run<string>(`(async () => { post.contentEditable = "false"; ${SETTLE} return post.textContent; })()`)).toBe("번역:珍贵画面");
  });

  test("a late reply does not land in it", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { replyDelay: 600 });
    expect(await page.run<string>(`(async () => { post.contentEditable = "true"; ${SETTLE}${SETTLE} return post.outerHTML; })()`)).toBe(
      `<h1 id="post" contenteditable="true">珍贵画面</h1>`,
    );
  });

  test("turning the site off keeps what the page wrote since", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"));
    expect(
      await page.run<string>(`(() => { post.firstChild.data = "新的内容"; changeSettings({ enabled: false }); return post.textContent; })()`),
    ).toBe("新的内容");
  });
});

describe("editable documents", () => {
  const url = "https://app.notion.com/p/1";
  const doc = `<div data-content-editable-root="true" contenteditable="true">
    <div id="a" data-content-editable-leaf="true" contenteditable="true">第一段文字</div>
    <div id="b" data-content-editable-leaf="true" contenteditable="true">第二段文字</div></div>`;

  test("show translations in the panel and stay byte-identical", async () => {
    page = await openPage(url, doc);
    expect(await page.panel()).toEqual(["번역:第一段文字", "번역:第二段文字"]);
    expect(await page.run<boolean>("document.body.innerHTML === initialHtml")).toBe(true);
    expect(await page.run<boolean>(`document.body.contains(document.getElementById("social-translator-layer"))`)).toBe(false);
  });

  test("do not send the block being typed until the caret leaves", async () => {
    page = await openPage(url, doc);
    await page.run(`(async () => { getSelection().collapse(a.firstChild, 1); a.firstChild.data = "正在输入"; document.body.append(document.createElement("i")); ${SETTLE} })()`);
    expect(await page.sent()).not.toContain("正在输入");
    await page.run(`(async () => { getSelection().collapse(b.firstChild, 1); document.body.append(document.createElement("i")); ${SETTLE} })()`);
    expect(await page.sent()).toContain("正在输入");
  });

  test("send only what is on screen", async () => {
    page = await openPage(url, doc.replace(`<div id="b"`, `<div style="height:3000px"></div><div id="b"`));
    expect(await page.sent()).toEqual(["第一段文字"]);
    await page.run(`(async () => { b.scrollIntoView(); ${SETTLE} })()`);
    expect(await page.panel()).toEqual(["번역:第二段文字"]);
  });

  test("panel goes away when the site is turned off", async () => {
    page = await openPage(url, doc);
    await page.run("changeSettings({ enabled: false })");
    expect(await page.panel()).toEqual([]);
  });
});

/** The fixture's page again with other words, as a feed or a next screen would bring. */
const again = (html: string, sent: string[], mark: string) =>
  sent.reduce((page, text) => page.replace(text, text + mark), html).replace(/(chat-messages-1-|message-content-)/g, `$1${mark.length}0`);
const all = (texts: string[]) => [...texts].sort();
/** Discord and X have one list, so a new post joins it; elsewhere it goes at the end. */
const append = (html: string) =>
  `(() => {
    const item = document.createElement("div");
    item.setHTMLUnsafe(${JSON.stringify(html)});
    const list = '[data-list-id="chat-messages"], [data-testid="primaryColumn"]';
    const fresh = item.querySelector(list);
    if (fresh) document.querySelector(list).append(...fresh.childNodes);
    else document.body.append(item);
    document.documentElement.scrollTop = 1e6;
  })()`;
const settle = () => page.run(`(async () => { ${SETTLE} })()`);
/** Outlasts the periodic sweep, which is what catches changes with no DOM event. */
const sweep = () => page.run(`new Promise((done) => setTimeout(done, 900))`);

describe("auto mode leaves nothing to press", () => {
  for (const { id, url, html, sent } of FIXTURES) {
    test(`${id}: new, expanded and next-screen text ${url}`, async () => {
      page = await openPage(url, html);
      const seen = [...sent];
      expect(all(await page.sent())).toEqual(all(seen));

      await page.run(append(again(html, sent, "新")));
      await settle();
      seen.push(...sent.map((text) => text + "新"));
      expect(all(await page.sent())).toEqual(all(seen));

      // "Show more" that grows the very same text node, which fires no childList event.
      const grown = `${sent[0]}还有更多`;
      await page.run(`(() => {
        const { node } = initialTree.find(({ node, text }) => node.nodeType === 3 && text.includes(${JSON.stringify(sent[0])}));
        node.data = ${JSON.stringify(grown)};
        document.documentElement.scrollTop = 0;
      })()`);
      await sweep();
      expect(await page.sent()).toContain(grown);

      // Another screen of the same single-page app.
      await page.run(`(() => {
        fakeLocation.href = new URL("?next", fakeLocation.href).href;
        document.body.setHTMLUnsafe(${JSON.stringify(again(html, sent, "下一页"))});
      })()`);
      await sweep();
      expect(await page.sent()).toEqual(expect.arrayContaining(sent.map((text) => text + "下一页")));
      expect(await page.buttons()).not.toContain("번역 보기");
    }, 15_000);
  }

  test("text expanded while its translation was on the way", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { replyDelay: 600, realSweep: true });
    await page.run(`post.firstChild.data = "珍贵画面，全文在此"`);
    await sweep();
    // The late reply is for the short text, so the long one is still there.
    expect(await page.run<string>("post.textContent")).toBe("珍贵画面，全文在此");
    await page.run(`new Promise((done) => setTimeout(done, 3600))`);
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面，全文在此");
    await page.run("changeSettings({ enabled: false })");
    expect(await page.run<string>("post.textContent")).toBe("珍贵画面，全文在此");
  }, 15_000);

  test("a failure is retried by itself, less and less often", async () => {
    page = await openPage(PUBLIC, "");
    const after = (ms: number) =>
      page.run(`(async () => { Date.now = ((now) => () => now + ${ms})(Date.now()); document.body.append(document.createElement("i")); ${SETTLE} })()`);
    await page.run(`window.failing = true, ${append(post("珍贵画面"))}`);
    await settle();
    await after(1000);
    expect(await page.sent()).toHaveLength(1);
    await after(5000);
    expect(await page.sent()).toHaveLength(2);
    await after(6000);
    expect(await page.sent()).toHaveLength(2);
    await page.run("window.failing = false");
    await after(5000);
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
  });

  test("fixing the engine's settings retries at once", async () => {
    page = await openPage(PUBLIC, "");
    await page.run(`window.failing = true, ${append(post("珍贵画面"))}`);
    await settle();
    await page.run(`window.failing = false, changeSettings({ openaiModel: "other" })`);
    await settle();
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
  });

  test("Discord entered from its login page", async () => {
    page = await openPage("https://discord.com/login", `<ol><li id="chat-messages-1-2"><div id="message-content-2">你好朋友们</div></li></ol>`);
    expect(await page.sent()).toEqual([]);
    await page.run(`fakeLocation.href = "https://discord.com/channels/1/2"`);
    await page.run(`new Promise((done) => setTimeout(done, 3800))`);
    expect(await page.sent()).toEqual(["你好朋友们"]);
  }, 15_000);

  test("asking for the original lasts until the next screen", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"));
    await page.press("원문 보기");
    await page.run(append(post("第二条")));
    await settle();
    expect(await page.sent()).toEqual(["珍贵画面"]);
    expect(await page.buttons()).toEqual(["번역 보기"]);
    await page.run(`fakeLocation.href = "https://www.toutiao.com/article/2/"`);
    await page.run(append(post("第三条")));
    await settle();
    expect(all(await page.sent())).toEqual(all(["珍贵画面", "第二条", "第三条"]));
    expect(await page.buttons()).toEqual(["원문 보기"]);
  });

  test("sites and kinds the user turned off stay off", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { settings: { perSite: { toutiao: false } } });
    expect(await page.sent()).toEqual([]);
    page.close();
    page = await openPage(PUBLIC, post("珍贵画面"), { settings: { kinds: { posts: false } } });
    expect(await page.sent()).toEqual([]);
  });
});

describe("manual mode sends nothing until pressed", () => {
  const manual = { settings: { translateMode: "manual" } };

  for (const { id, url, html, sent } of FIXTURES) {
    test(`${id} ${url}`, async () => {
      page = await openPage(url, html, manual);
      await page.run(append(again(html, sent, "新")));
      await page.run(`document.documentElement.scrollTop = 0, fakeLocation.href = new URL("?next", fakeLocation.href).href`);
      await sweep();
      expect(await page.sent()).toEqual([]);
      expect(await page.buttons()).toEqual(["번역 보기"]);

      await page.press("번역 보기");
      const pressed = await page.sent();
      expect(pressed).toEqual(expect.arrayContaining(sent));

      await page.run(append(again(html, sent, "以后")));
      await sweep();
      expect(await page.sent()).toEqual(pressed);
    }, 15_000);
  }

  for (const url of [PUBLIC, "https://notion.so/1"]) {
    test(`a press covers what is on screen: ${url}`, async () => {
      const block = (id: string, text: string) =>
        `<div class="article-content"><h1 id="${id}" data-content-editable-leaf="true">${text}</h1></div>`;
      page = await openPage(url, block("top", "第一段文字") + `<div style="height:3000px"></div>` + block("far", "第二段文字"), manual);
      await page.press("번역 보기");
      expect(await page.sent()).toEqual(["第一段文字"]);
      await page.run("far.scrollIntoView()");
      await settle();
      expect(await page.sent()).toEqual(["第一段文字"]);
      await page.press("번역 보기");
      expect(await page.sent()).toEqual(["第一段文字", "第二段文字"]);
    });
  }

  test("a failure waits for the next press, which retries it", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), manual);
    await page.run("window.failing = true");
    await page.press("번역 보기");
    expect(await page.run<string>("post.outerHTML")).toBe(`<h1 id="post">珍贵画面</h1>`);
    await page.run("window.failing = false");
    await sweep();
    expect(await page.sent()).toHaveLength(1);
    await page.press("번역 보기");
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
  }, 15_000);

  // Its colour is left out: on a dark background it is lighter, to stay readable.
  test("the button looks like the one on a post", async () => {
    page = await openPage("https://discord.com/channels/1/2", `<ol><li id="chat-messages-1-2"><div id="message-content-2">你好朋友们</div></li></ol>`, manual);
    await page.press("번역 보기");
    const look = (button: string) =>
      page.run<string[]>(`(() => { const s = getComputedStyle(${button}); return [s.fontSize, s.lineHeight, s.backgroundColor, s.borderTopWidth, s.cursor]; })()`);
    expect(await look(`document.getElementById("social-translator-layer").shadowRoot.querySelector("button")`)).toEqual(
      await look(`document.querySelector("[data-social-translator-toggle]")`),
    );
  });
});

describe("switching mode on an open page", () => {
  for (const { id, url, html, sent } of FIXTURES) {
    test(`${id} ${url}`, async () => {
      page = await openPage(url, html, { settings: { translateMode: "manual" } });
      expect(await page.sent()).toEqual([]);
      await page.run(`changeSettings({ translateMode: "auto" })`);
      await settle();
      expect(all(await page.sent())).toEqual(all(sent));
      expect(await page.buttons()).not.toContain("번역 보기");

      // What was translated stays; what comes after waits.
      await page.run(`changeSettings({ translateMode: "manual" })`);
      await page.run(append(again(html, sent, "新")));
      await settle();
      expect(all(await page.sent())).toEqual(all(sent));
      expect(await page.buttons()).toContain("번역 보기");
    });
  }

  test("to auto also ends a page-wide original view", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { settings: { translateMode: "manual" } });
    await page.press("번역 보기");
    await page.press("원문 보기");
    await page.run(`changeSettings({ translateMode: "auto" })`);
    await settle();
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
  });

  test("the button is gone while the site is off", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), { settings: { translateMode: "manual" } });
    await page.run("changeSettings({ enabled: false })");
    expect(await page.buttons()).toEqual([]);
    await page.run("changeSettings({ enabled: true })");
    expect(await page.buttons()).toEqual(["번역 보기"]);
  });
});

test("addresses, account ids and codes are not sent", async () => {
  const kept = ["user@example.com", "https://a.cn/x", "@某人", "+86 138 0000 0000", "839201", "抖音号：abc123", "wxid_ab12"];
  page = await openPage(PUBLIC, post([...kept, "正文内容"].map((text) => `<span>${text}</span>`).join("") + "<address>北京市朝阳区</address>"));
  expect(await page.sent()).toEqual(["正文内容"]);
});

test("a tag keeps the # on both sides, as Weibo writes it", async () => {
  page = await openPage("https://weibo.com/", `<div class="_wbtext_1" id="tag"><a href="/t">#示例话题#</a> 今晚开播</div>`);
  expect(all(await page.sent())).toEqual(all(["示例话题", "今晚开播"]));
  expect(await page.run<string>("tag.textContent")).toBe("#번역:示例话题# 번역:今晚开播");
});

test("a page that never stops changing is still translated", async () => {
  page = await openPage(PUBLIC, "<i id=tick></i>");
  await page.run(`(async () => {
    setInterval(() => tick.replaceChildren(document.createElement("b")), 50);
    document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(post("珍贵画面"))});
    ${SETTLE}${SETTLE}
  })()`);
  expect(await page.sent()).toEqual(["珍贵画面"]);
});

test("each host has one adapter", () => {
  const at = (url: string) => SITE_ADAPTERS.filter((site) => site.matches(new URL(url))).map((site) => site.id);
  for (const { id, url } of FIXTURES) expect(at(url)).toEqual(inPageButton(id) ? [] : [id]);
  expect(at("https://evilnotion.site/")).toEqual([]);
  expect(at("https://docs.qq.com.evil.com/")).toEqual([]);
});

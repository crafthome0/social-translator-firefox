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

describe("fixed HTML per site", () => {
  for (const { id, url, html, sent, evidence } of FIXTURES) {
    test(`${id} (${evidence}) ${url}`, async () => {
      page = await openPage(url, html);
      expect((await page.sent()).sort()).toEqual([...sent].sort());

      const overlay = SITE_ADAPTERS.find((site) => site.matches(new URL(url)))?.display === "overlay";
      if (overlay) {
        expect(await page.run<boolean>("document.body.innerHTML === initialHtml")).toBe(true);
        const panel = (await page.panel())?.join("\n") ?? "";
        for (const text of sent) expect(panel).toContain(`번역:${text}`);
      } else {
        expect(await page.panel()).toBeNull();
        const shown = await page.run<string>(`(() => {
          const read = (root) => [...root.childNodes].map((node) =>
            node.nodeType === 3 ? node.data : (node.shadowRoot ? read(node.shadowRoot) : "") + read(node)).join("");
          return read(document.body);
        })()`);
        for (const text of sent) expect(shown).toContain(`번역:${text}`);
      }
    });
  }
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
    expect(await page.run<boolean>(`document.body.contains(document.getElementById("social-translator-panel"))`)).toBe(false);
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
    expect(await page.panel()).toBeNull();
  });
});

describe("translate only when pressed", () => {
  const press = `(async () => { document.getElementById("social-translator-press").shadowRoot.querySelector("button").click(); ${SETTLE} })()`;
  const manual = { settings: { translateMode: "manual" } };

  for (const url of [PUBLIC, "https://notion.so/1"]) {
    test(`sends nothing by itself, then only what is on screen: ${url}`, async () => {
      const block = (id: string, text: string) =>
        `<div class="article-content"><h1 id="${id}" data-content-editable-leaf="true">${text}</h1></div>`;
      page = await openPage(url, block("top", "第一段文字") + `<div style="height:3000px"></div>` + block("far", "第二段文字"), manual);
      await page.run(`(async () => { document.body.append(document.createElement("i")); ${SETTLE} })()`);
      expect(await page.sent()).toEqual([]);
      await page.run(press);
      expect(await page.sent()).toEqual(["第一段文字"]);
      await page.run(`(async () => { far.scrollIntoView(); ${SETTLE} })()`);
      expect(await page.sent()).toEqual(["第一段文字"]);
      await page.run(press);
      expect(await page.sent()).toEqual(["第一段文字", "第二段文字"]);
    });
  }

  test("pressing again retries a failure", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), manual);
    await page.run("window.failing = true");
    await page.run(press);
    expect(await page.run<string>("post.outerHTML")).toBe(`<h1 id="post">珍贵画面</h1>`);
    await page.run("window.failing = false");
    await page.run(press);
    expect(await page.run<string>("post.textContent")).toBe("번역:珍贵画面");
  });

  test("the button is there only in manual mode on an enabled site", async () => {
    page = await openPage(PUBLIC, post("珍贵画面"), manual);
    const shown = (patch: object) =>
      page.run<boolean>(`(changeSettings(${JSON.stringify(patch)}), !!document.getElementById("social-translator-press"))`);
    expect(await shown({})).toBe(true);
    expect(await shown({ enabled: false })).toBe(false);
    expect(await shown({ enabled: true })).toBe(true);
    expect(await shown({ translateMode: "auto" })).toBe(false);
  });
});

test("addresses, account ids and codes are not sent", async () => {
  const kept = ["user@example.com", "https://a.cn/x", "@某人", "+86 138 0000 0000", "839201", "抖音号：abc123", "wxid_ab12"];
  page = await openPage(PUBLIC, post([...kept, "正文内容"].map((text) => `<span>${text}</span>`).join("") + "<address>北京市朝阳区</address>"));
  expect(await page.sent()).toEqual(["正文内容"]);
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
  for (const { id, url } of FIXTURES) expect(at(url)).toEqual([id]);
  expect(at("https://evilnotion.site/")).toEqual([]);
  expect(at("https://docs.qq.com.evil.com/")).toEqual([]);
});

import { afterEach, describe, expect, test } from "bun:test";
import { SITE_ADAPTERS } from "./platforms/sites";
import { openPage, SETTLE, type Page } from "./testing/browser";

let page: Page;
afterEach(() => page?.close());

const REPO = "https://github.com/example-user/demo-tool";
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);

describe("GitHub", () => {
  test("code, diffs, file names, paths, branches and hashes are never sent, also with code blocks on", async () => {
    page = await openPage(
      `${REPO}/pull/2/files`,
      `<div class="markdown-body"><p>See <code>loadAll(x)</code> in src/content/index.ts and package.json, or the commit 0a1b2c3d4e at tester-one/other-tool now.</p><p>Read and/or write it.</p>
          <p><a href="https://github.com/facebook/demo">facebook/demo</a></p><p>Fixed in <a class="commit-link" href="/a/b/commit/abcdefa"><tt>abcdefa</tt></a> by <a class="user-mention" href="/tester">@tester</a></p><pre>run the thing</pre></div>
        <table class="diff-table"><tr><td class="blob-code blob-code-addition"><span class="blob-code-inner">return the answer</span></td></tr><tr class="inline-comments"><td><div class="markdown-body"><p>Please rename this one.</p></div></td></tr></table>
        <div class="react-code-text react-file-line">print the answer</div><div class="file-info"><a class="Link--primary" href="#diff-1">docs/read me.txt</a></div>
        <a class="prc-BranchName-BranchName-CM" href="/a/b/tree/x">fix the window</a><span class="commit-ref"><a href="/a/b">main line</a></span><div class="PRIVATE_TreeView-item-content-text"><span>docs folder</span></div>
        <label role="menuitem">.zig</label><a href="/example-user/demo-tool/commit/abcdefa">abcdefa</a><a href="/example-user/horizon">horizon</a><a href="/example-user">example</a><button>Viewed</button>`,
      { settings: { kinds: { codeBlocks: true } } },
    );
    expect(all(await page.sent())).toEqual(
      // A single word such as "See" says too little to be sent, on any site.
      all([", or the commit", "now.", "Read and/or write it.", "Fixed in", "Please rename this one.", "Viewed"]),
    );
    expect(await text(".markdown-body p")).toBe("See loadAll(x) in src/content/index.ts and package.json번역:, or the commit 0a1b2c3d4e at tester-one/other-tool 번역:now.");
    await page.run(`(async () => { changeSettings({ enabled: false }); ${SETTLE} })()`);
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
  });

  test("lists: titles and tabs are sent, languages, places and people are not", async () => {
    page = await openPage(
      `${REPO}/commits/main`,
      `<nav><a class="tabnav-tab" href="/example-user/demo-tool/pull/2/commits">
          Commits
          <span class="Counter">12</span></a></nav><span><a class="color-fg-default" href="/example-user/demo-tool/commit/0a1b2c3">Explain the made-up setup</a></span>
        <a href="/search?q=x+language%3APython&type=repositories">Python</a><span class="IssueLabel">area:docs</span><span class="IssueLabel">good first try</span>
        <button><span class="ReactionPopoverAnchor__B8"><span class="sr-only">Reacted by Somebody Made Up</span></span></button><button><tool-tip>someone liked this sample</tool-tip></button>
        <a href="#code-of-conduct"><span>Code of conduct</span></a><a href="/example-user/demo-tool?tab=readme-ov-file"><span>Readme</span></a>
        <header><span itemprop="location">Sample City</span></header>`,
    );
    expect(all(await page.sent())).toEqual(all(["Commits", "Explain the made-up setup", "good first try", "Code of conduct", "Readme"]));
  });

  test("quoting a comment takes its own words", async () => {
    page = await openPage(`${REPO}/issues/1`, `<div class="markdown-body"><p id="said">The sample window stays blank.</p></div><button role="menuitem" id="quote" class="js-comment-quote-reply">Quote reply</button><textarea id="reply"></textarea>`);
    expect(await text("#said")).toBe("번역:The sample window stays blank.");
    await page.run(`quote.addEventListener("click", () => (reply.value = "> " + said.textContent)), quote.click()`);
    expect(await page.run<string>("reply.value")).toBe("> The sample window stays blank.");
    // Its keyboard shortcut quotes as well.
    await page.run(`document.addEventListener("keydown", (event) => event.key === "r" && (reply.value = said.textContent)), document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }))`);
    expect(await page.run<string>("reply.value")).toBe("The sample window stays blank.");
    await page.run(`new Promise((done) => setTimeout(done, 100))`);
    expect(await text("#said")).toBe("번역:The sample window stays blank.");
  });

  test("a page kept for the back button is kept in its own words, and the next one is translated", async () => {
    page = await openPage(`${REPO}/issues/1`, `<div class="markdown-body"><p>The sample window stays blank.</p></div>`);
    const kept = await page.run<string>(`(() => { document.dispatchEvent(new Event("turbo:before-cache")); return document.body.innerHTML; })()`);
    expect(kept).toBe(`<div class="markdown-body"><p>The sample window stays blank.</p></div>`);
    await page.run(`(async () => { const next = document.createElement("body"); next.innerHTML = '<div class="markdown-body"><p>Another made-up page.</p></div>'; document.documentElement.replaceChild(next, document.body);
      document.dispatchEvent(new Event("turbo:render")); ${SETTLE} })()`);
    expect(await text("p")).toBe("번역:Another made-up page.");
  });
});

describe("private screens of the new sites are not read at all", () => {
  const at = (url: string) => SITE_ADAPTERS.filter((site) => site.matches(new URL(url))).map((site) => site.id);

  test("by address", () => {
    for (const url of [
      "https://login.taobao.com/member/login.jhtml", "https://cart.taobao.com/cart.htm", "https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm", "https://buy.taobao.com/auction/buy_now.jhtml",
      "https://member1.taobao.com/member/fresh/deliver_address.htm", "https://i.taobao.com/my_itaobao", "https://refund2.taobao.com/x", "https://www.taobao.com/cart/list", "https://market.m.taobao.com/app/im/chat/index.html",
      "https://passport.jd.com/new/login.aspx", "https://cart.jd.com/cart_index", "https://trade.jd.com/shopping/order/getOrderInfo.action", "https://order.jd.com/center/list.action", "https://details.jd.com/normal/item.action",
      "https://easybuy.jd.com/address/getEasyBuyList.action", "https://home.jd.com/", "https://pcashier.jd.com/cashier/index.action", "https://chat.jd.com/index.action", "https://myivc.jd.com/x",
      "https://github.com/settings/profile", "https://github.com/login", "https://github.com/account/billing", "https://github.com/example-user/demo-tool/settings/access", "https://github.com/organizations/example/settings/profile",
      "https://vc.ru/settings", "https://dzen.ru/profile/settings",
    ]) expect([url, at(url)]).toEqual([url, []]);
    for (const [url, id] of [
      ["https://s.taobao.com/search?q=x", "taobao"], ["https://shop100.taobao.com/", "taobao"], ["https://world.taobao.com/", "taobao"], ["https://search.jd.com/Search?keyword=x", "jd"], ["https://help.jd.com/user/issue.html", "jd"],
      ["https://github.com/example-user/order-tool", "github"], ["https://www.dzen.ru/", "dzen"],
    ] as const) expect([url, at(url)]).toEqual([url, [id]]);
  });

  test("a help page under /user/ is not a person", async () => {
    page = await openPage("https://help.jd.com/user/issue.html", `<ul><li><a href="//help.jd.com/user/issue/100-1.html">交易条款示例</a></li></ul>`);
    expect(await page.sent()).toEqual(["交易条款示例"]);
  });

  test("and by title, where the address does not say it", async () => {
    for (const [url, title] of [["https://sub.taobao.com/x", "淘宝网 - 我的购物车"], ["https://sub.jd.com/x", "我的订单-京东"]]) {
      page = await openPage(url!, "");
      await page.run(`(async () => { document.title = ${JSON.stringify(title)}; document.body.innerHTML = '<div class="item_title info-wrapper-title">示例商品名称</div><nav><a>示例菜单</a></nav>'; ${SETTLE} })()`);
      expect(await page.sent()).toEqual([]);
      page.close();
    }
  });
});

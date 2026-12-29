import { afterEach, describe, expect, test } from "bun:test";
import { openPage, SETTLE, type Page } from "./testing/browser";

let page: Page;
afterEach(() => page?.close());

const TOUTIAO = "https://www.toutiao.com/";
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);

describe("menus, tabs and buttons", () => {
  test("are found the same way on every site", async () => {
    for (const url of [TOUTIAO, "https://www.xiaohongshu.com/explore", "https://news.yahoo.co.jp/", "https://mail.ru/", "https://x.com/home"]) {
      page = await openPage(url, `<header><a href="/">首页入口</a></header><nav><a href="/hot">热门内容</a></nav>
        <div class="side-bar_a1"><ul><li>我的收藏</li></ul></div><div role="tablist"><div role="tab">最新发布</div></div>
        <button>登录</button><div role="button">更多</div><div class="follow-btn">关注</div><div role="menu"><div role="menuitem">复制链接</div></div>
        <p>页面里别的文字</p>`);
      expect(all(await page.sent())).toEqual(all(["首页入口", "热门内容", "我的收藏", "最新发布", "登录", "更多", "关注", "复制链接"]));
      expect(await text("nav")).toBe("번역:热门内容");
      page.close();
    }
  }, 15_000);

  test("a short link standing alone is one, a link in a sentence or to a person is not", async () => {
    page = await openPage("https://www.yahoo.co.jp/", `<ul class="hX1"><li><a class="k3"><p><span>天気予報</span></p></a></li><li class="user_a"><a href="/login">ログイン画面</a></li></ul>
      <p>これは架空の文章で、<a>途中のリンク</a>が入っています。</p><a href="/user/self?tab=like"><p>お気に入り一覧</p></a><a href="/users/1"><span>架空の人物名</span></a><a href="/t"><article><h1>架空の話題</h1></article></a><a class="author"><span>架空の書き手</span></a>`);
    expect(all(await page.sent())).toEqual(all(["天気予報", "ログイン画面", "お気に入り一覧", "架空の話題"]));
  });

  test("one-word English labels are translated, names and addresses are not", async () => {
    page = await openPage(TOUTIAO, `<nav><a>Settings</a><a>GitHub</a><a>someone@example.com</a><a>@someone</a><a>www.example.com</a><a>user_name-1</a></nav>`);
    expect(await page.sent()).toEqual(["Settings"]);
  });

  test("only the words change: icons, badges and shortcuts stay", async () => {
    const html = `<style>.material-icons { font-family: "Material Icons" }</style><nav>
      <a id="a"><svg></svg><i class="material-icons">home</i> 首页入口 <span class="badge">12</span></a>
      <a id="b">全部回复 (363)</a><a id="c">赞 1.2万</a><a id="d">1.2万</a><a id="e">99+</a>
      <button id="f">保存 <kbd>Ctrl</kbd></button><button id="g">撤销 Ctrl+Z</button><button id="h">文件(F)</button><button id="i">复制 ⌘C</button></nav>`;
    page = await openPage(TOUTIAO, html);
    expect(all(await page.sent())).toEqual(all(["首页入口", "全部回复", "赞", "保存", "撤销", "文件", "复制"]));
    expect((await text("#a")).replace(/\s+/g, " ")).toBe("home 번역:首页入口 12");
    expect(await text("#b")).toBe("번역:全部回复 (363)");
    expect(await text("#c")).toBe("번역:赞 1.2万");
    expect(await text("#g")).toBe("번역:撤销 Ctrl+Z");
    expect(await text("#h")).toBe("번역:文件(F)");
    expect(await page.run<string[]>("changes()")).toEqual([]);
    await page.press("원문 보기");
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
  });

  test("a label's box does not move or grow by our mark", async () => {
    page = await openPage(TOUTIAO, "");
    const moved = await page.run<number[]>(`(async () => {
      window.answer = (text) => ({ translated: [...text].reverse().join(""), sourceLanguage: "xx" });
      document.body.innerHTML = '<nav style="display:flex"><div id="one">热门内容</div><div id="two">最新发布</div></nav>';
      const before = two.getBoundingClientRect(); ${SETTLE}
      const after = two.getBoundingClientRect();
      return [one.textContent === "容内门热" ? 0 : 1, after.left - before.left, after.width - before.width, after.height - before.height];
    })()`);
    expect(moved).toEqual([0, 0, 0, 0]);
  });

  test("pressing still works, also for a page that reads the label", async () => {
    page = await openPage(TOUTIAO, `<nav><a id="tab">最新发布</a></nav><button id="follow">关注</button>`);
    await page.run(`(async () => {
      window.read = [];
      tab.addEventListener("click", (event) => read.push(event.target.textContent));
      follow.addEventListener("click", () => { follow.firstChild.data = follow.textContent === "关注" ? "已关注" : "关注"; });
      tab.click(); follow.click();
    })()`);
    expect(await page.run<string[]>("read")).toEqual(["最新发布"]);
    expect(await page.run<string>("new Promise((done) => requestAnimationFrame(() => done(tab.textContent)))")).toBe("번역:最新发布");
    await page.run(`new Promise((done) => setTimeout(done, 900))`);
    expect(await text("#follow")).toBe("번역:已关注");
  });

  test("a label that grows around a translated badge, or shrinks to it, still gives its original back", async () => {
    page = await openPage(TOUTIAO, `<nav><a><div id="outer"><span id="badge">测试版</span></div></a></nav>`);
    expect(await text("#outer")).toBe("번역:测试版");
    await page.run(`(async () => { outer.prepend("学习课程"); ${SETTLE} })()`);
    expect(await text("#outer")).toBe("번역:学习课程번역:测试版");
    await page.run(`(async () => { outer.firstChild.remove(); ${SETTLE} })()`);
    expect(await text("#outer")).toBe("번역:测试版");
    expect((await page.sent()).filter((sent) => sent.includes("번역:"))).toEqual([]);
    await page.press("원문 보기");
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
  });

  test("the setting turns them off and on, and leaves posts alone", async () => {
    page = await openPage(TOUTIAO, `<nav><a>热门内容</a></nav><div class="feed-card-article-l"><a class="title">示例新闻标题</a></div>`);
    const kinds = { posts: true, bios: true, names: true, channelNames: true, hashtags: true, codeBlocks: false };
    const change = (menus: boolean) => page.run(`(async () => { changeSettings({ kinds: ${JSON.stringify({ ...kinds, menus })} }); ${SETTLE} })()`);
    await change(false);
    expect(await text("nav")).toBe("热门内容");
    expect(await text(".title")).toBe("번역:示例新闻标题");
    await change(true);
    expect(await text("nav")).toBe("번역:热门内容");
    expect(await page.sent()).toHaveLength(2);
  });

  test("a name the user keeps as it is does not come back as a label", async () => {
    page = await openPage(TOUTIAO, `<button class="card"><span class="author-name">测试作者甲</span></button><nav><span class="user-nick">测试用户乙</span></nav>`, {
      settings: { kinds: { names: false } },
    });
    expect(await page.sent()).toEqual([]);
  });

  test("drafts, conversations and personal values stay out, the words around them do not", async () => {
    page = await openPage(TOUTIAO, `<div contenteditable="true"><button>草稿按钮</button></div>
      <div role="dialog"><h2>绑定手机</h2><input type="password" value="密码内容"><button>确认绑定</button></div>
      <div role="dialog"><h2>付款方式</h2><span>6222000011112222</span><button>添加银行卡</button></div>
      <aside><div class="chat-list"><a>私聊对象</a></div><div class="account-menu"><a>晴天小猫</a><a>账号设置</a></div></aside>
      <form><input type="search"><button>搜索一下</button></form>`);
    expect(all(await page.sent())).toEqual(all(["绑定手机", "确认绑定", "付款方式", "添加银行卡", "晴天小猫", "账号设置", "搜索一下"]));
  });

  test("a sidebar that may hold conversations gives only real controls", async () => {
    page = await openPage("https://web.telegram.org/k/", `<div class="sidebar"><div class="row">私聊内容预览</div><button>新建群组</button></div>`);
    expect(await page.sent()).toEqual(["新建群组"]);
  });

  test("beside an editable document they are swapped in place, and the document is not", async () => {
    page = await openPage("https://app.notion.com/p/1", `<div role="toolbar"><div role="button">分享页面</div></div>
      <div contenteditable="true"><div id="leaf" data-content-editable-leaf="true" contenteditable="true">第一段文字<button>段落按钮</button></div></div>`);
    expect(await text("[role=toolbar]")).toBe("번역:分享页面");
    expect(await text("#leaf")).toBe("第一段文字段落按钮");
    expect(await page.sent()).toEqual(["分享页面"]);
    expect(await page.panel()).toEqual([]);
  });

  test("a card that can be pressed and a page wrapped in a menu class are not labels", async () => {
    page = await openPage(TOUTIAO, `<div class="has-nav"><main><p>页面里别的文字</p></main></div><button>${"很长的卡片文字".repeat(9)}</button>`);
    expect(await page.sent()).toEqual([]);
  });
});

describe("requests for menus", () => {
  const labels = Array.from({ length: 30 }, (_, index) => `菜单${"甲乙丙丁戊己庚辛壬癸"[index % 10]}${"子丑寅"[Math.floor(index / 10)]}`);
  const menu = `<nav>${labels.map((label) => `<a>${label}</a> `).join("")}<a>${labels[0]}</a></nav>`;
  const headline = `<div class="feed-card-article-l"><a class="title">示例新闻标题</a></div>`;

  test("a model gets them all together after the posts, and equal ones once", async () => {
    page = await openPage(TOUTIAO, menu + headline, { settings: { preferredProvider: "codex" } });
    expect(await page.run<string[][]>("requests.map(({ texts }) => texts)")).toEqual([["示例新闻标题"], labels]);
  });

  test("they are not asked for again on another page of the site, nor used on another site", async () => {
    page = await openPage(TOUTIAO, menu, { settings: { preferredProvider: "codex" } });
    const visit = (url: string) => page.run(`(async () => { fakeLocation.href = ${JSON.stringify(url)}; document.body.innerHTML = ${JSON.stringify(menu)}; ${SETTLE} })()`);
    await visit("https://www.toutiao.com/article/1/");
    expect(await text("nav a")).toBe(`번역:${labels[0]}`);
    expect(await page.run<number>("requests.length")).toBe(1);
    await visit("https://m.toutiao.com/");
    expect(await page.run<number>("requests.length")).toBe(2);
  });
});

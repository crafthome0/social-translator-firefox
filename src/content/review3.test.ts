import { afterEach, describe, expect, test } from "bun:test";
import { openPage, SETTLE, type Page } from "./testing/browser";

/** Defects found in the third review, each reproduced before it was fixed. */

let page: Page;
afterEach(() => page?.close());

const TOUTIAO = "https://www.toutiao.com/";
const DISCORD = "https://discord.com/channels/1/2";
const MODEL = { settings: { preferredProvider: "openai-compatible" } };
const all = (texts: readonly string[]) => [...texts].sort();
const post = (inner: string, id = "post") => `<div class="article-content"><h1 id="${id}">${inner}</h1></div>`;
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const wait = (ms: number) => page.run(`new Promise((done) => setTimeout(done, ${ms}))`);
const later = (ms: number, then = 450) =>
  page.run(`(async () => { Date.now = ((now) => () => now + ${ms})(Date.now()); document.body.append(document.createElement("i")); await new Promise((done) => setTimeout(done, ${then})); })()`);

describe("labels that describe the user are not sent", () => {
  const cases: [name: string, url: string, html: string, sent: string[]][] = [
    ["a link to a person, in any bar", "https://www.notion.so/p", `<nav><a href="/users/alice">测试昵称甲</a><a href="/templates">模板中心</a></nav>`, ["模板中心"]],
    ["a handle on X", "https://x.com/home", `<nav><a href="/explore">发现内容</a><a href="/tester_a">测试昵称甲</a><a data-testid="AppTabBar_Profile_Link" href="/tester_a">个人资料</a></nav>`, ["发现内容", "个人资料"]],
    ["a page on VK", "https://vk.com/feed", `<nav><a href="/feed">Новости дня</a><a href="/id1000001">Тестовое Имя</a><a href="/tester_a">Другое Имя</a></nav>`, ["Новости дня"]],
    ["a numbered page on Weibo", "https://weibo.com/", `<nav><a href="/hot">热门内容</a><a href="//weibo.com/1000000001">测试昵称甲</a><a href="/n/x">测试昵称乙</a></nav>`, ["热门内容"]],
    ["a home page on Tieba", "https://tieba.baidu.com/", `<nav><a href="/index.html">首页入口</a><a href="/home/main?id=tb.1.x&fr=y">测试昵称甲</a></nav>`, ["首页入口"]],
    [
      "document names in Notion",
      "https://www.notion.so/Plan-0123456789abcdef0123456789abcdef",
      `<nav><div class="notion-sidebar-switcher" role="button"><div><div>测试工作区</div></div></div><a href="/Secret-0123456789abcdef0123456789abcdee" role="button">机密计划</a><div role="button">新建页面</div></nav>
        <div class="notion-topbar"><div class="shadow-cursor-breadcrumb"><div role="button">项目文件夹</div></div><div role="button">分享</div></div>
        <div class="notion-page-content"><div role="button"><div>数据库视图名</div></div></div>`,
      ["新建页面", "分享"],
    ],
    [
      "document names in Tencent Docs",
      "https://docs.qq.com/desktop",
      `<nav><a href="/doc/DTestAbCdEf12345678">机密合同</a><a href="/desktop/recent">最近文档</a></nav><div role="toolbar"><button class="doc-title-button">季度预算表</button><button>插入</button></div>`,
      ["最近文档", "插入"],
    ],
    ["folders of one's own in the mailbox", "https://e.mail.ru/inbox/", `<nav><a href="/inbox/">Входящие письма</a><a href="/1000001/">Моя папка</a></nav>`, ["Входящие письма"]],
    [
      "Discord's account bar, servers and conversations",
      DISCORD,
      `<nav><div data-list-item-id="guildsnav___1" role="treeitem"><button>测试服务器</button></div><a href="/channels/@me/100" role="button">测试昵称乙</a><button>添加频道</button></nav>
        <section class="panels_a"><div class="avatarWrapper_b" role="button"><div class="panelTitleContainer_c"><div>测试昵称甲</div></div></div></section>`,
      ["添加频道"],
    ],
    [
      "Telegram's names, but its pinned message, replies and bot buttons are",
      "https://web.telegram.org/a/",
      `<div class="HeaderPinnedMessage" role="button"><p>置顶的私聊内容</p></div><div class="InlineButtons"><button>机器人选项</button></div>
        <div class="EmbeddedMessage" role="button"><p>被回复的内容</p></div><div id="Settings"><button><div class="fullName">测试昵称甲</div></button><button>隐私与安全</button></div><button>新建群组</button>`,
      ["新建群组", "隐私与安全", "置顶的私聊内容", "机器人选项", "被回复的内容"],
    ],
    ["a name a step further in or out", TOUTIAO, `<div class="author-box"><a href="/x1"><b>测试作者甲</b></a></div><button class="user-chip"><div><p>测试昵称乙</p></div></button>
      <div class="user-menu"><button aria-haspopup="menu"><i></i><b>测试昵称丙</b></button></div><div class="user-info"><a href="/login"><b>登录账户</b></a></div><div class="tab-user_self"><a href="/user/self"><b>我的</b></a></div>`, ["登录账户", "我的"]],
    ["a name inside a longer label", TOUTIAO, `<nav>欢迎回来 <a href="/users/alice">测试昵称甲</a> <button>退出</button></nav>`, ["退出"]],
    ["a page with an address form", TOUTIAO, `<form><input autocomplete="street-address"><button>示例路一号</button><button>保存地址</button></form>`, ["保存地址", "示例路一号"]],
    ["dialogs about an address or the account", TOUTIAO, `<div role="dialog"><form><input autocomplete="postal-code"><button>示例路一号</button></form></div><div role="dialog"><h3>收货地址</h3><button>家里</button></div>
      <div role="dialog"><div role="heading">账号安全</div><button>解绑手机</button></div><button>关注</button>`, ["关注", "收货地址", "账号安全", "解绑手机", "示例路一号"]],
    ["a whole page with a card or address in it", TOUTIAO, `<main><h2>填写信息</h2><input autocomplete="cc-number"><div><button>尾号5678</button></div></main><nav><a>热门内容</a></nav>`, ["热门内容", "填写信息", "尾号"]],
    ["a whole page about the account", TOUTIAO, `<main><h1>账号与安全</h1><div><button class="user-name">测试昵称甲</button></div></main><nav><a>热门内容</a></nav>`, ["热门内容", "账号与安全"]],
  ];
  for (const [name, url, html, sent] of cases) {
    test(name, async () => {
      page = await openPage(url, html);
      expect(all(await page.sent())).toEqual(all(sent));
    });
  }

  for (const path of ["/account/profile", "/settings/privacy", "/user/address", "/checkout/", "/pay/confirm", "/billing", "/order/list"]) {
    test(`the words but not the values on ${path}`, async () => {
      page = await openPage(new URL(path, TOUTIAO).href, `<nav><a>账号安全</a><a class="nickname">晴天小猫</a></nav><button>示例路一号</button><p>张三丰</p><button>保存修改</button>`);
      expect(all(await page.sent())).toEqual(all(["账号安全", "保存修改", "示例路一号", "张三丰"]));
    });
  }

  test("a headline or a hidden form about such things does not silence a page", async () => {
    page = await openPage(TOUTIAO, `<main><h1>示例公司因为密码泄露事件向全部用户公开道歉并承诺改进安全措施</h1><form style="display:none"><input type="password"></form><div><button>分享</button></div></main>`);
    expect(await page.sent()).toEqual(["分享"]);
  });

  test("a document is not changed by the labels in it, a letter is translated with them", async () => {
    page = await openPage("https://example.notion.site/p", `<div id="doc" class="notion-page-content"><div role="tablist"><div role="tab">文档里的标签</div></div></div>`);
    expect(await text("#doc")).toBe("文档里的标签");
    page.close();
    page = await openPage("https://e.mail.ru/inbox/0:1/", `<div id="letter" class="letter-body"><button>Кнопка в письме</button></div><button id="own">Ответить всем</button>`);
    await page.run(`(async () => { const frame = document.createElement("iframe"); frame.srcdoc = "<button>Кнопка в рамке</button><button>Адрес: г. Москва, ул. Вымышленная, д. 1, кв. 23</button>"; frame.style.height = "80px"; document.body.append(frame); await new Promise((done) => (frame.onload = done)); ${SETTLE} })()`);
    expect(await text("#letter")).toBe("번역:Кнопка в письме");
    expect(await text("#own")).toBe("번역:Ответить всем");
    expect(await page.run<string>(`document.querySelector("iframe").contentDocument.body.textContent`)).toBe("번역:Кнопка в рамке번역:Адрес: г. Москва, ул. Вымышленная, д. 1, кв. 23");
    expect((await page.sent()).filter((each) => /Москва|Вымышленная/.test(each))).toEqual([]);
  });
});

describe("labels inside labels settle down", () => {
  const writes = async () =>
    page.run<number>(`(async () => {
      let count = 0; new MutationObserver((records) => (count += records.length)).observe(document.body, { subtree: true, characterData: true });
      for (let round = 0; round < 4; round += 1) { document.body.append(document.createElement("i")); await new Promise((done) => setTimeout(done, 320)); }
      return count;
    })()`);

  test("a bar with words of its own around a button", async () => {
    page = await openPage(TOUTIAO, `<nav id="bar">快速 <button>登录</button></nav><footer id="foot">版权 <a href="/t">条款</a></footer>`);
    expect(await text("#bar")).toBe("번역:快速 번역:登录");
    expect(await text("#foot")).toBe("번역:版权 번역:条款");
    expect(await writes()).toBe(0);
    await page.press("원문 보기");
    expect((await page.run<string[]>(`changes("text")`)).filter((change) => change !== "added I<i></i>")).toEqual([]);
  });

  test("one that is short, but not in translation", async () => {
    page = await openPage(TOUTIAO, "");
    await page.run(`(async () => {
      window.answer = (text) => ({ translated: "번역:" + text + "요요", sourceLanguage: "xx" });
      document.body.innerHTML = '<nav><div id="bar">${"长".repeat(40)}<b>${"短".repeat(4)}</b></div></nav><button id="one"><span>${"按".repeat(48)}</span></button>'; ${SETTLE}
    })()`);
    expect(await writes()).toBe(0);
    // Still watched: what the site writes next is translated too.
    await page.run(`(async () => { one.firstChild.firstChild.data = "新的文字"; ${SETTLE}${SETTLE} })()`);
    expect(await text("#one")).toBe("번역:新的文字요요");
  });
});

describe("a page that reads a label finds its own words", () => {
  const press = (target: string, type: string, init = "{}") =>
    page.run(`${target}.dispatchEvent(new (${type.startsWith("key") ? "KeyboardEvent" : "PointerEvent"})("${type}", { bubbles: true, composed: true, ...${init} }))`);
  const HTML = `<button id="save"><svg id="icon" width="9" height="9"></svg><div><span>保存</span></div></button><div class="tab-item" id="tab"><i id="dot">·</i><div><span>最新</span></div></div>`;

  test("wherever in the control it is pressed", async () => {
    page = await openPage(TOUTIAO, HTML);
    await page.run(`window.read = [], save.addEventListener("click", () => read.push(save.textContent)), tab.addEventListener("click", () => read.push(tab.textContent))`);
    for (const target of ["icon", "save", "save.querySelector('div')", "dot", "tab"]) await press(target, "click");
    expect(await page.run<string[]>("read")).toEqual(["保存", "保存", "保存", "·最新", "·最新"]);
    await wait(100);
    expect(await text("#save")).toBe("번역:保存");
  });

  test("as the pointer goes down, and from the keyboard", async () => {
    page = await openPage(TOUTIAO, HTML);
    await page.run(`window.read = [], ["pointerdown", "mousedown", "pointerup", "mouseup", "keydown", "keyup"].forEach((type) => save.addEventListener(type, () => read.push(type + save.textContent)))`);
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) await press("save", type).then(() => wait(50));
    for (const type of ["keydown", "keyup"]) await press("save", type, `{ key: "Enter" }`).then(() => wait(50));
    expect(await page.run<string[]>("read")).toEqual(["pointerdown保存", "mousedown保存", "pointerup保存", "mouseup保存", "keydown保存", "keyup保存"]);
    expect(await text("#save")).toBe("번역:保存");
  });

  test("inside a frame of the same site", async () => {
    page = await openPage(TOUTIAO, "");
    await page.run(`(async () => { const frame = document.createElement("iframe"); frame.srcdoc = '<button id="in"><b>·</b><span>保存</span></button>'; document.body.append(frame);
      await new Promise((done) => (frame.onload = done)); ${SETTLE} window.inner = frame.contentDocument.getElementById("in"); })()`);
    expect(await page.run<string>("inner.textContent")).toBe("·번역:保存");
    expect(await page.run<string>(`(() => { let read; inner.addEventListener("click", () => (read = inner.textContent)); inner.firstChild.click(); return read; })()`)).toBe("·保存");
  });
});

describe("an answer given for several posts stays on its screen", () => {
  const visit = (url: string, html: string) => page.run(`(async () => { fakeLocation.href = ${JSON.stringify(url)}; document.body.innerHTML = ${JSON.stringify(html)}; ${SETTLE} })()`);

  test("a post does not take the answer of a label", async () => {
    page = await openPage(TOUTIAO, `<nav><a>另一条</a> <a>热门内容</a></nav>`, MODEL);
    await visit("https://www.toutiao.com/article/1/", post("另一条"));
    expect(await page.run<string[][]>("requests.map(({ texts }) => texts)")).toEqual([["另一条", "热门内容"], ["另一条"]]);
  });

  test("also when it arrives after the reader has moved on", async () => {
    page = await openPage(TOUTIAO, "", { ...MODEL, replyDelay: 700 });
    await visit("https://www.toutiao.com/article/1/", post("另一条", "a") + post("第二条", "b"));
    await visit("https://www.toutiao.com/article/2/", post("另一条", "a"));
    await wait(1200);
    expect(await page.run<string[][]>("requests.map(({ texts }) => texts)")).toEqual([["另一条", "第二条"], ["另一条"]]);
    expect(await text("#a")).toBe("번역:另一条");
  });

  test("where only the query tells two screens apart, but not a tracking parameter", async () => {
    const list = `<div class="tb-richtext">另一条</div><div class="tb-richtext">第二条</div>`;
    page = await openPage("https://tieba.baidu.com/f?kw=a", list, MODEL);
    await visit("https://tieba.baidu.com/f?kw=a&fr=frs&utm_source=x", list);
    expect(await page.run<number>("requests.length")).toBe(1);
    await visit("https://tieba.baidu.com/f?kw=b", list);
    expect(await page.run<number>("requests.length")).toBe(2);
  });
});

describe("requests", () => {
  const long = (index: number) => `第${index}条` + "很长的文章内容".repeat(90);
  const feed = (count: number) => Array.from({ length: count }, (_, index) => post(long(index), `p${index}`)).join("").replaceAll("<h1 ", '<h1 style="margin:0;height:30px;overflow:hidden" ');
  const menu = `<nav>${Array.from({ length: 40 }, (_, index) => `<a>菜单${String.fromCharCode(0x4e00 + index)}</a> `).join("")}</nav>`;

  test("a model that answers everything badly is not asked for each piece", async () => {
    page = await openPage(TOUTIAO, "", MODEL);
    await page.run(`(async () => { browser.runtime.sendMessage = async (m) => (requests.push(m), { ok: false, error: "Error: model response is not a JSON array" });
      document.body.innerHTML = ${JSON.stringify(menu)}; ${SETTLE} })()`);
    expect(await page.run<number>("requests.length")).toBeLessThanOrEqual(3);
  });

  test("one bad label among forty is still found at once", async () => {
    page = await openPage(TOUTIAO, "", MODEL);
    await page.run(`(async () => { const send = browser.runtime.sendMessage; browser.runtime.sendMessage = async (m) => m.texts.includes("菜单\\u4e07") ? (requests.push(m), { ok: false, error: "Error: model response is not a JSON array" }) : send(m);
      document.body.innerHTML = ${JSON.stringify(menu)}; ${SETTLE} })()`);
    expect(await page.run<number>(`document.body.textContent.split("번역:").length - 1`)).toBe(39);
    expect(await page.run<number>("requests.length")).toBeLessThanOrEqual(13);
  });

  test("Google gets no more at once than the background runs, so the rest can be dropped", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", "", { replyDelay: 600 });
    await page.run(`(async () => { document.body.innerHTML = ${JSON.stringify(feed(28))}; ${SETTLE} })()`);
    expect(await page.run<number>("requests.length")).toBe(2);
    await page.run("changeSettings({ enabled: false })");
    await wait(900);
    expect(await page.run<number>("requests.length")).toBe(2);
  });

  test("another engine does not wait for the answers of the one before", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", "", MODEL);
    await page.run(`(async () => { const send = browser.runtime.sendMessage; browser.runtime.sendMessage = (m) => m.preferredProvider === "openai-compatible" ? (requests.push(m), new Promise((done) => (window.late ??= []).push(done))) : send(m);
      document.body.innerHTML = ${JSON.stringify(feed(14))}; ${SETTLE} })()`);
    expect(await page.run<number>("requests.length")).toBe(12);
    await page.run(`(async () => { changeSettings({ preferredProvider: "google-free" }); ${SETTLE} })()`);
    expect(await text("#p0")).toStartWith("번역:");
    // Answers of the first engine that come in late free no slot of the second.
    await page.run(`(async () => { late.forEach((done) => done({ ok: false, error: "x" })); requests.length = 0; mostOpen = 0; const send = browser.runtime.sendMessage;
      browser.runtime.sendMessage = async (m) => { requests.push(m); await new Promise((done) => setTimeout(done, 3000)); return send(m); };
      document.body.innerHTML = ${JSON.stringify(feed(28).replaceAll("第", "再"))}; ${SETTLE} })()`);
    expect(await page.run<number>("requests.length")).toBe(2);
  });

  test("a server too slow for twelve gets fewer, and the texts are not to blame", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", "", MODEL);
    await page.run(`(async () => { window.peak = 0; let running = 0; window.slow = true;
      browser.runtime.sendMessage = async (m) => { requests.push(m); peak = Math.max(peak, ++running); await new Promise((done) => setTimeout(done, 60)); running -= 1;
        return slow ? { ok: false, error: "TranslationError: request timed out" } : { ok: true, value: m.texts.map((t) => ({ translated: "번역:" + t, sourceLanguage: "zh", provider: m.preferredProvider })) }; };
      document.body.innerHTML = ${JSON.stringify(feed(12))}; ${SETTLE} })()`);
    expect(await page.run<number>("peak")).toBe(12);
    await page.run("peak = 0, requests.length = 0");
    await later(6000, 700);
    expect(await page.run<number>("peak")).toBeLessThanOrEqual(6);
    // Asked for whole again, not cut up.
    expect(await page.run<number>(`Math.min(...requests.map(({ texts }) => texts.join("").length))`)).toBeGreaterThan(600);
    await page.run("slow = false");
    await later(60_000, 1500);
    expect(await page.run<number>(`document.body.textContent.split("번역:").length - 1`)).toBe(12);
  }, 15_000);

  test("after an overload the rest waits as well, instead of being refused in turn", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", "", MODEL);
    await page.run(`(async () => { browser.runtime.sendMessage = async (m) => (requests.push(m), { ok: false, error: "TranslationError: rate limit cooldown exceeds 5s" });
      document.body.innerHTML = ${JSON.stringify(feed(28))}; ${SETTLE}${SETTLE} })()`);
    // Twelve, then after a pause six, and the next pause is longer.
    expect(await page.run<number>("requests.length")).toBeLessThanOrEqual(18);
  });

  test("pressing translate does not wait for that pause", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", post("另一条"), { settings: { preferredProvider: "openai-compatible", translateMode: "manual" } });
    await page.run("window.normal = browser.runtime.sendMessage, browser.runtime.sendMessage = async () => ({ ok: false, error: 'HTTP 429' })");
    await page.press("번역 보기");
    await page.run("browser.runtime.sendMessage = normal");
    await page.press("번역 보기");
    expect(await text("#post")).toBe("번역:另一条");
  });
});

describe("text that becomes an editor in another way", () => {
  for (const [name, action] of [
    ["a class", `post.classList.add("ProseMirror")`],
    ["a field put into it", `post.append(document.createElement("textarea"))`],
    ["an editor put into it", `post.insertAdjacentHTML("beforeend", '<div><p contenteditable="true">草稿</p></div>')`],
  ] as const) {
    test(name, async () => {
      page = await openPage("https://www.toutiao.com/article/1/", post("珍贵画面"));
      expect(await page.run<string>(`(async () => { ${action}; await null; return post.firstChild.data; })()`)).toBe("珍贵画面");
    });
  }
});

describe("Telegram", () => {
  const items = Array.from({ length: 30 }, (_, index) => `<div data-mid="${index}" class="bubble"><div class="message">Сообщение номер ${index}</div></div>`).join("");
  const list = `<div id="list" style="height:400px;overflow-y:scroll"><div>${items}</div></div>`;

  test("an edit inside the same text is taken without waiting for the sweep", async () => {
    page = await openPage("https://web.telegram.org/k/", list, { realSweep: true });
    await page.run(`(async () => { document.querySelector(".message").firstChild.data = "Исправленный текст"; await new Promise((done) => setTimeout(done, 700)); })()`);
    expect(await text(".message")).toBe("번역:Исправленный текст");
  });

  test("the end stays in sight when the original comes back", async () => {
    page = await openPage("https://web.telegram.org/k/", "");
    await page.run(`(async () => { window.answer = (text) => ({ translated: "번역" + text.length, sourceLanguage: "ru" });
      document.body.setHTMLUnsafe(${JSON.stringify(list.replaceAll("Сообщение", "Длинное сообщение ".repeat(20)))}); list.scrollTop = 1e6; ${SETTLE} list.scrollTop = 1e6; })()`);
    await page.press("원문 보기");
    expect(await page.run<number>("Math.round(list.scrollHeight - list.clientHeight - list.scrollTop)")).toBeLessThanOrEqual(1);
  });
});

test("Discord and X offer the way back for labels, which have no button of their own", async () => {
  for (const url of [DISCORD, "https://x.com/home"]) {
    page = await openPage(url, `<nav><button id="b">添加内容</button></nav>`);
    expect(await text("#b")).toBe("번역:添加内容");
    await page.press("원문 보기");
    expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
    await page.press("번역 보기");
    expect(await text("#b")).toBe("번역:添加内容");
    page.close();
  }
});

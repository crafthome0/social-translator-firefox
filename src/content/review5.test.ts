import { afterEach, describe, expect, test } from "bun:test";
import { SITE_ADAPTERS } from "./platforms/sites";
import { openPage, SETTLE, type Page } from "./testing/browser";

/** Gaps found by going through every site, each reproduced before it was fixed. Every value is made up. */

let page: Page;
afterEach(() => page?.close());
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const html = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).outerHTML`);
const change = (settings: object) => page.run(`(async () => { changeSettings(${JSON.stringify(settings)}); ${SETTLE} })()`);
const leftovers = () => page.run<string[]>(`changes("text")`);
const MENUS_OFF = { settings: { kinds: { menus: false } } };

describe("conversations with a shop", () => {
  const CHAT = `<div class="im-chat-list"><div class="msg-item"><div class="msg-text">您好，这款水杯今天可以发货吗？</div></div>
      <div class="msg-item"><div class="msg-text">可以的，电话 13800001234 联系我</div></div><div class="msg-item">收货人：张三丰</div><div class="msg-item">订单号：9876543210123</div><div class="msg-item">浙江省杭州市西湖区文三路1号示例小区2栋301室</div></div>
    <p class="notice">请勿向他人透露验证码，谨防诈骗。</p><div id="editor" contenteditable="true"><p>还没发出的草稿</p></div><textarea id="draft">另一份草稿</textarea><button id="send">发送</button>`;
  const URLS = ["https://chat.jd.com/index.action", "https://dongdong.jd.com/", "https://market.m.taobao.com/app/im/chat/index.html", "https://msg.taobao.com/", "https://myseller.taobao.com/home.htm", "https://qn.taobao.com/", "https://im.jd.com/x"];

  for (const url of URLS) {
    test(`${url} is read, except personal values and drafts`, async () => {
      page = await openPage(url, CHAT);
      expect(all(await page.sent())).toEqual(all(["您好，这款水杯今天可以发货吗？", "可以的，电话", "联系我", "收货人：", "订单号：", "请勿向他人透露验证码，谨防诈骗。", "发送"]));
      expect(await html("#editor")).toBe(`<div id="editor" contenteditable="true"><p>还没发出的草稿</p></div>`);
      expect(await page.run<string>("draft.value")).toBe("另一份草稿");
      await page.press("원문 보기");
      expect(await leftovers()).toEqual([]);
    });
  }

  test("offer the button in manual mode", async () => {
    page = await openPage(URLS[0]!, CHAT, { settings: { translateMode: "manual" } });
    expect(await page.sent()).toEqual([]);
    expect(await page.buttons()).toEqual(["번역 보기"]);
  });
});

describe("a letter on e.mail.ru is translated in its own place", () => {
  const URL_ = "https://e.mail.ru/inbox/0:1:0/";
  const LETTER = `<h2 class="thread-subject">Счёт за декабрь</h2><div class="letter-body"><style>p { margin: 0 }</style><p id="one">Добрый день, <a href="https://example.com/x">посмотрите документ</a></p><table><tr><td>Телефон: +7 900 000-12-34</td></tr><tr><td>Карта 4111 2222 3333 4444 привязана</td></tr></table></div>
    <div class="compose"><input id="to" value="Кому написать"><div id="reply" contenteditable="true" role="textbox"><p>Черновик ответа</p></div></div><span class="button2 button2_reply" id="respond"><span>Ответить</span></span>`;

  test("only words change, nothing is listed in the panel, and every way out gives it back", async () => {
    page = await openPage(URL_, LETTER);
    expect(await text("#one")).toBe("번역:Добрый день, 번역:посмотрите документ");
    expect(await text("h2")).toBe("번역:Счёт за декабрь");
    expect(await page.panel()).toEqual([]);
    expect(await page.run<string[]>("changes()")).toEqual([]);
    expect((await page.sent()).filter((each) => /900|12-34|4111|4444|Черновик|Кому/.test(each))).toEqual([]);
    expect(await html("#reply")).toBe(`<div id="reply" contenteditable="true" role="textbox"><p>Черновик ответа</p></div>`);
    await page.press("원문 보기");
    expect(await leftovers()).toEqual([]);
    await page.press("번역 보기");
    await change({ enabled: false });
    expect(await leftovers()).toEqual([]);
  });

  test("a reply quotes the letter's own words", async () => {
    page = await openPage(URL_, LETTER);
    await page.run(`respond.addEventListener("click", () => (reply.textContent = one.textContent)), respond.firstChild.click()`);
    expect(await text("#reply")).toBe("Добрый день, посмотрите документ");
    await page.run(`document.addEventListener("keydown", (event) => event.key === "r" && (reply.textContent = document.querySelector("h2").textContent)), document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }))`);
    expect(await text("#reply")).toBe("Счёт за декабрь");
  });

  test("a letter that becomes an editor has its original back first", async () => {
    page = await openPage(URL_, LETTER);
    expect(await page.run<string>(`(async () => { document.querySelector(".letter-body").contentEditable = "true"; await null; return one.textContent; })()`)).toBe("Добрый день, посмотрите документ");
  });

  test("the editable documents keep the panel", () => {
    const display = (url: string) => SITE_ADAPTERS.find((site) => site.matches(new URL(url)))?.display;
    expect(["https://app.notion.com/p/1", "https://docs.qq.com/doc/p/1", "https://telegra.ph/x-01-02", URL_].map(display)).toEqual(["overlay", "overlay", "overlay", undefined]);
  });
});

describe("with menus switched off, screens about the user are still translated", () => {
  const SCREEN = `<header><h1>Account settings</h1></header><div class="modal-header"><h2>Two steps</h2></div><nav><a>Privacy page</a></nav><ul><li role="tab">Public profile</li></ul>
    <form><label>Password</label><input type="password" value="secret-1"><div id="row">Payment method <button id="inner">Change card</button></div><button>Save changes</button></form><p>Keep these codes in a safe place.</p>`;
  const WORDS = ["Account settings", "Two steps", "Password", "Payment method", "Keep these codes in a safe place."];
  const CONTROLS = ["Privacy page", "Public profile", "Change card", "Save changes"];

  for (const url of ["https://vk.com/settings", "https://trade.jd.com/x", "https://e.mail.ru/settings", "https://app.notion.com/login", "https://github.com/login", "https://x.com/settings/account", "https://discord.com/login"]) {
    test(url, async () => {
      page = await openPage(url, SCREEN, MENUS_OFF);
      expect(all(await page.sent())).toEqual(all(WORDS));
      expect(await text("label")).toBe("번역:Password");
      expect(await text("#row")).toBe("번역:Payment method Change card");
      expect(await page.panel()).toEqual([]);
      await page.press("원문 보기");
      expect(await leftovers()).toEqual([]);
    });
  }

  test("switching them off undoes the controls alone, also one inside a text", async () => {
    page = await openPage("https://vk.com/settings", SCREEN);
    expect(all(await page.sent())).toEqual(all([...WORDS, ...CONTROLS]));
    expect(await text("#row")).toBe("번역:Payment method 번역:Change card");
    await change({ kinds: { posts: true, menus: false } });
    expect(await text("#row")).toBe("번역:Payment method Change card");
    expect(await text("nav")).toBe("Privacy page");
    expect(await text("label")).toBe("번역:Password");
    await change({ kinds: { posts: true, menus: true } });
    expect(await text("#row")).toBe("번역:Payment method 번역:Change card");
    await change({ enabled: false });
    expect(await leftovers()).toEqual([]);
  });

  test("a text around a control settles down", async () => {
    page = await openPage("https://vk.com/settings", SCREEN);
    expect(await page.run<number>(`(async () => { let count = 0; new MutationObserver((records) => (count += records.length)).observe(document.body, { subtree: true, characterData: true });
      for (let round = 0; round < 4; round += 1) { document.body.append(document.createElement("i")); await new Promise((done) => setTimeout(done, 320)); } return count; })()`)).toBe(0);
  });
});

test("every numbered cashier host of the manifest is Alipay's", () => {
  const at = (host: string) => SITE_ADAPTERS.filter((site) => site.matches(new URL(`https://${host}/x`))).map(({ id }) => id);
  for (const host of ["cashier1.alipay.com", "cashiersu18.alipay.com", "cashier-1.alipay.com", "cashierea179.alipay.com"]) expect([host, at(host)]).toEqual([host, ["taobao"]]);
  for (const host of ["mycashier1.alipay.com", "cashier1.alipay.com.example.com", "cashier1.example.com"]) expect([host, at(host)]).toEqual([host, []]);
});

describe("private messages", () => {
  test("on VK are translated, except personal values and what is being typed", async () => {
    page = await openPage("https://vk.com/im?sel=1", `<div class="ConvoMessage"><div class="ConvoMessage__author">Тестовое Имя</div><div class="ConvoMessage__text">Привет, как прошла встреча?</div></div>
      <div class="ConvoMessage"><div class="ConvoMessage__text">Мой номер +7 900 000-12-34, звони вечером</div></div><div id="box" class="ConvoComposer__input" contenteditable="true"><span class="ConvoMessage__text">Черновик ответа</span></div>`);
    expect(all(await page.sent())).toEqual(all(["Привет, как прошла встреча?", "Мой номер", ", звони вечером"]));
    expect(await text("#box")).toBe("Черновик ответа");
    await page.press("원문 보기");
    expect(await leftovers()).toEqual([]);
  });

  /** As telegram-tt and tweb build them; classes that are hashed in production are left out. */
  const A = `<div class="HeaderPinnedMessageWrapper"><div role="button" id="pin"><p dir="auto">Встреча перенесена на пятницу</p></div></div>
    <div class="Message"><div class="EmbeddedMessage" id="reply"><div class="message-text"><p class="embedded-text-wrapper">Когда мы встречаемся?</p><div class="message-title"><span class="embedded-sender">Тестовое Имя</span></div></div></div><div class="text-content">Завтра после обеда</div>
      <div><button data-testid="inline-button-callback" id="bot"><span>Записаться на встречу</span></button></div></div>
    <div class="Composer"><div class="ComposerEmbeddedMessage"><div class="EmbeddedMessage"><div class="message-text"><p class="embedded-text-wrapper">Исходное сообщение</p></div></div></div><div id="box" contenteditable="true">Черновик ответа</div></div>`;
  const K = `<div class="pinned-container pinned-message"><div class="pinned-container-wrapper" role="button" id="pin"><div class="pinned-message-content"><div class="pinned-message-title">Закреплённое сообщение</div><div class="pinned-message-subtitle">Встреча перенесена на пятницу</div></div></div></div>
    <div class="bubble"><div class="bubble-content"><div class="reply" id="reply"><div class="reply-content"><div class="reply-title">Тестовое Имя</div><div class="reply-subtitle">Когда мы встречаемся?</div></div></div><div class="message">Завтра после обеда</div></div>
      <div class="reply-markup"><div class="reply-markup-row"><a class="reply-markup-button" id="bot"><span class="reply-markup-button-text">Записаться на встречу</span></a></div></div></div>
    <div class="chat-input"><div class="reply"><div class="reply-content"><div class="reply-subtitle">Исходное сообщение</div></div></div><div id="box" contenteditable="true">Черновик ответа</div></div>`;
  const MESSAGES = ["Встреча перенесена на пятницу", "Когда мы встречаемся?", "Завтра после обеда"];

  for (const [url, markup] of [["https://web.telegram.org/a/#1", A], ["https://web.telegram.org/k/#@1", K]] as const) {
    test(`${url}: pinned messages, previews of replies and a bot's buttons, but not the box for writing`, async () => {
      page = await openPage(url, markup);
      expect(all(await page.sent())).toEqual(all([...MESSAGES, "Записаться на встречу"]));
      expect(await page.run<string>(`(() => { const read = []; for (const id of ["pin", "bot"]) { window[id].addEventListener("click", () => read.push(window[id].textContent)); window[id].querySelector("p, span, .pinned-message-subtitle").click(); } return read.join("|"); })()`)).toMatch(/^(?:Закреплённое сообщение)?Встреча перенесена на пятницу\|Записаться на встречу$/);
      await page.run("new Promise((done) => setTimeout(done, 100))");
      expect(await text("#bot")).toBe("번역:Записаться на встречу");
      await change({ kinds: { posts: true, menus: false } });
      expect(await text("#bot")).toBe("Записаться на встречу");
      expect(await text("#pin")).toContain("번역:Встреча");
      await change({ enabled: false });
      expect(await leftovers()).toEqual([]);
    });
  }
});

/** Defects found when the changes above were reviewed. */
describe("a letter, looked at again", () => {
  const MAIL = "https://e.mail.ru/inbox/0:1:0/";

  test("its styles and scripts are neither sent nor changed", async () => {
    const code = `<style>.btn { font-family: Arial, sans-serif; }</style><noscript>Включите сценарии в браузере</noscript><svg width="9" height="9"><title>Значок письма</title></svg>`;
    page = await openPage(MAIL, `<div class="letter-body"><div id="block">${code}<script type="text/plain">Просто какой-то сценарий</script><span>Добрый день, коллеги</span></div></div>`);
    expect(await page.sent()).toEqual(["Добрый день, коллеги"]);
    expect(await text("#block span")).toBe("번역:Добрый день, коллеги");
    expect(await text("#block style")).toBe(".btn { font-family: Arial, sans-serif; }");
    await page.press("원문 보기");
    expect(await leftovers()).toEqual([]);
  });

  test("only what is on screen is sent, also where loose text stands between its paragraphs", async () => {
    page = await openPage(MAIL, `<div class="letter-body" id="letter">Здравствуйте, коллеги!<p>Первый абзац письма</p><div style="height:950px">Второй абзац письма<p>Вложенный абзац</p></div><p id="last">Последний абзац письма</p></div>`);
    expect(all(await page.sent())).toEqual(all(["Здравствуйте, коллеги!", "Первый абзац письма", "Второй абзац письма", "Вложенный абзац"]));
    await page.run(`(async () => { scrollTo(0, 1e6); ${SETTLE}${SETTLE} })()`);
    expect(await text("#last")).toBe("번역:Последний абзац письма");
    expect(await page.sent()).toHaveLength(5);
    expect(await text("#letter")).toBe("번역:Здравствуйте, коллеги!번역:Первый абзац письма번역:Второй абзац письма번역:Вложенный абзац번역:Последний абзац письма");
    await page.press("원문 보기");
    expect(await leftovers()).toEqual([]);
  });

  test("a frame's controls keep personal values, wherever the frame stands", async () => {
    page = await openPage(MAIL, `<div class="letter-body"><iframe id="one" style="height:120px"></iframe></div><iframe id="two" style="height:120px"></iframe>`);
    await page.run(`(async () => { for (const { contentDocument } of [one, two]) contentDocument.body.innerHTML = '<button>Адрес: г. Москва, ул. Вымышленная, д. 1, кв. 23</button><button>г. Москва, ул. Вымышленная, д. 1, кв. 23</button><button>Открыть заказ</button>'; ${SETTLE}${SETTLE} })()`);
    expect(all(await page.sent())).toEqual(all(["Адрес:", "Открыть заказ"]));
    expect(await page.run<string>("two.contentDocument.body.textContent")).toBe("번역:Адрес: г. Москва, ул. Вымышленная, д. 1, кв. 23г. Москва, ул. Вымышленная, д. 1, кв. 23번역:Открыть заказ");
  });

  test("the reply key counts on any keyboard, and other keys on a button change nothing", async () => {
    page = await openPage(MAIL, `<h2 class="thread-subject">Счёт за декабрь</h2><button id="go">Ответить</button><input id="field">`);
    const read = (target: string, init: object) => page.run<string>(`(async () => { let read; const see = () => (read = document.querySelector("h2").textContent); document.addEventListener("keydown", see, { once: true });
      ${target}.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...${JSON.stringify(init)} })); await new Promise((done) => setTimeout(done, 60)); return read; })()`);
    for (const init of [{ key: "R", code: "KeyR" }, { key: "к", code: "KeyR" }, { key: "r" }]) expect(await read("document.body", init)).toBe("Счёт за декабрь");
    for (const key of ["Enter", " "]) expect(await read("go", { key })).toBe("Счёт за декабрь");
    for (const key of ["Tab", "ArrowDown", "Escape", "Shift"]) expect(await read("go", { key })).toBe("번역:Счёт за декабрь");
    expect(await read("field", { key: "к", code: "KeyR" })).toBe("번역:Счёт за декабрь");
  });
});

describe("screens about the user, looked at again", () => {
  const PANEL = `<h2>Two steps</h2><label>Password</label><p>Short notice.</p><a href="/help">Read more here</a><button>Save changes</button><span class="link-btn">Copy the code</span>`;

  for (const box of [`<div class="tab-content">`, `<div class="tab-pane">`, `<div class="ant-tabs-tabpane">`, `<aside>`, `<div class="settings-sidebar">`, `<div class="menu-page">`]) {
    test(`texts in ${box} do not hang on the switch for menus, its controls do`, async () => {
      for (const url of ["https://vk.com/settings", "https://trade.jd.com/x"]) {
        page = await openPage(url, `${box}<form>${PANEL}</form>${box.startsWith("<aside") ? "</aside>" : "</div>"}`, MENUS_OFF);
        expect(all(await page.sent())).toEqual(all(["Two steps", "Password", "Short notice."]));
        page.close();
      }
    });
  }

  test("with posts switched off only the controls are left", async () => {
    for (const url of ["https://vk.com/settings", "https://app.notion.com/login"]) {
      page = await openPage(url, `<form><label>Password</label><div id="row">Payment method <button>Change card</button></div><p>Keep these codes in a safe place.</p></form><nav><a>Privacy page</a></nav>`, { settings: { kinds: { posts: false } } });
      expect(all(await page.sent())).toEqual(all(["Change card", "Privacy page"]));
      expect(await text("#row")).toBe("Payment method 번역:Change card");
      page.close();
    }
  });

  test("a control inside a text is left to its own switch while it is hidden or far away too", async () => {
    page = await openPage("https://vk.com/settings", `<div id="row">Payment method <button id="hidden" style="display:none">Change card</button><button style="position:absolute;top:5000px">Remove card</button><a href="/id1000002" style="display:none">Оля Другая</a></div>`, MENUS_OFF);
    expect(await page.sent()).toEqual(["Payment method"]);
    await change({ kinds: { posts: true, menus: true } });
    await page.run(`(async () => { hidden.style.display = ""; ${SETTLE}${SETTLE} })()`);
    expect(all(await page.sent())).toEqual(all(["Payment method", "Change card"]));
    await change({ enabled: false });
    expect(await text("#row")).toBe("Payment method Change cardRemove cardОля Другая");
  });
});

describe("a chat with a shop, looked at again", () => {
  const BODY = `<div class="message-list"><div class="msg-item"><div class="msg-text">这款水杯今天可以发货吗？</div></div></div><button>发送</button>`;
  const ROW = `<ul><li><span class="t1">晴天小猫</span><p class="last-msg">好的，谢谢老板</p></li></ul>`;

  for (const url of ["https://chat.jd.com/index.action", "https://qn.taobao.com/", "https://myseller.taobao.com/home.htm", "https://market.m.taobao.com/app/im/chat/index.html"]) {
    test(`${url}: the list of conversations stays out, the open one does not`, async () => {
      for (const box of ["conversation-list", "session-list", "contact_list", "chat-list", "chatList", "customer-list"]) {
        page = await openPage(url, `<div class="${box}">${ROW}</div>${BODY}`);
        expect([box, all(await page.sent())]).toEqual([box, all(["这款水杯今天可以发货吗？", "发送"])]);
        page.close();
      }
    }, 15_000);
  }

  test("a sidebar of a chat is such a list, one of a seller's office or an order is a menu", async () => {
    for (const box of ["<aside>", '<div class="left-sidebar">']) {
      page = await openPage("https://chat.jd.com/index.action", `${box}${ROW}</${box.slice(1, 4) === "div" ? "div" : "aside"}>${BODY}`);
      expect(all(await page.sent())).toEqual(all(["这款水杯今天可以发货吗？", "发送"]));
      page.close();
    }
    for (const url of ["https://myseller.taobao.com/home.htm", "https://trade.jd.com/x"]) {
      page = await openPage(url, `<aside><ul><li>商品管理</li></ul></aside>`);
      expect(await page.sent()).toEqual(["商品管理"]);
      page.close();
    }
  });

  test("codes and cards in a message are kept", async () => {
    page = await openPage("https://chat.jd.com/index.action", `<div class="msg-text">您的验证码 884213，请勿告诉他人</div><div class="msg-text">退款到 6222 0000 1111 2222 这张卡</div><div class="msg-text">卡号：6222000011112222</div>`);
    const sent = await page.sent();
    expect(sent.filter((each) => /884213|6222|1111|2222/.test(each))).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["您的验证码", "，请勿告诉他人", "退款到", "这张卡", "卡号："]));
  });
});

describe("private messages, looked at again", () => {
  test("VK's list of conversations stays out", async () => {
    page = await openPage("https://vk.com/im", `<div class="ConvoList"><div class="ConvoListItem"><div class="MessageText">Увидимся вечером дома</div></div></div><div class="im-page--dialogs"><div class="MessageText">Другая беседа тут</div></div><div class="ConvoMain"><div class="MessageText">Открытая беседа здесь</div></div>`);
    expect(await page.sent()).toEqual(["Открытая беседа здесь"]);
  });

  const PLACES: [name: string, html: (value: string) => string][] = [
    ["a message", (value) => `<div class="Message"><div class="text-content">${value}</div></div>`],
    ["the pinned message", (value) => `<div class="HeaderPinnedMessage" role="button"><p>${value}</p></div>`],
    ["a preview", (value) => `<div class="EmbeddedMessage"><p>${value}</p></div>`],
    ["a bot's button", (value) => `<div class="InlineButtons"><button>${value}</button></div>`],
  ];
  for (const [name, html] of PLACES) {
    test(`Telegram: personal values in ${name} are kept`, async () => {
      page = await openPage("https://web.telegram.org/a/#1", ["г. Москва, ул. Вымышленная, д. 1, кв. 23", "Номер 138****1234 привязан", "Карта •••• 1234 привязана", "订单号：9876543210123", "收货人：张三丰"].map(html).join(""));
      const sent = await page.sent();
      expect(sent.filter((each) => /Москва|Вымышленная|138|1234|9876|张三丰/.test(each))).toEqual([]);
      expect(sent).toEqual(expect.arrayContaining(["订单号：", "收货人："]));
    });
  }

  test("a press on a preview reads the client's own words", async () => {
    // The client's own style gives it the hand.
    page = await openPage("https://web.telegram.org/a/#1", `<div class="EmbeddedMessage" id="reply" style="cursor:pointer"><div class="message-text"><p class="embedded-text-wrapper">Когда мы встречаемся?</p></div></div>`);
    expect(await page.run<string>(`(() => { let read; reply.addEventListener("click", () => (read = reply.textContent)); reply.querySelector("p").click(); return read; })()`)).toBe("Когда мы встречаемся?");
    await page.run("new Promise((done) => setTimeout(done, 100))");
    expect(await text("#reply")).toBe("번역:Когда мы встречаемся?");
  });
});

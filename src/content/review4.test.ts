import { afterEach, describe, expect, test } from "bun:test";
import { openPage, SETTLE, type Page } from "./testing/browser";

/** Defects found in the fourth review, each reproduced before it was fixed. Every value is made up. */

let page: Page;
afterEach(() => page?.close());
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const SETTINGS = "https://vk.com/settings";
/** Opens a page about the user with one box per line, and gives what was sent for all of them. */
const sentFor = async (lines: readonly string[], url = SETTINGS) => {
  page = await openPage(url, `<style>* { margin: 0; font-size: 11px }</style>${lines.map((line) => `<section>${line}</section>`).join("")}`);
  return page.sent();
};
const leaks = (sent: readonly string[], value: RegExp) => sent.filter((each) => value.test(each));

describe("a value is cut out before a counter is", () => {
  test("cards, phones, codes and addresses that end or begin in digits", async () => {
    const sent = await sentFor([
      "<div>Credit card 4111-2222-3333-4444</div>", "<div>Confirm 090-0000-1234</div>", "<div>Отправлено на 8 (900) 123-45-67</div>", "<div>Recovery code a1b2-5678</div>",
      '<div class="card"><p>12 Madeup Street, Sampletown, ZZ 00000</p></div>', "<button>Use 4111 2222 3333 4444</button>",
    ]);
    expect(leaks(sent, /4111|2222|090|0000|900|123|a1b2|Madeup|Sampletown/)).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["Credit card", "Отправлено на", "Recovery code"]));
  });

  test("the sign and the currency stay with the amount", async () => {
    const sent = await sentFor([
      "<div>实付 ¥1,280.50</div>", "<div>Total: $19.99</div>", "<p>优惠：-¥10</p>", "<p>Discount: -$5</p>", "<p>Charged JPY 1,500 today</p>", "<p>Refund of EUR 20 sent</p>", "<p>Paid ₩15,000 now</p>", "<p>合计 15,000원</p>",
      "<p>Списано 299 р. с карты</p>", "<p>Скидка −1 280,50 ₽</p>", "<p>Fee US$3.50 applied</p>", "<p>割引 -500円</p>", "<p>Total −$1,280.50 USD</p>",
    ]);
    expect(leaks(sent, /[¥$₩₽€원円]|JPY|EUR|USD|US|р\.|[-−]\s*$|\d/)).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["实付", "Total:", "优惠：", "Discount:", "Refund of", "Списано", "с карты", "割引"]));
  });

  test("counters and shortcuts of plain labels are still kept apart", async () => {
    page = await openPage("https://www.toutiao.com/", `<nav><a>全部回复 (363)</a><a>赞 1.2万</a></nav><button>撤销 Ctrl+Z</button>`);
    expect(all(await page.sent())).toEqual(all(["全部回复", "赞", "撤销"]));
  });
});

describe("texts a site's own rules find are guarded on the screens about the user too", () => {
  const VALUE = /张三丰|6222|45\.00|tester@|138|晴天小猫|Madeup|Sampleton/;
  for (const [name, url, html, sent] of [
    ["Zhihu's settings", "https://www.zhihu.com/settings/account", `<div class="RichText"><p>收货人：张三丰</p><p>请核对账户信息。</p><p>卡号 6222000011112222</p></div>`, ["收货人：", "请核对账户信息。"]],
    ["GitHub's billing", "https://github.com/settings/billing", `<div class="markdown-body"><p>Billed to: Jane Sampleton</p><p>12 Madeup Street, Sampletown</p><p>We charge your card every month.</p></div>`, ["We charge your card every month."]],
    ["Weibo's profile", "https://weibo.com/u/1000000001", `<div class="_descText_a1">联系电话：138 0000 1234</div>`, ["联系电话："]],
    ["a payment dialog on Toutiao", "https://www.toutiao.com/article/1/", `<div role="dialog"><h2>支付方式</h2><div class="article-content"><h1>卡号：6222000011112222</h1></div></div><div class="article-content"><h1>页面标题在此</h1></div>`, ["支付方式", "卡号：", "页面标题在此"]],
    ["VK's profile", "https://vk.com/id1000001", `<div data-testid="showmoretext-in">Почта: tester@example.com</div>`, ["Почта:"]],
  ] as const) {
    test(name, async () => {
      page = await openPage(url, html);
      const got = await page.sent();
      expect(leaks(got, VALUE)).toEqual([]);
      expect(got).toEqual(expect.arrayContaining([...sent]));
    });
  }
});

describe("a label reaches its whole value", () => {
  test("across nodes, colons and stars", async () => {
    const sent = await sentFor([
      "<div><span>收货人</span>：<span>小明同学</span></div>", "<label>收货人<span>*</span></label><div>小红同学</div>", "<dl><dt>Full name</dt><dd><span>Jane</span> <span>Sampleton</span></dd></dl>",
      "<dl><dt>收货地址</dt><dd><span>北京市</span><span>朝阳区</span></dd></dl>", "<div><b>Address</b><span>Flat Three</span><span>Oldmill</span></div>", "<h3>Shipping address</h3><div>Jane</div><div>Riverhouse</div><div>Sampletown</div>",
      "<dl><dt>Full name</dt><dd>David Page</dd></dl>", "<dl><dt>Address</dt><dd>New York</dd></dl>", "<dl><dt>Shipping address</dt><dd>42 Broadway, Apt 5, New York, NY 10004.</dd></dl>",
      "<table><tr><th>Name</th><th>Role</th></tr><tr><td><i>Alice</i> <i>Page</i></td><td>Member</td></tr></table>",
    ]);
    expect(leaks(sent, /小明|小红|Jane|Sample|北京|朝阳|Flat|Oldmill|Riverhouse|David|New York|Broadway|Alice/)).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["收货人", "Full name", "收货地址", "Shipping address"]));
  });

  test("passwords, keys, tokens and codes", async () => {
    const sent = await sentFor([
      "<p>Setup key: JBSW Y3DP EHPK 3PXP</p>", "<p>バックアップコード: a1b2-c3d4</p>", "<p>Ваш токен: abcd1234efgh5678</p>", "<dl><dt>Password</dt><dd>correct horse battery</dd></dl>", "<h3>Two-factor key</h3><p>jbsw y3dp ehpk 3pxp</p>",
      "<ul><li>1a2345 6a7890</li></ul>", "<div><span>密钥</span><code></code><span>晴天 小猫 飞行</span></div>", "<p>Enter this in your app: JBSW Y3DP EHPK 3PXP</p>", "<dl><dt>Секретный ключ</dt><dd>синий кит море</dd></dl>",
    ]);
    expect(leaks(sent, /JBSW|jbsw|a1b2|abcd1234|horse|1a2345|晴天|кит/i)).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["Setup key:", "バックアップコード:", "Ваш токен:", "密钥"]));
  });

  test("whoever is paid, and who is signed in", async () => {
    const sent = await sentFor([
      "<p>付款给 个人商户张三</p>", "<p>付款给李小店</p>", "<div><span>收款方</span><span>个人小店张记</span></div>", "<p>Payee: Page Coffee House</p>", "<p>Payment to Jane Sampleton</p>", "<p>Signed in as Jane Sampleton</p>",
    ]);
    expect(leaks(sent, /Jane|Sample|张|李|Coffee|小店/)).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["付款给", "收款方", "Payment to", "Signed in as"]));
  });

  test("in Japanese outside those screens as well", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", `<div class="article-content"><h1>バックアップコード a1b2-c3d4 を保存しました</h1></div>`);
    expect(leaks(await page.sent(), /a1b2/)).toEqual([]);
  });
});

describe("what only explains is still translated", () => {
  test("help beside a label, notices, and headings in capitals", async () => {
    const lines: [html: string, sent: string][] = [
      ["<h3>Password</h3><p>Use at least eight characters and a symbol.</p>", "Use at least eight characters and a symbol."],
      ["<h3>Email</h3><p>We will only use this to contact you.</p>", "We will only use this to contact you."],
      ["<dl><dt>Display name</dt><dd><button>Change name</button></dd></dl>", "Change name"],
      ["<h3>Телефон</h3><p>Укажите номер, чтобы восстановить доступ.</p>", "Укажите номер, чтобы восстановить доступ."],
      ["<h3>昵称</h3><p>昵称每30天只能修改一次。</p>", "昵称每30天只能修改一次。"],
      ["<h3>パスワード</h3><p>8文字以上で入力してください。</p>", "8文字以上で入力してください。"],
      ["<h3>Backup codes</h3><p>Keep them somewhere safe.</p>", "Keep them somewhere safe."],
      ["<p>密码：请输入6到20位字符</p>", "密码：请输入6到20位字符"],
      ["<h2>Privacy Settings</h2>", "Privacy Settings"],
      ["<p>Hello, great news about your plan!</p>", "Hello, great news about your plan!"],
      ["<p>Your account is protected by two steps.</p>", "Your account is protected by two steps."],
      ["<div>USB storage devices</div>", "USB storage devices"],
      ["<label>Имя</label><input><p>Так вас увидят другие люди.</p>", "Так вас увидят другие люди."],
    ];
    expect(await sentFor(lines.map(([html]) => html))).toEqual(expect.arrayContaining(lines.map(([, sent]) => sent)));
  });

  test("posts on a person's page", async () => {
    page = await openPage("https://vk.com/id1000001", `<div data-testid="showmoretext-in">Сегодня мы гуляли по парку и видели белок. Было очень весело!</div>`);
    expect(await page.sent()).toEqual(["Сегодня мы гуляли по парку и видели белок. Было очень весело!"]);
    page.close();
    const posts = ["Привет, друзья! Сегодня встреча", "Продаю велосипед за 5000 ₽, пишите", "Hello, everyone! The new shop is open"];
    page = await openPage("https://vk.com/id1000001", posts.map((post) => `<div data-testid="showmoretext-in">${post}</div>`).join(""));
    expect(all(await page.sent())).toEqual(all(posts));
  });
});

describe("what only looks like a personal value is translated", () => {
  /** No label and no certain shape: names, places, goods, and numbers that count something. */
  const TEXTS = [
    "Jane Sampleton", "Black Friday", "Galaxy S24 Ultra", "Иван Иванов", "Чёрная Пятница", "王者荣耀", "黄金首饰", "佐藤 太郎", "鈴木商店", "北京市朝阳区", "上海市浦东新区周末去哪玩", "улица Ленина сегодня перекрыта", "Top 10 Google Drive tips",
    "Welcome back, Jane Sampleton!", "Здравствуйте, Иван Иванов!", "您好，小明同学", "田中さんの新しい動画", "Более 25000 человек уже с нами", "已有12345人参加活动", "No. 1 best seller", "Альбомы (2024) и клипы", "NEW ARRIVALS", "第3单元 课后练习", "*注意事项",
  ];
  const html = (tag: (text: string) => string) => `<style>* { margin: 0; font-size: 11px }</style>${TEXTS.map(tag).join("")}`;

  for (const [name, url] of [["settings", SETTINGS], ["an order", "https://trade.jd.com/shopping/order/getOrderInfo.action"], ["a profile", "https://vk.com/id1000001"]] as const) {
    test(`on ${name}`, async () => {
      page = await openPage(url, html((each) => `<section><p>${each}</p></section>`));
      const sent = await page.sent();
      expect(TEXTS.filter((each) => !sent.includes(each.replace(/^\*/, "")) && !sent.includes(each))).toEqual([]);
    });
  }

  test("in the posts of a profile, and beside a phone number", async () => {
    page = await openPage("https://vk.com/id1000001", html((each) => `<div data-testid="showmoretext-in">${each}</div>`));
    const sent = await page.sent();
    expect(TEXTS.filter((each) => !sent.includes(each))).toEqual([]);
    page.close();
    const card = await sentFor(["<div><p>Зимние ботинки</p><p>+7 900 000-00-00</p></div>"]);
    expect(card).toEqual(["Зимние ботинки"]);
  });

  test("a section under a heading that could also be a label", async () => {
    const sent = await sentFor(["<h2>Email</h2><p>Weekly digest</p>", "<h2>Phone</h2><p>Never miss a call</p>", "<h2>手机</h2><p>不再错过重要来电</p>", "<div>Name</div><div>Jane</div><div>Dark Mode</div>", '<div class="address-book"><p>Riverside Pickup</p></div>', '<div class="user-panel"><p>Dark Theme</p></div>']);
    expect(sent).toEqual(expect.arrayContaining(["Weekly digest", "Never miss a call", "不再错过重要来电", "Dark Mode", "Riverside Pickup", "Dark Theme"]));
    expect(sent).not.toContain("Jane");
  });
});

describe("typing, pressing and sending", () => {
  const FORM = `<p id="goods">示例水杯大容量带盖款</p><form id="form"><input id="field"><button id="go"><span>提交订单</span></button></form>`;
  const writes = `let writes = 0; const watcher = new MutationObserver((records) => (writes += records.length)); watcher.observe(document.body, { subtree: true, characterData: true });`;

  test("typing in a field does not flip the page, Enter still reads the originals", async () => {
    page = await openPage("https://trade.jd.com/shopping/order/getOrderInfo.action", FORM);
    expect(await text("#goods")).toStartWith("번역:");
    const count = await page.run<number>(`(async () => { ${writes}
      for (const key of ["a", "r", "1", " ", "Backspace"]) for (const type of ["keydown", "keyup"]) field.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
      await new Promise((done) => setTimeout(done, 100)); return writes; })()`);
    expect(count).toBe(0);
    expect(await page.run<string>(`(() => { let read; field.addEventListener("keydown", () => (read = goods.textContent)); field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return read; })()`)).toBe("示例水杯大容量带盖款");
  });

  test("a scan while the originals are lent asks for nothing and undoes nothing", async () => {
    page = await openPage("https://trade.jd.com/shopping/order/getOrderInfo.action", FORM);
    const [asked, shown] = await page.run<[number, string]>(`(async () => { const before = requests.length; const frame = window.requestAnimationFrame; let back; window.requestAnimationFrame = (run) => { (back ??= []).push(run); return 0; };
      go.click(); document.body.append(document.createElement("i")); ${SETTLE} const lent = goods.textContent; back?.forEach((run) => run()); window.requestAnimationFrame = frame; return [requests.length - before, lent + "|" + goods.textContent]; })()`);
    expect(asked).toBe(0);
    expect(shown).toBe("示例水杯大容量带盖款|번역:示例水杯大容量带盖款");
  });

  test("on other sites a sent form and a long button read the originals as well", async () => {
    const long = "Нажимая эту кнопку, вы подтверждаете оплату выбранного тарифа и соглашаетесь с условиями";
    page = await openPage(SETTINGS, `<p id="note">Проверьте данные перед отправкой, потом их нельзя будет поменять никому.</p><form id="form"><input name="a" value="б"><button id="go">${long}</button></form>`);
    expect(await text("#go")).toBe(`번역:${long}`);
    expect(await page.run<string>(`(() => { let read; go.addEventListener("click", () => (read = go.textContent)); go.click(); return read; })()`)).toBe(long);
    await page.run(`new Promise((done) => setTimeout(done, 100))`);
    expect(await page.run<string>(`(() => { let read; form.addEventListener("submit", (event) => { event.preventDefault(); read = note.textContent + JSON.stringify([...new FormData(form)]); }); form.requestSubmit(); return read; })()`)).toBe(
      `Проверьте данные перед отправкой, потом их нельзя будет поменять никому.[["a","б"]]`,
    );
    await page.run(`new Promise((done) => setTimeout(done, 100))`);
    expect(await text("#note")).toStartWith("번역:");
  });

  test("a text can still be selected with the mouse", async () => {
    page = await openPage("https://trade.jd.com/shopping/order/getOrderInfo.action", `<div><p id="note">请在24小时内完成支付，超时订单将自动取消，取消之后优惠券会退回到您的账户，不会影响下次使用，也不会产生额外的费用。</p></div>`);
    const chosen = await page.run<string>(`(async () => { const node = note.firstChild; note.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); getSelection().setBaseAndExtent(node, 4, node, 9);
      note.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); await new Promise((done) => setTimeout(done, 100)); return getSelection().toString(); })()`);
    expect(chosen).toHaveLength(5);
  });
});

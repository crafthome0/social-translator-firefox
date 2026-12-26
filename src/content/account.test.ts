import { afterEach, describe, expect, test } from "bun:test";
import { SITE_IDS } from "../lib/sites";
import { openPage, SETTLE, type Page } from "./testing/browser";

/**
 * Logging in, one's own page, settings, addresses, orders and payment, on every site.
 * What identifies a person stays as it is, now that these screens are no longer closed as a
 * whole. Every name, number, address and code here is made up.
 */

let page: Page;
afterEach(() => page?.close());
const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);

interface Words {
  sent: string[];
  html: string;
}
/** One screen per language: labels, help, tabs and buttons, with personal values in every place they can stand. */
const LANGUAGES: Record<"zh" | "ja" | "ru" | "en", Words> = {
  zh: {
    sent: ["账号设置", "个人资料", "修改密码", "您可以在这里修改账号信息。", "昵称", "手机号", "邮箱：", "收货地址", "编辑", "订单编号：", "支付方式", "招商银行 储蓄卡", "保存", "备用验证码", "请妥善保管这些代码。", "姓名", "登录密码", "张三丰"], // The last has no label.
    html: `<h1>账号设置</h1><ul><li role="tab">个人资料</li><li role="tab">修改密码</li></ul><p>您可以在这里修改账号信息。</p>
      <dl><dt>昵称</dt><dd>小明同学</dd><dt>手机号</dt><dd>138 0000 1234</dd></dl><div>邮箱：tester@example.com</div>
      <div class="row"><b>收货地址</b><p>浙江省杭州市西湖区文三路1号示例小区2栋301室</p><span>张三丰</span><button>编辑</button></div><div>订单编号：2026010212345</div>
      <div><h3>支付方式</h3><span>招商银行 储蓄卡（1234）</span></div><form><label>姓名</label><input value="李小明"><label>登录密码</label><input type="password" value="secret-1"><button>保存</button></form>
      <section><h3>备用验证码</h3><p>请妥善保管这些代码。</p><ol><li>a1b2-c3d4</li><li>8765 4321</li></ol></section>`,
  },
  ja: {
    sent: ["アカウント設定", "プロフィール", "パスワード変更", "ここで登録情報を変更できます。", "ニックネーム", "電話番号", "メールアドレス：", "お届け先", "編集する", "注文番号：", "お支払い方法", "クレジットカード", "保存する", "バックアップコード", "安全な場所に保管してください。", "氏名", "パスワード"],
    html: `<h1>アカウント設定</h1><ul><li role="tab">プロフィール</li><li role="tab">パスワード変更</li></ul><p>ここで登録情報を変更できます。</p>
      <dl><dt>ニックネーム</dt><dd>はなこ</dd><dt>電話番号</dt><dd>090-0000-1234</dd></dl><div>メールアドレス：tester@example.com</div>
      <div class="row"><b>お届け先</b><p>〒100-0000 東京都千代田区架空町1-2-3 見本マンション405</p><span>佐藤 花子</span><button>編集する</button></div><div>注文番号：2026010212345</div>
      <div><h3>お支払い方法</h3><span>クレジットカード（1234）</span></div><form><label>氏名</label><input value="佐藤 花子"><label>パスワード</label><input type="password" value="secret-1"><button>保存する</button></form>
      <section><h3>バックアップコード</h3><p>安全な場所に保管してください。</p><ol><li>a1b2-c3d4</li><li>8765 4321</li></ol></section>`,
  },
  ru: {
    sent: ["Настройки аккаунта", "Профиль", "Сменить пароль", "Здесь можно изменить свои данные.", "Имя пользователя", "Телефон", "Почта:", "Адрес доставки", "Изменить", "Номер заказа:", "Способ оплаты", "Банковская карта", "Сохранить", "Резервные коды", "Храните эти коды в надёжном месте.", "Имя и фамилия", "Пароль"],
    html: `<h1>Настройки аккаунта</h1><ul><li role="tab">Профиль</li><li role="tab">Сменить пароль</li></ul><p>Здесь можно изменить свои данные.</p>
      <dl><dt>Имя пользователя</dt><dd>Ванечка</dd><dt>Телефон</dt><dd>+7 900 000-12-34</dd></dl><div>Почта: tester@example.com</div>
      <div class="row"><b>Адрес доставки</b><p>г. Москва, ул. Вымышленная, д. 1, кв. 23</p><span>Иван Выдуманный</span><button>Изменить</button></div><div>Номер заказа: 2026010212345</div>
      <div><h3>Способ оплаты</h3><span>Банковская карта (1234)</span></div><form><label>Имя и фамилия</label><input value="Иван Выдуманный"><label>Пароль</label><input type="password" value="secret-1"><button>Сохранить</button></form>
      <section><h3>Резервные коды</h3><p>Храните эти коды в надёжном месте.</p><ol><li>a1b2-c3d4</li><li>8765 4321</li></ol></section>`,
  },
  en: {
    sent: ["Account settings", "Public profile", "Change password", "You can change your details here.", "Display name", "Phone number", "Email:", "Shipping address", "Edit address", "Order number:", "Payment method", "Credit card", "Save changes", "Backup codes", "Keep these codes in a safe place.", "Full name", "Password"],
    html: `<h1>Account settings</h1><ul><li role="tab">Public profile</li><li role="tab">Change password</li></ul><p>You can change your details here.</p>
      <dl><dt>Display name</dt><dd>Sunny Jane</dd><dt>Phone number</dt><dd>+1 555-000-1234</dd></dl><div>Email: tester@example.com</div>
      <div class="row"><b>Shipping address</b><p>12 Madeup Street, Sampletown, ZZ 00000</p><span>Jane Sampleton</span><button>Edit address</button></div><div>Order number: 2026010212345</div>
      <div><h3>Payment method</h3><span>Credit card (1234)</span></div><form><label>Full name</label><input value="Jane Sampleton"><label>Password</label><input type="password" value="secret-1"><button>Save changes</button></form>
      <section><h3>Backup codes</h3><p>Keep these codes in a safe place.</p><ol><li>a1b2-c3d4</li><li>8765 4321</li></ol></section>`,
  },
};
const PERSONAL =
  /小明|138|1234|tester|浙江|文三|20260102|李小|secret|a1b2|8765|はなこ|090-|東京都|架空町|佐藤|花子|Ванечка|\+7|Москва|Вымышленная|Выдуманный|Sunny|Jane|555|Madeup|Sampleton|번역/;

/** Where each site has such a screen, and the box it is in where the address does not say so. */
const SCREENS: Record<string, [url: string, language: keyof typeof LANGUAGES, box?: string][]> = {
  discord: [["https://discord.com/login", "en"], ["https://discord.com/channels/1/2", "en", '<div class="standardSidebarView_a1">'], ["https://discord.com/channels/1/2", "ja", '<div role="dialog" class="modal_b2">']],
  x: [["https://x.com/settings/account", "en"], ["https://x.com/i/flow/login", "ja"]],
  notion: [["https://www.notion.so/Plan-0123456789abcdef0123456789abcdef", "en", '<div role="dialog">'], ["https://app.notion.com/login", "en"]],
  github: [["https://github.com/settings/profile", "en"], ["https://github.com/organizations/example/settings/billing", "en"], ["https://github.com/login", "en"]],
  telegram: [["https://web.telegram.org/a/", "en", '<div id="Settings">'], ["https://web.telegram.org/k/", "ru", '<div class="settings-container">']],
  telegraph: [["https://telegra.ph/x-01-02", "en", '<div role="dialog">']],
  douyin: [["https://www.douyin.com/user/self", "zh"]],
  xiaohongshu: [["https://www.xiaohongshu.com/user/profile/aaaa", "zh"], ["https://www.rednote.com/login", "zh"]],
  bilibili: [["https://account.bilibili.com/account/home", "zh"], ["https://passport.bilibili.com/login", "zh"], ["https://space.bilibili.com/1", "zh"]],
  qqnews: [["https://news.qq.com/", "zh", '<div class="login-modal">']],
  toutiao: [["https://www.toutiao.com/c/user/token/aaaa/", "zh"], ["https://sso.toutiao.com/login/", "zh"]],
  weibo: [["https://weibo.com/u/1000000001", "zh"], ["https://account.weibo.com/set/index", "zh"], ["https://passport.weibo.com/sso/signin", "zh"]],
  tieba: [["https://tieba.baidu.com/home/main?id=1", "zh"], ["https://passport.baidu.com/v2/", "zh"]],
  weixin: [["https://mp.weixin.qq.com/cgi-bin/loginpage", "zh"], ["https://wx.qq.com/", "zh", '<div class="login_box">']],
  tencentdocs: [["https://docs.qq.com/desktop", "zh", '<div role="dialog">']],
  zhihu: [["https://www.zhihu.com/settings/account", "zh"], ["https://www.zhihu.com/signin", "zh"], ["https://www.zhihu.com/people/tester-a", "zh"]],
  taobao: [["https://member1.taobao.com/member/fresh/deliver_address.htm", "zh"]],
  jd: [["https://home.jd.com/", "zh"]],
  niconico: [["https://account.nicovideo.jp/login", "ja"], ["https://www.nicovideo.jp/my", "ja"], ["https://www.nicovideo.jp/user/1", "ja"]],
  yahoojapan: [["https://accounts.yahoo.co.jp/profile", "ja"], ["https://login.yahoo.co.jp/config/login", "ja"]],
  mailru: [["https://id.mail.ru/profile", "ru"], ["https://e.mail.ru/settings", "ru"], ["https://account.mail.ru/login", "ru"]],
  vk: [["https://vk.com/id1000001", "ru"], ["https://vk.com/settings", "ru"], ["https://id.vk.com/account/", "ru"], ["https://vk.com/edit", "ru"]],
  dzen: [["https://dzen.ru/profile/editor", "ru"], ["https://passport.yandex.ru/auth", "ru"]],
  vcru: [["https://vc.ru/settings", "ru"], ["https://vc.ru/popular", "ru", '<div class="modal-window">']],
};

test("every site has such a screen here", () => expect(Object.keys(SCREENS).sort()).toEqual([...SITE_IDS].sort()));

describe("screens about the user are translated, except what identifies a person", () => {
  for (const [id, screens] of Object.entries(SCREENS)) {
    for (const [url, language, box] of screens) {
      test(`${id} ${url} ${box ?? ""}`, async () => {
        const { html, sent } = LANGUAGES[language];
        // Tall enough lists are not needed: all of it is within a screen of the reader.
        const small = `<style>body { font-size: 11px; line-height: 1.1 } h1, h3, p, ul, ol, dl { margin: 1px }</style>`;
        page = await openPage(url, small + (box ? `${box}${html}</div>` : html));
        const got = await page.sent();
        expect(got.filter((each) => PERSONAL.test(each))).toEqual([]);
        // Single English words such as "Email" may be left out where they stand in the text.
        expect(all(got)).toEqual(all(sent));
        // The site draws the values anew while the labels around them are translated.
        await page.run(`(async () => { for (const { node } of initialTree) if (node.nodeType === 3 && node.isConnected && ${PERSONAL}.test(node.data) && !node.data.includes("번역")) node.replaceWith(node.data); document.body.append(document.createElement("i")); ${SETTLE}${SETTLE} })()`);
        expect((await page.sent()).filter((each) => PERSONAL.test(each))).toEqual([]);
        expect(await page.run<string[]>(`[...document.querySelectorAll("input")].map((el) => el.value)`)).toContain("secret-1");
        await page.press("원문 보기");
        expect((await page.run<string[]>(`changes("text")`)).filter((change) => !/^(?:added|removed) (?:I<i>|#text)/.test(change))).toEqual([]);
      }, 15_000);
    }
  }
});

describe("on these screens", () => {
  test("a press reads the page's own words, and a form sends what it would have", async () => {
    page = await openPage("https://vk.com/settings", `<form id="form"><label>Имя</label><input name="name" value="Иван"><select name="lang"><option>Русский язык</option></select><button id="go" name="act"><i></i><span>Сохранить изменения</span></button></form>`);
    expect(await text("#go")).toBe("번역:Сохранить изменения");
    expect(await page.run<string>(`(() => { let out; go.addEventListener("click", () => (out = go.textContent)); form.addEventListener("submit", (e) => { e.preventDefault(); out += JSON.stringify([...new FormData(form, e.submitter)]); }); go.firstChild.click(); form.requestSubmit(go); return out; })()`)).toBe(
      `Сохранить изменения${JSON.stringify([["name", "Иван"], ["lang", "Русский язык"], ["act", ""]])}`,
    );
  });

  test("the person a profile is about is translated like any text, links to other people are not", async () => {
    page = await openPage("https://vk.com/id1000001", "");
    await page.run(`(async () => { document.title = "Ваня Выдуманный"; document.body.innerHTML = '<h1><span>Ваня</span> <div>Выдуманный</div></h1><div>День рождения:</div><a href="/friends">Мои друзья</a><a href="/id1000002">Оля Другая</a><p>Родной город: Примерск</p>'; ${SETTLE} })()`);
    expect(all(await page.sent())).toEqual(all(["Ваня", "Выдуманный", "День рождения:", "Мои друзья", "Родной город: Примерск"]));
  });

  test("a sentence with that name in it is not taken apart", async () => {
    for (const [url, title, html, sent] of [
      ["https://vk.com/id1000001", "Павел Выдуманный", `<p>Павел ещё не добавил фотографии</p><a href="/wall1000001?own=1" role="tab">Посты Павла</a><a href="/gifts1000001">Подарки</a>`, ["Павел ещё не добавил фотографии", "Посты Павла", "Подарки"]],
      ["https://space.bilibili.com/1", "晴天小猫的个人空间-晴天小猫个人主页-哔哩哔哩视频", `<p>晴天小猫还没有投稿视频</p>`, ["晴天小猫还没有投稿视频"]],
      ["https://www.nicovideo.jp/user/1000001", "はなこ - ニコニコ", `<p>はなこさんの投稿動画</p>`, ["はなこさんの投稿動画"]],
      ["https://vk.com/id1000001", "Jane Sampleton | VK", `<p>Jane's photos and videos</p>`, ["Jane's photos and videos"]],
    ] as const) {
      page = await openPage(url, "");
      await page.run(`(async () => { document.title = ${JSON.stringify(title)}; document.body.innerHTML = ${JSON.stringify(html)}; ${SETTLE} })()`);
      expect(all(await page.sent())).toEqual(all(sent));
      page.close();
    }
  });

  test("a masked number, an account and a token are cut out of the sentence, a greeting is left whole", async () => {
    page = await openPage("https://vk.com/settings", [
      "Здравствуйте, Иван!", "Код отправлен на номер +7 *** ***-12-34.", "Вы вошли как tester_a", "Токен доступа: ghp_0123456789abcdefghijABCDEFGHIJ", "ID 100000001", "佐藤さん、ようこそ", "Welcome back, Jane!",
    ].map((line) => `<p>${line}</p>`).join(""));
    const sent = await page.sent();
    expect(sent.filter((each) => /12-34|\*|tester_a|ghp_|0123|100000001/.test(each))).toEqual([]);
    expect(sent).toEqual(expect.arrayContaining(["Здравствуйте, Иван!", "Код отправлен на номер", "Вы вошли как", "Токен доступа:", "佐藤さん、ようこそ", "Welcome back, Jane!"]));
  });

  test("a nickname without any label is known by the field it is in, and by nothing else", async () => {
    page = await openPage("https://www.zhihu.com/settings/account", `<header><button><img alt="" src="data:,"><span>晴天小猫</span></button><div class="AppHeader-userInfo"><a href="/x"><b>雨天小狗</b></a></div></header>
      <nav><a>账号安全</a><a>海边的风</a></nav><label>简介名称</label><input value="海边的风"><p>海边的风</p><p>晴天小猫</p>`);
    expect(all(await page.sent())).toEqual(all(["账号安全", "简介名称", "晴天小猫", "雨天小狗"]));
  });

  test("beside documents and mail they are changed in place, not listed in the panel", async () => {
    page = await openPage("https://app.notion.com/login", `<p>Use an organization email to easily collaborate with the people you work with.</p>`);
    expect(await text("p")).toStartWith("번역:");
    expect(await page.panel()).toEqual([]);
  });

  test("the tabs of a person's page are read, links to other people are not", async () => {
    page = await openPage("https://www.nicovideo.jp/user/1000001", "");
    await page.run(`(async () => { document.title = "架空さん - ニコニコ"; document.body.innerHTML = '<a href="/user/1000001">架空</a><nav><a href="/user/1000001/mylist">マイリスト</a><a href="/user/1000001/video">動画・シリーズ</a><a href="/user/1000002">別の人物</a></nav>'; ${SETTLE} })()`);
    expect(all(await page.sent())).toEqual(all(["架空", "マイリスト", "動画・シリーズ"]));
  });

  test("documents, folders and conversations keep their names", async () => {
    page = await openPage("https://e.mail.ru/settings", `<nav><a href="/1000001/">Моя папка</a></nav><div class="letter-list"><p>Тема личного письма</p></div><p>Настройте свой ящик</p>`);
    expect(await page.sent()).toEqual(["Настройте свой ящик"]);
  });

  test("a public page is read as before", async () => {
    page = await openPage("https://www.toutiao.com/article/1/", `<main><h1>页面里别的标题</h1><p>页面里别的文字</p></main><form><input type="search"><p>搜索说明文字</p></form>`);
    expect(await page.sent()).toEqual([]);
  });
});

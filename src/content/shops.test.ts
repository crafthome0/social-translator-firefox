import { afterEach, describe, expect, test } from "bun:test";
import { SITE_ADAPTERS } from "./platforms/sites";
import { openPage, SETTLE, type Page } from "./testing/browser";

/** Every name, number and address here is made up. None of these screens could be opened without an account. */

let page: Page;
afterEach(() => page?.close());

const all = (texts: readonly string[]) => [...texts].sort();
const text = (selector: string) => page.run<string>(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const PERSONAL = /测试人|小明的昵称|138|浙江|西湖|文三|tb_|6222|310101|9876543210|买家秀秀/;

const SCREENS: [name: string, url: string, html: string, sent: string[]][] = [
  ["logging in", "https://login.taobao.com/havanaone/login/login.htm",
    `<div class="login-box"><a class="password-login-tab-item">密码登录</a><form><label for="u">账号名</label><input id="u" value="小明的昵称"><label>登录密码</label><input type="password" value="密码内容"><button type="submit">登录</button></form><div class="forget-password-btn">忘记密码</div><p>请勿向他人透露验证码，谨防诈骗。</p><div class="user-nick">小明的昵称</div></div>`,
    ["密码登录", "账号名", "登录密码", "登录", "忘记密码", "请勿向他人透露验证码，谨防诈骗。"]],
  ["logging in at JD", "https://passport.jd.com/new/login.aspx",
    `<div class="login_type_tab_item">个人用户登录</div><div class="qrcode-text">手机扫码安全登录</div><div class="qrcode-desc-tip">打开<b>京东APP</b>点左上角扫一扫</div><a class="btn-img btn-entry">登录</a><p>你好，李小明，上次在此登录</p>`,
    ["个人用户登录", "手机扫码安全登录", "打开", "京东APP", "点左上角扫一扫", "登录", "你好，李小明，上次在此登录"]],
  ["the cart", "https://cart.taobao.com/cart.htm",
    `<h2>购物车（全部 2）</h2><div class="item"><a href="//item.taobao.com/item.htm?id=1">示例水杯大容量带盖款</a><div class="sku">颜色分类：示例蓝</div><span>¥45.00</span><a class="btn-del">删除</a></div><div class="sum">合计（不含运费）</div><div class="btn-submit">结 算</div>`,
    ["购物车（全部 2）", "示例水杯大容量带盖款", "颜色分类：示例蓝", "删除", "合计（不含运费）", "结 算"]],
  ["orders, as a table", "https://order.jd.com/center/list.action",
    `<table><tr><th>订单详情</th><th>收货人</th><th>金额</th><th>操作</th></tr><tr><td><span>订单号：9876543210123</span><a>示例耳机无线降噪款</a></td><td>测试人</td><td>¥99.00</td><td><a>查看物流</a></td></tr></table><div>运单号：SF9876543210</div>`,
    ["订单详情", "收货人", "金额", "操作", "订单号：", "示例耳机无线降噪款", "查看物流", "运单号："]],
  ["addresses", "https://member1.taobao.com/member/fresh/deliver_address.htm",
    `<h1>收货地址</h1><ul><li>收货人：张三丰</li><li>手机号码：138****1234</li><li><b>详细地址</b><span>文三路示例大厦五层</span></li></ul>
      <div class="card"><div><span>张三丰</span><span>13800001234</span></div><p>浙江省杭州市西湖区文三路1号示例小区2栋301室</p><button>设为默认地址</button><a>修改</a></div>
      <dl><dt>联系人</dt><dd>李小明</dd></dl><p>最多可保存20个收货地址。</p>`,
    ["收货地址", "收货人：", "手机号码：", "详细地址", "设为默认地址", "修改", "联系人", "最多可保存20个收货地址。", "张三丰"]],
  ["checking out", "https://trade.jd.com/shopping/order/getOrderInfo.action",
    `<h3>确认订单信息</h3><div class="consignee-item"><em>测试人</em> <em>公司</em></div><div class="tip">寄送至 浙江省 杭州市 西湖区 文三路1号 测试人 138****1234</div><div>李小明</div><label><input type="radio" name="pay" value="online">在线支付</label>
      <select><option>工作日送货</option></select><div class="notice">请在24小时内完成支付，超时订单将自动取消。</div><button id="submit"><i></i><span>提交订单</span></button>`,
    ["确认订单信息", "公司", "李小明", "寄送至", "在线支付", "请在24小时内完成支付，超时订单将自动取消。", "提交订单"]],
  ["paying", "https://cashier.alipay.com/standard/lightpay/lightPayCashier.htm",
    `<li>您好，欢迎使用支付宝付款！</li><div>账户名：小明的昵称</div><div>交易将在15分钟后关闭，请及时付款！</div><div>收款方：<span>示例小店铺</span></div><div><label>储蓄卡</label><span>6222 0000 1111 2222</span></div><div>持卡人 *三丰</div><div>身份证号：310101199001011234</div><button>确认付款</button><p>验证码已发送至138****1234，请注意查收。</p>`,
    ["您好，欢迎使用支付宝付款！", "账户名：", "交易将在15分钟后关闭，请及时付款！", "收款方：", "储蓄卡", "持卡人", "身份证号：", "确认付款", "验证码已发送至", "，请注意查收。"]],
];

describe("shop screens about the user are translated, except what identifies a person", () => {
  for (const [name, url, html, sent] of SCREENS) {
    test(name, async () => {
      page = await openPage(url, html);
      expect(all(await page.sent())).toEqual(all(sent));
      expect((await page.sent()).filter((each) => PERSONAL.test(each))).toEqual([]);
      // Again once the labels are translated and the page draws the values anew.
      await page.run(`(async () => { for (const { node } of initialTree) if (node.nodeType === 3 && /张三丰|测试人|李小明|小明的昵称|文三|示例小店铺/.test(node.data) && node.isConnected) node.replaceWith(node.data.replaceAll("번역:", "").replace(/李小明/, "李小红").replace("测试人", "测试员")); document.body.append(document.createElement("i")); ${SETTLE}${SETTLE} })()`);
      expect((await page.sent()).filter((each) => PERSONAL.test(each) || /测试员|번역/.test(each) || (each.includes("李小红") && !sent.some((line) => line.includes("李小明"))))).toEqual([]);
      const writes = await page.run<number>(`(async () => { let count = 0; new MutationObserver((records) => (count += records.length)).observe(document.body, { subtree: true, characterData: true });
        for (let round = 0; round < 3; round += 1) { document.body.append(document.createElement("i")); await new Promise((done) => setTimeout(done, 320)); } return count; })()`);
      expect(writes).toBe(0);
    }, 15_000);
  }

  test("fields and choices keep their values, and every text comes back", async () => {
    for (const [, url, html] of SCREENS) {
      page = await openPage(url, html);
      expect(await page.run<string[]>(`[...document.querySelectorAll("input, option")].map((el) => el.value)`)).toEqual(
        await page.run<string[]>(`(() => { const was = document.createElement("div"); was.innerHTML = initialHtml; return [...was.querySelectorAll("input, option")].map((el) => el.value); })()`),
      );
      expect((await page.run<string[]>("changes()")).filter((change) => !change.startsWith("added I"))).toEqual([]);
      await page.press("원문 보기");
      expect(await page.run<string[]>(`changes("text")`)).toEqual([]);
      page.close();
    }
  }, 20_000);

  test("also in a box without height, as around a floating link", async () => {
    page = await openPage("https://passport.jd.com/new/login.aspx", `<div><a style="float:right">登录页面，改进建议</a></div>`);
    expect(await page.sent()).toEqual(["登录页面，改进建议"]);
  });

  test("Alipay: amounts, cards, accounts and the payee stay, the words around them do not", async () => {
    page = await openPage(
      "https://excashier.alipay.com/standard/auth.htm",
      `<div><p>本次共支付45.00元，其中运费10元，请核对后再付款。</p><p>¥1,280.50</p></div><section><div>招商银行 储蓄卡（1234）</div><div>付款账户尾号5678，单笔限额5,000.00元</div></section>
        <section><div>支付宝账户：tester@example.com</div><div>付款给 示例商家李某</div><div>收款人：李小明</div><div>交易号：2026010222001000000000000001</div></section>
        <section><h4>输入6位数字支付密码</h4><input type="password" name="pw" value="123456"><input autocomplete="one-time-code" value="654321"></section><section><div class="logon-id">小明的昵称</div></section>`,
    );
    const sent = await page.sent();
    expect(sent.filter((each) => /45|1,280|5,000|10元|1234|5678|tester|示例商家|李小明|2026|小明/.test(each))).toEqual([]);
    expect(all(sent)).toEqual(all(["本次共支付", "，其中运费", "，请核对后再付款。", "招商银行 储蓄卡", "付款账户尾号", "，单笔限额", "支付宝账户：", "付款给", "收款人：", "交易号：", "输入6位数字支付密码"]));
    expect(await text("p")).toBe("번역:本次共支付45.00元번역:，其中运费10元번역:，请核对后再付款。");
    expect(await page.run<string[]>(`[...document.querySelectorAll("input")].map((el) => el.value)`)).toEqual(["123456", "654321"]);
  });

  test("Alipay's payment hosts, which come with a number, and none of its others", () => {
    const at = (host: string) => SITE_ADAPTERS.filter((site) => site.matches(new URL(`https://${host}/standard/x.htm`))).map((site) => site.id);
    for (const host of ["cashier.alipay.com", "excashier.alipay.com", "cashierea179.alipay.com", "cashieret2.alipay.com", "cashiersa127.alipay.com"]) expect([host, at(host)]).toEqual([host, ["taobao"]]);
    for (const host of ["www.alipay.com", "my.alipay.com", "auth.alipay.com", "consumeprod.alipay.com", "cashier.alipay.com.example.com", "cashierea179.alipay.com.example.com", "xcashierea179.alipay.com"]) expect([host, at(host)]).toEqual([host, []]);
  });

  test("a chat with a shop, and a seller's own office, belong to it as well", () => {
    for (const url of ["https://chat.jd.com/index.action", "https://market.m.taobao.com/app/im/chat/index.html", "https://myseller.taobao.com/home.htm", "https://qn.taobao.com/"])
      expect(SITE_ADAPTERS.filter((site) => site.matches(new URL(url)))).toHaveLength(1);
  });
});

describe("names that only look like the shop's words, and the other way round", () => {
  test("in one line", async () => {
    page = await openPage("https://trade.jd.com/x", ["*手机号码", "必填*", "张**", "*某某", "您好，王小二", "买家：登录小能手", "订单编号：1234567890 下单时间：2026-01-02", "白色 大号", "金额", "Hi~ 欢迎来到京东"].map((line, index) => `<div id="l${index}">${line}</div>`).join("") + `<div style="clear:both">${"<br>".repeat(3)}</div>`);
    expect(all(await page.sent())).toEqual(all(["*手机号码", "必填*", "张**", "*某某", "您好，王小二", "买家：", "订单编号：", // Its last number is kept like a counter.
      "下单时间：2026-01-", "白色 大号", "金额", "Hi~ 欢迎来到京东"]));
  });
});

describe("ordering and paying work on the page's own words", () => {
  test("Alipay's button and form as well", async () => {
    page = await openPage("https://cashierea100.alipay.com/standard/lightpay/lightPayCashier.htm", `<div id="sum">应付金额：<b>45.00</b>元</div><form id="form"><input name="amount" value="45.00"><input type="password" name="pw" value="123456"><button id="go" name="act" value="pay"><i></i><span>确认付款</span></button></form>`);
    expect(await text("#go")).toBe("번역:确认付款");
    expect(await page.run<string>(`(() => { let out; go.addEventListener("click", () => (out = go.textContent + sum.textContent)); form.addEventListener("submit", (event) => { event.preventDefault(); out += JSON.stringify([...new FormData(form, event.submitter)]); }); go.firstChild.click(); form.requestSubmit(go); return out; })()`)).toBe(
      `确认付款应付金额：45.00元${JSON.stringify([["amount", "45.00"], ["pw", "123456"], ["act", "pay"]])}`,
    );
  });

  const html = `<div id="goods">示例水杯大容量带盖款</div><form id="form"><input name="note" value="请放门口"><input type="hidden" name="token" value="提交订单"><select name="time"><option>工作日送货</option></select>
      <button id="go" name="act"><i id="icon"></i><div><span>提交订单</span></div></button></form><a id="pay" class="btn">确认付款</a><div id="buy" class="btn-buy"><em>立即购买</em></div>`;

  test("a press anywhere on the button, with a mouse or a key, reads the originals", async () => {
    page = await openPage("https://trade.jd.com/shopping/order/getOrderInfo.action", html);
    expect(await text("#go")).toContain("번역:提交订单");
    await page.run(`window.read = [], ["go", "pay", "buy"].forEach((id) => ["pointerdown", "mousedown", "click", "keydown"].forEach((type) => window[id].addEventListener(type, () => read.push(goods.textContent + "|" + window[id].textContent.trim()))))`);
    await page.run(`icon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), go.addEventListener("click", (e) => e.preventDefault()), icon.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })), go.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), pay.click(), buy.click()`);
    expect(await page.run<string[]>("read")).toEqual([...Array(4).fill("示例水杯大容量带盖款|提交订单"), "示例水杯大容量带盖款|确认付款", "示例水杯大容量带盖款|立即购买"]);
    await page.run(`new Promise((done) => setTimeout(done, 100))`);
    expect(await text("#pay")).toBe("번역:确认付款");
  });

  test("a form sends what it would have sent", async () => {
    page = await openPage("https://trade.jd.com/shopping/order/getOrderInfo.action", html);
    const submitted = await page.run<string>(`(() => { let out; form.addEventListener("submit", (event) => { event.preventDefault(); out = JSON.stringify([...new FormData(form, event.submitter)]) + goods.textContent; }); form.requestSubmit(go); return out; })()`);
    expect(submitted).toBe(`${JSON.stringify([["note", "请放门口"], ["token", "提交订单"], ["time", "工作日送货"], ["act", ""]])}示例水杯大容量带盖款`);
  });
});

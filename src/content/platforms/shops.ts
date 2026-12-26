import { originalOf } from "../inplace";
import type { SiteSpec } from "./site";
import { CONTROL, type Target } from "./types";

/**
 * Taobao with Alipay, and JD, whose screens for logging in, the cart, orders, addresses and paying are
 * translated like the rest, except for what identifies a person.
 *
 * Nearly all of those screens need an account, so their markup is not known. Personal values
 * are therefore told in three ways that do not depend on it: by the label in front of them or
 * above their column, by their shape, and by standing beside a phone number or an address.
 * When in doubt a text stays as it is.
 */

/** Hosts and paths of those screens, and the titles of the ones not known here. */
const SCREENS =
  /^[^/]*(?:login|passport|cart|buy|trade|order|refund|address|pay|cash|member|account|secur|safe|wuliu|logistic|favorite|coupon|wallet|invoice|ivc)[^/]*\/|^(?:i|t|my\w*|home|details?|reg|jr)\.(?:taobao|jd)\.com|\/(?:cart|login|orders?|trade|buy|pay\w*|checkout|address|member|account|settings)(?:[/._-]|$)/i;
const SCREEN_TITLES = /登录|登錄|注册|购物车|購物車|订单|訂單|收货地址|结算|收银台|支付|付款|我的(?:淘宝|京东)|账[号户]|已买到/;
const isScreen = (): boolean => {
  const { hostname, pathname } = new URL(location.href);
  return SCREENS.test(hostname + pathname) || SCREEN_TITLES.test(document.title);
};

/** Conversations with a shop, and a seller's own office with its customers. */
const CLOSED = /^[^/]*(?:chat|dongdong|msg|message|seller)[^/]*\/|^(?:im|qn)\.|\/(?:im|chat)\//i;

// --- The words shops use themselves ---

const WORDS =
  "收货地址 收货人 收件人 收货 收件 详细地址 所在地区 地址 地区 街道 手机号码 手机号 手机 电话 号码 邮政编码 邮编 邮箱 联系人 联系方式 联系 真实姓名 姓名 " +
  "身份证 证件 账号 帐号 账户 帐户 用户名 用户 会员 昵称 登录 登錄 注册 密码 验证码 验证 短信 扫码 忘记 修改 编辑 删除 添加 新增 使用 设为 默认 保存 取消 确认 确定 提交 选择 " +
  "更换 切换 管理 查看 关闭 返回 继续 刷新 复制 搜索 搜同款 请 填写 输入 必填 订单 下单 编号 交易 支付 付款 收款 银行卡 储蓄卡 信用卡 银行 余额 花呗 白条 分期 发票 抬头 税号 配送 送货 快递 物流 运单 运费 " +
  "包裹 发货 退款 退货 换货 售后 评价 申请 商品 宝贝 规格 颜色 尺码 单价 数量 小计 合计 总计 总价 金额 实付 应付 优惠券 优惠 满减 折扣 红包 积分 淘金币 京豆 更多 全部 展开 收起 客服 帮助 反馈 " +
  "购物车 结算 结 算 立即购买 立即 购买 加入 收藏 店铺 公司 学校 学生 首页 我的 淘宝 京东 天猫 支付宝 微信 在线 方式 时间 日期 状态 操作 详情 信息 备注 留言 提醒 通知 安全 服务 协议 隐私 声明 " +
  "你好 您好 欢迎 免费 新人 福利 待付款 待发货 待收货 待评价 已完成 已取消 高级 任意 万元 金币 马上 向上 向下 上一页 下一页";
const BY_LENGTH = [...new Set(WORDS.split(" "))].filter((word) => word.length > 1 || word === "请").sort((a, b) => b.length - a.length);
const WORD = new RegExp(BY_LENGTH.join("|"), "g");
const FILLER = /[^\p{L}]|[亲您的我已未在为一个和与及或到了是中请]/gu;

/** Whether a text is mostly the shop's own wording. A name beside a label never is. */
function isWording(text: string): boolean {
  const letters = text.replace(FILLER, "");
  return letters.replace(WORD, "").length * 5 <= letters.length * 2;
}

// --- What identifies a person ---

const LABEL =
  "收货人(?:姓名)?|收件人(?:姓名)?|寄件人|联系人|持卡人|购买人|买家(?:昵称|姓名)?|[付收]款[方人]|对方(?:账[号户])?|(?:真实)?姓名|昵称|会员名|用户名|登录名|(?:淘宝|京东|支付宝|会员|登录|付款|收款)?[账帐][号户]名?|" +
  "(?:收货|收件|配送|详细|送货)?地址|所在地区|邮政编码|邮编|(?:联系)?(?:电话|方式)|手机(?:号码?)?|(?:电子)?邮箱|(?:银行)?卡号|(?:身份证|证件)(?:号码?)?|(?:订单|交易|运单|快递单|物流单|流水|支付单)(?:编?号)|发票抬头|税号";
/** The ones that need no colon, because they are used for nothing else. */
const CERTAIN_LABEL = "收货人|收件人|联系人|持卡人|真实姓名|寄送至|送至|配送至|寄往|付款给|转账给|收款人|订单号|订单编号|运单号|卡号";
const STARTS_WITH_LABEL = new RegExp(String.raw`^[*\s]*(?:(?:${LABEL})\s*[:：]|(?:${CERTAIN_LABEL})\s)`);
const IS_LABEL = new RegExp(String.raw`(?:^[*\s]*(?:${LABEL})[\s*]*|(?:${LABEL})\s*[:：]\s*)$`);

const ADDRESS = String.raw`(?:\p{Script=Han}{2,7}(?:省|自治区|市)\s*\p{Script=Han}{1,8}(?:市|区|區|县|縣|自治州|旗)|(?:路|街|道|巷|弄|村|镇|乡|小区|花园|大厦|公寓)[\p{Script=Han}\w-]{0,12}\d+\s*(?:号|號|弄|栋|幢|座|单元|室|楼|樓|层)|\d+\s*(?:栋|幢|单元|号楼)\s*\d*)`;
const MOBILE = String.raw`(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)`;
/** `138****1234`, `a***@x.com`, and names such as `*某某`; but not the star of a required field. */
const MASKED =
  String.raw`[\w@.-]*\*{2,}[\w@.*-]*|(?<!\p{Script=Han})\p{Script=Han}?\*+(?!${WORD.source})\p{Script=Han}{1,2}(?!\p{Script=Han})|^\s*(?!${WORD.source})\p{Script=Han}{1,2}\*+\s*$`;
const SOMEBODY = new RegExp(`${ADDRESS}|${MOBILE}|\\d{3}\\*{3,}\\d{2,}`, "u");

/** Personal values inside a line that says more than that. */
const PERSONAL_PATTERNS = [
  // What follows a label, up to the next one.
  String.raw`(?<=(?:${LABEL})\s*[:：]\s*)[^\s:：](?:(?!\s+\S{1,8}[:：]).)*`,
  String.raw`(?<=(?:^|[\s,，;；])(?:${CERTAIN_LABEL})\s+)(?!${BY_LENGTH.join("|")})\S.*`,
  // Who is being greeted.
  String.raw`(?<=(?:您好|你好|尊敬的|欢迎回来|Hi|HI)\s*[,，~～!！]?\s*)(?!${BY_LENGTH.join("|")}|顾客|客户)[\p{L}\d_*-]+`,
  // A line that is an address, or hardly more than a name with a number.
  String.raw`^(?!\s*(?:${LABEL}|${CERTAIN_LABEL})[\s:：]).*${ADDRESS}.*$`,
  String.raw`^(?!\s*(?:${LABEL}|${CERTAIN_LABEL}))\P{L}*\p{L}{1,4}\P{L}*(?:${MOBILE}|\d{3}\*{3,}\d{2,})\P{L}*$`,
  MASKED,
  MOBILE,
  // Numbers of orders, parcels, cards and papers.
  String.raw`(?<![\d.])\d{8,}[Xx]?(?![\d.])`,
  String.raw`(?<!\w)(?=[A-Z]*\d)[A-Z\d]{10,}(?!\w)`,
  String.raw`(?<!\d)\d{4}(?: \d{4}){2,}(?: \d{1,4})?(?!\d)`,
  // The last digits of a card.
  String.raw`(?<=尾号\s*)\d{3,4}|(?<=[(（]\s*)\d{4}(?=\s*[)）])`,
];
/** An amount to pay must read exactly as the shop wrote it. Elsewhere a price belongs to its sentence. */
const AMOUNT = String.raw`[¥￥$]\s*-?\d[\d,]*(?:\.\d+)?|-?\d[\d,]*(?:\.\d+)?\s*[元圆]|(?<![\d.])\d[\d,]*\.\d{2}(?![\d.])|^\s*[元圆]\s*$`;
const PERSONAL_TEXT = new RegExp(PERSONAL_PATTERNS.join("|"), "gu");
const PERSONAL_TEXT_OR_AMOUNT = new RegExp([...PERSONAL_PATTERNS, AMOUNT].join("|"), "gu");

/** Boxes for the person's name, address or numbers. Only the shop's own wording in them is read. */
const PERSONAL_BOX = [
  ..."nick username user-name user_name receiver consignee recipient address addr- idcard card-no cardno card_no order-id orderid order-no orderno payer realname logon-id logonid account-name accountname"
    .split(" ")
    .map((word) => `[class*="${word}" i]`),
  '.site-nav-login, .member-bd, .J_UserMemberWrap, .user_info, [id^="ttbar-login"]',
].join(", ");

const SURNAMES =
  "王李张張刘劉陈陳杨楊黄黃赵趙吴吳周徐孙孫马馬朱胡郭何林罗羅郑鄭梁谢謝宋唐许許韩韓冯馮邓鄧曹彭曾萧蕭肖田董袁潘于蒋蔣蔡余杜叶葉程苏蘇魏吕呂丁任沈姚卢盧姜崔钟鍾谭譚陆陸汪范石廖贾賈夏韦韋付傅邹鄒孟熊秦邱江尹薛闫段雷侯龙龍史陶黎贺賀顾顧毛郝龚龔邵万萬钱錢严嚴覃武戴莫孔向汤湯";
const NAME = new RegExp(`^[${SURNAMES}]\\p{Script=Han}{1,3}$`, "u");

const CARD_CHARS = 120;
const BOX_CHARS = 300;

function isPersonal(node: Text): boolean {
  const el = node.parentElement;
  const text = originalOf(node).trim();
  // The value behind a label in the same text is cut out of it, see PERSONAL_TEXT.
  if (!el || text === "" || isWording(text) || STARTS_WITH_LABEL.test(text)) return false;
  const box = el.closest(PERSONAL_BOX);
  if (box && (box.textContent ?? "").length <= BOX_CHARS) return true;
  if (isLabel(textBefore(node), node)) return true;
  if (!isScreen()) return false;
  const cell = el.closest<HTMLTableCellElement>("td");
  const head = cell?.closest("table")?.rows[0]?.cells[cell.cellIndex];
  if (head && head !== cell && IS_LABEL.test(originalText(head))) return true;
  if (NAME.test(text) && !el.closest(`a, h1, h2, h3, th, ${CONTROL}`)) return true;
  // Beside a phone number or an address, a short text may be anybody's name.
  if (text.length > 20) return false;
  for (let card: Element | null = el; card && (card.textContent ?? "").length <= CARD_CHARS; card = card.parentElement) {
    if (SOMEBODY.test(originalText(card))) return true;
  }
  return false;
}

/** A link in a menu can read "phone" as well, so it is no label. */
const isLabel = (before: Text | null, node: Text): boolean =>
  before !== null && IS_LABEL.test(originalOf(before)) && !before.parentElement?.closest(`a, ${CONTROL}`) && !node.parentElement?.closest("h1, h2, h3, th");

const originalText = (el: Element): string => textsIn(el).map(originalOf).join(" ");

function textsIn(root: Node): Text[] {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.trim() && !node.parentElement?.closest(NOT_TEXT)) texts.push(node as Text);
  }
  return texts;
}

/** The text a reader sees right before this one, in the same or the neighbouring element. */
function textBefore(node: Node): Text | null {
  let at: Node | null = node;
  for (let up = 0; at && up < 4; ) {
    if (at.previousSibling) {
      at = at.previousSibling;
      const last = at.nodeType === Node.TEXT_NODE ? (at.nodeValue?.trim() ? (at as Text) : undefined) : textsIn(at).at(-1);
      if (last) return last;
    } else {
      at = at.parentNode;
      up += 1;
    }
  }
  return null;
}

// --- Everything a screen says ---

const NOT_TEXT = "script, style, noscript, template, svg, textarea, select, title";
const INLINE = "a, b, em, font, i, label, s, small, span, strong, sub, sup, u";
const MAX_LABEL = 50;

/** All text of a screen about the user, whose markup is not known. Its real buttons are found as on every site. */
function findScreenText(root: ParentNode): Pick<Target, "kind" | "body">[] {
  if (!isScreen()) return [];
  const blocks = new Set<HTMLElement>();
  for (const node of textsIn(root as unknown as Node)) {
    const owner = node.parentElement;
    const control = owner?.closest(CONTROL);
    if (!owner || (control && originalText(control).length <= MAX_LABEL)) continue;
    let block = owner.closest<HTMLElement>(`:not(${INLINE})`) ?? owner;
    // Loose text in a box that holds half the page, or one without height around a floating link.
    const holdsMore = block === document.body || (block.childElementCount > 0 && originalText(block).length > BOX_CHARS);
    if (holdsMore || block.getBoundingClientRect().height === 0) block = owner;
    if (block !== document.body) blocks.add(block);
  }
  return [...blocks].map((body) => ({ kind: originalText(body).length <= MAX_LABEL ? "menu" : "post", body }));
}

export const SHOP = {
  privatePages: CLOSED,
  isPersonal,
  verbatim: () => (isScreen() ? PERSONAL_TEXT_OR_AMOUNT : PERSONAL_TEXT),
  findMore: findScreenText,
  // What is ordered or paid may be read off the page by any control or by sending the form.
  quoteControls: "*",
} satisfies Partial<SiteSpec>;

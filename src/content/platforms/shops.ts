import type { SiteSpec } from "./site";

/**
 * Taobao with Alipay, and JD. Their logging in, cart, orders, addresses, payment, chats and
 * sellers' offices are on hosts and paths of their own, told by their words, and by the title
 * where those are not known.
 */
const ACCOUNT_PAGES =
  /^[^/]*(?:login|passport|cart|buy|trade|order|refund|address|pay|cash|member|account|secur|safe|wuliu|logistic|favorite|coupon|wallet|invoice|ivc|chat|dongdong|msg|message|seller)[^/]*\/|^(?:im|qn|i|t|my\w*|home|details?|reg|jr)\.(?:taobao|jd)\.com|\/(?:cart|login|orders?|trade|buy|pay\w*|checkout|address|member|account|settings|im|chat)(?:[/._-]|$)/i;
const ACCOUNT_TITLES = /登录|登錄|注册|购物车|購物車|订单|訂單|收货地址|结算|收银台|支付|付款|我的(?:淘宝|京东)|账[号户]|已买到/;

/** A chat with a shop, and a seller's own office, where chats with customers are. */
const CHAT = /^[^/]*(?:chat|dongdong|msg|message)[^/]*\/|^(?:im|qn)\.|\/(?:im|chat)(?:[/._-]|$)/i;
const OFFICE = /^[^/]*seller[^/]*\//i;
/** Guess: lists of the people one has chats with. */
const PEOPLE = ["conversation", "session", "contact", "dialog", "convo", "customer", "buyer", "friend", "recent"]
  .flatMap((word) => ["list", "-list", "_list", "item", "-item", "_item"].map((part) => `[class*="${word}${part}" i]`))
  .join(", ");
/** The messages of one chat go by the same name, but then their texts are in it. */
const CHATS = `:is([class*="chatlist" i], [class*="chat-list" i], [class*="chat_list" i]):not(:has(${["msg", "message"]
  .flatMap((word) => ["text", "-text", "_text", "content", "-content", "_content"].map((part) => `[class*="${word}${part}" i]:not([class*="last" i])`))
  .join(", ")}))`;
const SIDEBAR = 'aside, [class*="sidebar" i], [class*="side-bar" i], [class*="side_bar" i]';

export const SHOP = {
  privateListsOn: [
    [CHAT, `${PEOPLE}, ${CHATS}, ${SIDEBAR}`],
    // A sidebar there is the menu of the office.
    [OFFICE, `${PEOPLE}, ${CHATS}`],
  ],
  accountPages: ACCOUNT_PAGES,
  accountTitles: ACCOUNT_TITLES,
  // The user's name and orders are on public pages as well.
  watchesValues: true,
  // What is ordered or paid may be read off the page by any control or by sending the form.
  quoteControls: "*",
} satisfies Partial<SiteSpec>;

import type { SiteSpec } from "./site";

/**
 * Taobao with Alipay, and JD. Their logging in, cart, orders, addresses and payment are on
 * hosts and paths of their own, told by their words, and by the title where those are not known.
 */
const ACCOUNT_PAGES =
  /^[^/]*(?:login|passport|cart|buy|trade|order|refund|address|pay|cash|member|account|secur|safe|wuliu|logistic|favorite|coupon|wallet|invoice|ivc)[^/]*\/|^(?:i|t|my\w*|home|details?|reg|jr)\.(?:taobao|jd)\.com|\/(?:cart|login|orders?|trade|buy|pay\w*|checkout|address|member|account|settings)(?:[/._-]|$)/i;
const ACCOUNT_TITLES = /登录|登錄|注册|购物车|購物車|订单|訂單|收货地址|结算|收银台|支付|付款|我的(?:淘宝|京东)|账[号户]|已买到/;

/** Conversations with a shop, and a seller's own office with its customers. */
const CLOSED = /^[^/]*(?:chat|dongdong|msg|message|seller)[^/]*\/|^(?:im|qn)\.|\/(?:im|chat)\//i;

export const SHOP = {
  closedPages: CLOSED,
  accountPages: ACCOUNT_PAGES,
  accountTitles: ACCOUNT_TITLES,
  // The user's name and orders are on public pages as well.
  watchesValues: true,
  // What is ordered or paid may be read off the page by any control or by sending the form.
  quoteControls: "*",
} satisfies Partial<SiteSpec>;

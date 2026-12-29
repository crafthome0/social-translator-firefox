import type { PlatformAdapter } from "./platforms/types";

/**
 * Tells the parts of a site that are about the user: logging in, their own page, settings,
 * addresses, orders and payment. No site's rules know the markup there, so all text in them is
 * read, and `personal.ts` keeps back what identifies a person.
 */

const HOST = /^(?:id|passport|login|accounts?|sso|auth|space)\./i;
const PATH =
  /\/(?:log-?in|loginpage|sign-?in|sign-?up|regist\w*|join|auth\w*|oauth2?|onboarding|passport|sso|session|password\w*|reset|forgot|recover\w*|verify|accounts?|settings?|set|preferences|profile|members?|mypage|my|me|edit|security|privacy|billing|payments?|pay|checkout|cart|orders?|address(?:es)?|wallet|subscriptions?)(?:[/.]|$)/i;
/** A person's page, by its address. */
export const PROFILE_PATH =
  /\/(?:u|n|user|users|profile|people|space)\/(?!(?:self|me|index|issue|service|custom)\b)[^/?]+|^\/@|^\/(?:id|club|public)?\d{5,}\/?(?:\?|$)|\/home\/main\?(?:.*&)?id=/;
const OWN_PROFILE = /\/user\/(?:self|me)\b/;

const here = (): URL => new URL(location.href);

export function isProfilePage(adapter: PlatformAdapter): boolean {
  const { hostname, pathname, search } = here();
  return /^space\./.test(hostname) || PROFILE_PATH.test(pathname + search) || /^\/(?:id\d+|home\/main)/.test(pathname) || adapter.hasProfileAt?.(pathname) === true;
}

export function isAccountPage(adapter: PlatformAdapter): boolean {
  const { hostname, pathname } = here();
  if (adapter.accountPages) return adapter.accountPages.test(hostname + pathname) || adapter.accountTitles?.test(document.title) === true;
  return HOST.test(hostname) || PATH.test(pathname) || OWN_PROFILE.test(pathname) || isProfilePage(adapter);
}

const FIELD =
  'input[type="password"], input[type="email"], input[type="tel"], [autocomplete="one-time-code"], [autocomplete*="cc-" i], [autocomplete*="address" i], [autocomplete*="postal" i]';
const HEADING = 'h1, h2, h3, [role="heading"]';
const TOPIC =
  /backup codes?|recovery codes?|two-factor|authenticat|authoriz|password|billing|payment|\baccounts?\b|\baddress|shipping|credit card|settings|preferences|\bprofile\b|log ?in|sign ?in|备用码|备用验证码|两步|双重|授权|密码|付款|支付|[账帐][号户]|地址|银行卡|信用卡|登录|注册|个人(?:资料|信息|中心)|设置|バックアップコード|二要素|認証|パスワード|支払|アカウント|住所|お届け先|クレジットカード|ログイン|設定|プロフィール|резервн|двухфактор|авториз|парол|оплат|аккаунт|уч[её]тн|адрес|банковск|настройк|профил|вход|войти|백업 ?코드|2단계|인증|비밀번호|결제|계정|주소|배송|설정|프로필|로그인/i;
/** Longer than this, a heading is a headline about such things and not the name of the screen. */
const MAX_NAME = 32;
const MAX_PAGE_NAME = 24;
export const DIALOG = '[role="dialog"], dialog, form, [class*="modal" i]';
/** Boxes for the account among the site's own menus. Only their labels are read. */
const MENU = ["account", "payment", "billing", "address", "checkout", "username", "user-name", "user_name", "nickname", "history"].map((word) => `[class*="${word}" i]`).join(", ");

/** `text`: everything is read. `labels`: only controls are. `shop`: public text, as in a shop or on a profile, where only plain values are kept back. */
export type Region = "text" | "labels" | "shop";

/** Built once per scan, because it looks through the whole page. */
export function findRegions(adapter: PlatformAdapter, roots: readonly ParentNode[]): (el: Element) => Region | null {
  const elsewhere = adapter.watchesValues ? "shop" : null;
  if (isAccountPage(adapter)) return () => "text";
  const own = adapter.accountBoxes;
  const named = (box: Element, selector: string, most = MAX_NAME): boolean =>
    [...box.querySelectorAll(selector)].some((heading) => {
      const name = (heading.textContent ?? "").trim();
      return name.length <= most && TOPIC.test(name);
    });
  const boxes = new Set<Element>();
  for (const root of roots) {
    for (const box of root.querySelectorAll(DIALOG)) {
      if (box.querySelector(own ? `${FIELD}, ${own}` : FIELD) || named(box, HEADING)) boxes.add(box);
    }
    if (own) for (const box of root.querySelectorAll(own)) boxes.add(box);
    for (const main of root.querySelectorAll('main, [role="main"]')) {
      const field = [...main.querySelectorAll('[autocomplete*="cc-" i], [autocomplete*="address" i], [autocomplete*="postal" i]')].some((el) => !el.closest(DIALOG) && el.checkVisibility());
      if (field || named(main, 'h1:not([role="dialog"] *), [role="heading"][aria-level="1"]', MAX_PAGE_NAME)) boxes.add(main);
    }
  }
  return (el) => {
    for (let at: Element | null = el; boxes.size > 0 && at; at = at.parentElement ?? at.ownerDocument.defaultView?.frameElement ?? null) if (boxes.has(at)) return "text";
    if (el.closest(MENU)) return "labels";
    return adapter.isMail && el.ownerDocument !== document ? "shop" : elsewhere;
  };
}

/**
 * Every supported site: the id stored in settings, the URL patterns the manifest
 * matches, and whether it is on by default.
 *
 * Every site is on by default; turning a site off in the popup is respected.
 */

export type SiteId =
  | "discord"
  | "x"
  | "douyin"
  | "xiaohongshu"
  | "bilibili"
  | "kook"
  | "qqnews"
  | "toutiao"
  | "weibo"
  | "tieba"
  | "telegraph"
  | "telegram"
  | "weixin"
  | "mailru"
  | "vk"
  | "tencentdocs"
  | "notion"
  | "niconico"
  | "yahoojapan"
  | "zhihu";

export interface SiteInfo {
  id: SiteId;
  label: string;
  /** Manifest match patterns for the content script. */
  matches: readonly string[];
  /** On unless the user turns the site off. */
  defaultEnabled: boolean;
}

export const SITES: readonly SiteInfo[] = [
  { id: "discord", label: "Discord", matches: ["https://discord.com/*"], defaultEnabled: true },
  { id: "x", label: "X", matches: ["https://x.com/*"], defaultEnabled: true },
  { id: "douyin", label: "Douyin", matches: ["https://www.douyin.com/*"], defaultEnabled: true },
  {
    id: "xiaohongshu",
    label: "Xiaohongshu",
    matches: ["https://www.xiaohongshu.com/*", "https://www.rednote.com/*"],
    defaultEnabled: true,
  },
  {
    id: "bilibili",
    label: "bilibili",
    matches: ["https://www.bilibili.com/*", "https://t.bilibili.com/*"],
    defaultEnabled: true,
  },
  { id: "kook", label: "KOOK", matches: ["https://www.kookapp.cn/*"], defaultEnabled: true },
  {
    id: "qqnews",
    label: "Tencent",
    matches: ["https://news.qq.com/*", "https://new.qq.com/*", "https://www.qq.com/*"],
    defaultEnabled: true,
  },
  {
    id: "toutiao",
    label: "Toutiao",
    matches: ["https://www.toutiao.com/*", "https://m.toutiao.com/*"],
    defaultEnabled: true,
  },
  {
    id: "weibo",
    label: "Weibo",
    matches: [
      "https://weibo.com/*",
      "https://www.weibo.com/*",
      "https://weibo.cn/*",
      "https://www.weibo.cn/*",
      "https://m.weibo.cn/*",
    ],
    defaultEnabled: true,
  },
  {
    id: "tieba",
    label: "Baidu Tieba",
    matches: ["https://tieba.baidu.com/*"],
    defaultEnabled: true,
  },
  { id: "telegraph", label: "Telegraph", matches: ["https://telegra.ph/*"], defaultEnabled: true },
  { id: "telegram", label: "Telegram Web", matches: ["https://web.telegram.org/*"], defaultEnabled: true },
  {
    id: "weixin",
    label: "Weixin / QQ Web",
    matches: [
      "https://wx.qq.com/*",
      "https://wx2.qq.com/*",
      "https://wx8.qq.com/*",
      "https://web.wechat.com/*",
      "https://web.weixin.qq.com/*",
    ],
    defaultEnabled: true,
  },
  {
    id: "mailru",
    label: "Mail.ru",
    matches: ["https://e.mail.ru/*", "https://mail.ru/*", "https://news.mail.ru/*"],
    defaultEnabled: true,
  },
  {
    id: "vk",
    label: "VK",
    matches: ["https://vk.com/*", "https://m.vk.com/*", "https://vk.ru/*", "https://m.vk.ru/*"],
    defaultEnabled: true,
  },
  { id: "tencentdocs", label: "Tencent Docs", matches: ["https://docs.qq.com/*"], defaultEnabled: true },
  {
    id: "notion",
    label: "Notion",
    matches: ["https://www.notion.so/*", "https://notion.so/*", "https://app.notion.com/*", "https://*.notion.site/*"],
    defaultEnabled: true,
  },
  {
    id: "niconico",
    label: "Niconico",
    matches: ["https://www.nicovideo.jp/*", "https://nicovideo.jp/*", "https://live.nicovideo.jp/*"],
    defaultEnabled: true,
  },
  {
    id: "yahoojapan",
    label: "Yahoo Japan",
    matches: [
      "https://www.yahoo.co.jp/*",
      "https://yahoo.co.jp/*",
      "https://news.yahoo.co.jp/*",
      "https://chiebukuro.yahoo.co.jp/*",
      "https://mail.yahoo.co.jp/*",
    ],
    defaultEnabled: true,
  },
  {
    id: "zhihu",
    label: "Zhihu",
    matches: ["https://www.zhihu.com/*", "https://zhihu.com/*", "https://zhuanlan.zhihu.com/*"],
    defaultEnabled: true,
  },
];

export const SITE_IDS: readonly SiteId[] = SITES.map((site) => site.id);

export const DEFAULT_PER_SITE: Record<SiteId, boolean> = Object.fromEntries(
  SITES.map((site) => [site.id, site.defaultEnabled]),
) as Record<SiteId, boolean>;

export const SITE_MATCHES: readonly string[] = SITES.flatMap((site) => site.matches);

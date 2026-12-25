import { defineSite } from "./site";
import type { PlatformAdapter } from "./types";

/**
 * Sites that need no code of their own.
 *
 * "Seen" selectors were read off live public pages without logging in (2026-12);
 * "source" ones come from the site's published client code; "guess" ones are
 * unverified, because the screen needs a login or sat behind a captcha.
 *
 * Public posts are swapped in place. Chats, mail and documents use the overlay:
 * their page text can flow back into something the user sends or saves. Telegram is
 * the proven case, where both web clients build a quote reply from the DOM text.
 */
export const SITE_ADAPTERS: readonly PlatformAdapter[] = [
  defineSite({
    id: "douyin",
    hosts: ["www.douyin.com"],
    rules: [
      // Seen: /jingxuan cards.
      { kind: "post", selector: '[data-feed-ad-click-refer="title"]' },
      { kind: "name", selector: '[data-feed-ad-click-refer="name"]' },
      // Guess: the player's caption and comments.
      { kind: "post", selector: '[data-e2e="video-desc"]', toggle: true },
      { kind: "post", selector: '[data-e2e="comment-item"] p' },
    ],
  }),
  defineSite({
    id: "xiaohongshu",
    // The site sends some regions to rednote.com, with the same markup.
    hosts: ["www.xiaohongshu.com", "www.rednote.com"],
    rules: [
      // Seen: /explore cards.
      { kind: "post", selector: ".footer > a.title" },
      { kind: "name", selector: ".author-wrapper .name" },
      // Guess: an opened note, its comments, and a profile.
      { kind: "post", selector: "#detail-title" },
      { kind: "post", selector: "#detail-desc .note-text", toggle: true },
      { kind: "post", selector: ".comment-item .note-text" },
      { kind: "bio", selector: ".user-desc" },
    ],
  }),
  defineSite({
    id: "bilibili",
    hosts: ["www.bilibili.com", "t.bilibili.com"],
    // Seen: comments are Lit components nested five shadow roots deep.
    shadowHosts:
      "bili-comments, bili-comment-thread-renderer, bili-comment-renderer, bili-comment-replies-renderer, bili-comment-reply-renderer, bili-rich-text",
    rules: [
      // Seen: home cards, the video page, and comments.
      { kind: "post", selector: ".bili-video-card__info--tit, .video-page-card-small .title, h1.video-title" },
      { kind: "post", selector: ".desc-info-text", toggle: true },
      { kind: "post", selector: "p#contents" },
      { kind: "hashtag", selector: ".tag-link" },
      { kind: "name", selector: ".bili-video-card__info--author, .up-name" },
      // Guess: dynamics, which need a login.
      { kind: "post", selector: ".bili-rich-text__content", toggle: true },
    ],
  }),
  defineSite({
    id: "qqnews",
    hosts: ["www.qq.com", "news.qq.com", "new.qq.com"],
    rules: [
      // Seen: both front pages, an article, and its comments.
      { kind: "post", selector: ".command-item .link-item, .article-title-text, .text-title, .video-title" },
      { kind: "post", selector: ".content-article h1, .rich_media_content p, .qqcom-article-cell-info-title" },
      { kind: "post", selector: "span.qnc-comment__content" },
      { kind: "name", selector: ".media-name, .qnc-comment__nickname" },
    ],
  }),
  defineSite({
    id: "toutiao",
    hosts: ["www.toutiao.com", "m.toutiao.com"],
    rules: [
      // Seen on www: the feed, an article, a video page, and comments. m. is unverified.
      { kind: "post", selector: '[class*="feed-card-"] a.title, .feed-card-wtt-l .content, .five-item .title' },
      { kind: "post", selector: ".hot-word-list .words, .news-title, .right-content > .title" },
      { kind: "post", selector: ".article-content h1, article.syl-article-base p, .ttp-video-extras-title h1" },
      { kind: "post", selector: ".comment-info .content" },
      { kind: "name", selector: ".feed-card-footer-cmp-author, .author-name, .comment-info .name" },
    ],
  }),
  defineSite({
    id: "vk",
    hosts: ["vk.com", "vk.ru", "m.vk.com", "m.vk.ru"],
    rules: [
      // Seen: community walls on desktop and mobile. Private messages are not targeted.
      {
        kind: "post",
        selector: '[data-testid="showmoretext-in"], [data-testid="showmoretext-in-expanded"]',
        toggle: true,
      },
      { kind: "post", selector: ".wall_reply_text" },
      { kind: "bio", selector: '[data-testid="community-description-text"]' },
      { kind: "name", selector: '.PostHeaderTitle__authorName, .reply_author .author, [data-testid="post-header-title"]' },
    ],
    // The "show more" control sits inside the post text.
    ignore: '[role="button"]',
  }),
  defineSite({
    id: "mailru",
    hosts: ["mail.ru", "news.mail.ru"],
    rules: [
      // Seen: the portal's news block, and a news article.
      { kind: "post", selector: ".news-main__title, .news-main__desc, .news-item > .news-item-link" },
      { kind: "post", selector: '[data-qa="ArticleItem"] p, [data-qa-detail="ArticleLeadDescription"]' },
      { kind: "post", selector: '[data-qa-detail="ArticleLeadTitle"]' },
    ],
  }),
  defineSite({
    id: "mailru",
    hosts: ["e.mail.ru"],
    display: "overlay",
    // Guess: webmail needs a login, including whether a letter sits in an iframe.
    rules: [{ kind: "post", selector: ".thread-subject, .letter-body, .letter__body" }],
  }),
  defineSite({
    id: "kook",
    hosts: ["www.kookapp.cn"],
    display: "overlay",
    // Source: class names in the public bundle. The composer there is a Slate editor.
    rules: [{ kind: "post", selector: ".message-content, .markdown-preview" }],
  }),
  defineSite({
    id: "telegram",
    hosts: ["web.telegram.org"],
    display: "overlay",
    // Source: morethanwords/tweb (/k) and Ajaxy/telegram-tt (/a).
    rules: [{ kind: "post", selector: ".bubble .message, .Message .text-content" }],
    ignore: ".time, .reactions, .MessageMeta, .Reactions",
  }),
  defineSite({
    id: "weixin",
    hosts: ["wx.qq.com", "wx2.qq.com", "wx8.qq.com", "web.wechat.com", "web.weixin.qq.com"],
    display: "overlay",
    // Source: the Angular templates that wx.qq.com serves before login.
    rules: [{ kind: "post", selector: ".js_message_plain, .bubble_cont .app .title, .bubble_cont .app .desc" }],
  }),
  defineSite({
    id: "tencentdocs",
    hosts: ["docs.qq.com"],
    display: "overlay",
    readEditable: true,
    rules: [
      // Seen on public files: smart documents, and the outline beside a Word document.
      // The Word document's own body is a canvas, so it cannot be read or translated.
      { kind: "post", selector: '[data-content-editable-leaf="true"]' },
      { kind: "post", selector: ".headline-inner-text" },
    ],
  }),
  defineSite({
    id: "notion",
    hosts: ["www.notion.so", "notion.so", "app.notion.com", ".notion.site"],
    display: "overlay",
    readEditable: true,
    // Seen on public notion.site pages. The signed-in editor is unverified.
    rules: [{ kind: "post", selector: '[data-content-editable-leaf="true"]' }],
    ignore: ".notion-code-block",
  }),
];

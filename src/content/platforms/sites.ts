import { holdsSelection } from "../safety";
import { GITHUB } from "./github";
import { SHOP } from "./shops";
import { defineSite } from "./site";
import type { PlatformAdapter } from "./types";

/**
 * Sites that need no code of their own.
 *
 * "Seen" selectors were read off live public pages without logging in (2026-12);
 * "source" ones come from the site's published client code; "guess" ones are
 * unverified, because the screen needs a login or sat behind a captcha.
 *
 * Text is swapped in place unless the page could feed it back into something the
 * user saves or sends unseen, as an editable document does. Those use the overlay, or
 * are translated only where and while they cannot be edited.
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
      { kind: "post", selector: '[data-e2e="video-desc"]' },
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
      { kind: "post", selector: "#detail-desc .note-text" },
      { kind: "post", selector: ".comment-item .note-text" },
      { kind: "bio", selector: ".user-desc" },
    ],
  }),
  defineSite({
    id: "bilibili",
    hosts: ["www.bilibili.com", "t.bilibili.com"],
    accountHosts: ["passport.bilibili.com", "account.bilibili.com", "space.bilibili.com"],
    // Seen: comments are Lit components nested five shadow roots deep.
    shadowHosts:
      "bili-comments, bili-comment-thread-renderer, bili-comment-renderer, bili-comment-replies-renderer, bili-comment-reply-renderer, bili-rich-text",
    rules: [
      // Seen: home cards, the video page, and comments.
      { kind: "post", selector: ".bili-video-card__info--tit, .video-page-card-small .title, h1.video-title" },
      { kind: "post", selector: ".desc-info-text" },
      { kind: "post", selector: "p#contents" },
      { kind: "hashtag", selector: ".tag-link" },
      { kind: "name", selector: ".bili-video-card__info--author, .up-name" },
      // Guess: dynamics, which need a login.
      { kind: "post", selector: ".bili-rich-text__content" },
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
    post: ".content-article",
  }),
  defineSite({
    id: "toutiao",
    hosts: ["www.toutiao.com", "m.toutiao.com"],
    accountHosts: ["sso.toutiao.com"],
    rules: [
      // Seen on www: the feed, an article, a video page, and comments. m. is unverified.
      { kind: "post", selector: '[class*="feed-card-"] a.title, .feed-card-wtt-l .content, .five-item .title' },
      { kind: "post", selector: ".hot-word-list .words, .news-title, .right-content > .title" },
      { kind: "post", selector: ".article-content h1, article.syl-article-base p, .ttp-video-extras-title h1" },
      { kind: "post", selector: ".comment-info .content" },
      { kind: "name", selector: ".feed-card-footer-cmp-author, .author-name, .comment-info .name" },
    ],
    post: ".article-content",
  }),
  defineSite({
    id: "weibo",
    hosts: ["weibo.com", "www.weibo.com", "weibo.cn", "www.weibo.cn", "m.weibo.cn"],
    accountHosts: ["passport.weibo.com", "account.weibo.com"],
    rules: [
      // Seen on desktop: the front page, a post with its comments, and a profile. Class
      // names end in a build hash, so those are matched by their stable part.
      { kind: "post", selector: '[class*="_wbtext_"]' },
      { kind: "post", selector: ":is(.con1, .con2) > .text > span:not([class])" },
      { kind: "post", selector: ".wbpro-side-panel .wbpro-textcut.f14" },
      { kind: "bio", selector: '[class*="_descText_"]' },
      { kind: "name", selector: 'a[class*="_name_"], :is(.con1, .con2) > .text > a[usercard]' },
      // Seen on m.weibo.cn: the front page, a profile, and a post with its comments.
      { kind: "post", selector: ".weibo-text, .article-des h3, .comment-content h3" },
      { kind: "bio", selector: ".mod-fil-desc" },
      { kind: "name", selector: ".m-text-box > a > h3, .comment-content h4" },
      // Seen on weibo.cn: the front page's topics. Guess: posts, which need a login.
      { kind: "post", selector: '.c > a[href*="search?containerid"], .c .ctt' },
    ],
    // "Show more" and "show less" sit inside the post text.
    ignore: '.expand, .collapse, .weibo-text > a[href^="/status/"]',
  }),
  defineSite({
    id: "tieba",
    hosts: ["tieba.baidu.com"],
    accountHosts: ["passport.baidu.com"],
    rules: [
      // Seen: a hot-topic page and its list of threads, still in the earlier design.
      { kind: "post", selector: ".topic-title, .topic-desc, .thread-item .title, .thread-item .content" },
      { kind: "name", selector: ".thread-item .author-info a, .thread-item .last-username a" },
      // Seen in the new design: threads on the front page, in a forum and on a profile, and hot topics.
      { kind: "post", selector: ".thread-title, .tb-richtext, .topic-name, .activity-title, .activity-abstract" },
      // Seen: a thread with its replies, and search results.
      { kind: "post", selector: ".pb-title, .pb-text-wrapper" },
      { kind: "post", selector: ".title-content-wrap > .title-wrap, .title-content-wrap > .abstract-wrap" },
      // Seen: what a forum or a user says about itself.
      { kind: "bio", selector: ".intro-title, .intro-content, .rule-content, .forum-des, .user-intro .text-content" },
      // A forum's moderators are listed in the same markup as forums are.
      { kind: "channel", selector: ".forum-name:not(form *, .bar-owner *, .owner-list *), .forum-source .forum" },
      { kind: "name", selector: ".head-name, .pb-at, .forum-attention.user, :is(.bar-owner, .owner-list) .forum-name" },
      // Guess: the earlier design of a forum's thread list, and of a thread with its replies.
      { kind: "post", selector: "a.j_th_tit, .threadlist_abs" },
      { kind: "post", selector: ".core_title_txt, .d_post_content, .lzl_content_main" },
      { kind: "name", selector: ".frs-author-name, .p_author_name" },
    ],
    ignore: ".clamp-char, .expand-btn",
  }),
  defineSite({
    id: "niconico",
    hosts: ["www.nicovideo.jp", "nicovideo.jp", "live.nicovideo.jp"],
    accountHosts: ["account.nicovideo.jp"],
    // The comments that fly over a video are painted on a canvas, so only the list beside
    // the player can be translated.
    rules: [
      // Seen: the ranking, and a video with its description, comment list and tags.
      { kind: "post", selector: 'a[data-anchor-href*="/watch/"], a[data-anchor-href*="/watch/"] + .lc_1' },
      { kind: "post", selector: "h1.fs_xl, [data-decoration-video-id] p" },
      { kind: "post", selector: "[data-index] > .Pressable > div > p:first-child" },
      { kind: "hashtag", selector: '[data-anchor-area="tags"] > span' },
      { kind: "name", selector: 'a[data-anchor-href*="/user/"] > p' },
      // Seen: the front page, and the live front page and program lists.
      { kind: "post", selector: ".ContentsDigestFrame-cardMetaTitle, .StageRecommendVideoCard-pickupComment, .StageRecommendLiveCard-pickupComment" },
      { kind: "post", selector: ".AuroraVisionCard-metaContentTitle, .OneLineLinkContainer-item > a, .program-title" },
      { kind: "name", selector: ".program-provider-card .name-label, .StageRecommendVideoCard-owner" },
      // Guess: comments beside a running live program.
      { kind: "post", selector: '[class*="___comment-text___"]' },
    ],
  }),
  defineSite({
    id: "yahoojapan",
    hosts: ["www.yahoo.co.jp", "yahoo.co.jp", "news.yahoo.co.jp", "search.yahoo.co.jp"],
    accountHosts: ["login.yahoo.co.jp", "accounts.yahoo.co.jp"],
    rules: [
      // Seen on the front page and News: headlines, whose classes are build hashes while their links are not.
      {
        kind: "post",
        selector:
          ':is(a[href^="https://news.yahoo.co.jp/pickup/"], a[href^="https://news.yahoo.co.jp/articles/"]):not([href*="/comments"])',
      },
      // Seen on News: an article, a topic page, and readers' comments.
      { kind: "post", selector: "#uamods h1, .article_body p, .article_body figcaption" },
      { kind: "post", selector: "#uamods-pickup h1, #uamods-pickup .highLightSearchTarget" },
      { kind: "post", selector: "#comment-main h1, #comment-main article article h2 ~ p, #comment-main article article div:has(> h2) ~ p" },
      { kind: "name", selector: "#comment-main article article h2" },
      // Seen on Search: web, image and real-time results.
      { kind: "post", selector: ".sw-Card__titleMain, .sw-Card__summary, .Algo__oslLinksListItem > a" },
      { kind: "post", selector: ".sw-Carousel__listItemInner p, .AnswerAiNavigation__listItemText" },
      { kind: "post", selector: ".sw-Thumbnail__title, .sw-WordsListItem > a" },
      { kind: "post", selector: '[class*="Tweet_body__"], [class*="QuotedTweet_text__"]' },
      { kind: "name", selector: '[class*="Tweet_authorName__"]' },
    ],
    // "Replying to" in front of a real-time result.
    ignore: ".Tweet__reply",
    post: "#uamods",
  }),
  defineSite({
    id: "zhihu",
    hosts: ["www.zhihu.com", "zhihu.com", "zhuanlan.zhihu.com"],
    rules: [
      // Seen: the explore page and the front page of the columns.
      { kind: "post", selector: '.ExploreHomePage-square a[href*="/question/"]' },
      { kind: "post", selector: ".ExploreSpecialCard-title, .ExploreSpecialCard-contentTitle, .ExploreSpecialCard-contentTag" },
      { kind: "post", selector: ".ExploreRoundtableCard-title, .ExploreRoundtableCard-intro, .ExploreRoundtableCard-questionTitle" },
      { kind: "post", selector: ".ExploreCollectionCard-title, .ExploreCollectionCard-contentTitle, .ExploreCollectionCard-contentExcerpt" },
      { kind: "post", selector: ".ExploreColumnCard-title, .ExploreColumnCard-intro" },
      { kind: "post", selector: ".ColumnHomeColumnCard-title, .ColumnHomeColumnCard-description" },
      { kind: "name", selector: ".ExploreCollectionCard-creatorName" },
      // Signed-in markup, supplied with its text blanked: a question with its answers, a
      // column post, a comment, and the cards beside them.
      { kind: "post", selector: ".QuestionHeader-title, .CommentContent" },
      { kind: "post", selector: ':is(.RichText, .QuestionRichText [itemprop="text"]):not(:has(p))' },
      { kind: "post", selector: ":is(.RichText, .QuestionRichText) :is(p, li, blockquote, h2, h3, figcaption)" },
      { kind: "post", selector: ".PostItem-Title, .PostItem-Summary, .HotSearchCard-itemText" },
      { kind: "hashtag", selector: ".QuestionTopic .TopicLink" },
      { kind: "bio", selector: ".AuthorInfo-badgeText" },
      { kind: "name", selector: ".AuthorInfo-name, .AuthorCard-user-name, [data-id]:has(> .CommentContent) > :not(.CommentContent) a" },
      // Guess: a column post's title, answers in a feed, and the hot list.
      { kind: "post", selector: ".Post-Title, .ContentItem-title, .HotItem-title, .HotItem-excerpt" },
    ],
    // The comment box is a "RichText" too, and its placeholder sits outside the editor.
    ignore: ".RichText--editable",
    post: ".RichText",
  }),
  defineSite({
    id: "vk",
    hosts: ["vk.com", "vk.ru", "m.vk.com", "m.vk.ru"],
    accountHosts: ["id.vk.com", "id.vk.ru"],
    sections: [
      ..."feed im friends groups video videos clips audio audios music apps games market services docs photos albums".split(" "),
      ..."wall gifts stories edit settings faq fave bookmarks support help about jobs dev terms privacy join login restore ads calls mail stickers menu discover".split(" "),
    ],
    rules: [
      // Seen: community walls on desktop and mobile.
      { kind: "post", selector: '[data-testid="showmoretext-in"], [data-testid="showmoretext-in-expanded"]' },
      { kind: "post", selector: ".wall_reply_text" },
      { kind: "bio", selector: '[data-testid="community-description-text"]' },
      { kind: "name", selector: '.PostHeaderTitle__authorName, .reply_author .author, [data-testid="post-header-title"], .CopyPost__authorLink' },
      // Seen: the name on top of a profile, whose two words are in elements of their own.
      { kind: "name", selector: '#owner_page_name, [data-testid="profile-owner-name"]', label: true },
      // Guess: private messages, which need a login.
      { kind: "post", selector: ":is(.ConvoMessage__text, .MessageText, .im-mess--text, .im_msg_text, .mi_text):not(.ConvoList *, .im-page--dialogs *)", region: "shop" },
    ],
    // The "show more" control sits inside the post text.
    ignore: '[role="button"]',
  }),
  defineSite({
    id: "mailru",
    hosts: ["mail.ru", "news.mail.ru"],
    accountHosts: ["id.mail.ru", "account.mail.ru"],
    rules: [
      // Seen: the portal's news block, and a news article.
      { kind: "post", selector: ".news-main__title, .news-main__desc, .news-item > .news-item-link" },
      { kind: "post", selector: '[data-qa="ArticleItem"] p, [data-qa-detail="ArticleLeadDescription"]' },
      { kind: "post", selector: '[data-qa-detail="ArticleLeadTitle"]' },
      // Seen: the portal's present design, whose classes end in a build hash, and its text banners.
      { kind: "post", selector: '[class*="NewsItem_newsItem__title__"], [class*="NewsItem_newsItem__desc__"]' },
      { kind: "post", selector: '[class*="Horoscope_horoscope__title__"], [class*="Horoscope_horoscope__subtitle__"]' },
      { kind: "post", selector: '[class*="Cloud_cloud__title__"], [class*="Cloud_cloud__subtitle__"]' },
      { kind: "post", selector: '[class*="Today_today__"], [class*="Tv_tv__title__"]' },
      { kind: "post", selector: ".tgb__title, .tgb__desc" },
    ],
    post: "main",
  }),
  defineSite({
    id: "mailru",
    hosts: ["e.mail.ru"],
    isMail: true,
    privateSidebar: true,
    privateLists: '[class*="llc" i], [class*="letter-list" i], [class*="dataset" i], [class*="contact" i], [class*="letter-body" i], [class*="letter__body" i]',
    // Guess: webmail needs a login, including whether a letter sits in an iframe.
    rules: [
      { kind: "post", selector: ".thread-subject", region: "shop" },
      { kind: "post", selector: ".letter-body, .letter__body", paragraphs: true, region: "shop" },
    ],
    post: ".letter-body, .letter__body",
    // Guess: whether a reply takes the letter off the page. If so, it finds the letter's own words.
    quoteControls: 'a, button, [role="button"], [role^="menuitem"], [class*="button" i]',
  }),
  defineSite({
    id: "telegram",
    hosts: ["web.telegram.org"],
    accountBoxes: "#auth-pages, .auth-form, #auth-qr-form, #auth-phone-number-form, .settings-container, #Settings",
    privateSidebar: true,
    privateLists: ".chatlist, .chat-list, .ListItem, .search-group, .chat-info, .ChatInfo, .profile-content, .Profile, " +
      ".pinned-container, .pinned-message, .HeaderPinnedMessage, .HeaderPinnedMessageWrapper, .EmbeddedMessage, .reply, " +
      ".peer-title, .fullName",
    isChat: true,
    // Source: morethanwords/tweb (/k) and Ajaxy/telegram-tt (/a). Both fill the box for
    // editing a message from its data, but build a quote reply from the text on screen,
    // so quoting a translated message quotes the translation. The user chose that.
    rules: [
      { kind: "post", selector: ".bubble .message, .Message .text-content", region: "shop" },
      // Source: the pinned message, and the preview of the one a message answers. The same preview
      // stands above the box for writing, where it is a message being edited or answered.
      { kind: "post", selector: ":is(.HeaderPinnedMessage, .HeaderPinnedMessageWrapper) p, .pinned-message-subtitle", region: "shop" },
      { kind: "post", selector: ":is(.EmbeddedMessage p, .reply-subtitle):not(.Composer *, .ComposerEmbeddedMessage *, .chat-input *)", region: "shop" },
      // Source: a bot's buttons. /a hashes the class around them, so its test id is matched as well.
      { kind: "menu", selector: '.InlineButtons button, [data-testid^="inline-button-"], .reply-markup-button', region: "shop" },
    ],
    ignore: ".time, .reactions, .MessageMeta, .Reactions",
  }),
  defineSite({
    id: "weixin",
    hosts: ["wx.qq.com", "wx2.qq.com", "wx8.qq.com", "web.wechat.com", "web.weixin.qq.com", "mp.weixin.qq.com"],
    accountBoxes: ".login, .login_box, .lang",
    privateSidebar: true,
    privateLists: ".chat_list, .contact_list, .nav_view, .chat_item, .contact_item, .header .info, .title_wrap, .members_wrp",
    // Source: the Angular templates and script that wx.qq.com serves before login.
    rules: [
      { kind: "post", selector: ".js_message_plain, .bubble_cont .app .title, .bubble_cont .app .desc" },
      // Seen: a public article on mp.weixin.qq.com.
      { kind: "post", selector: "#activity-name" },
      { kind: "post", selector: "#js_content", paragraphs: true },
      { kind: "name", selector: "#js_name, .wx_follow_nickname_con .nickNameSpan" },
    ],
    post: "#img-content",
  }),
  defineSite({
    id: "tencentdocs",
    hosts: ["docs.qq.com"],
    privateSidebar: true,
    privateLists:
      '[data-content-editable-root], [class*="doc-title" i], [class*="doc-name" i], [class*="docname" i], [class*="doc-item" i], ' +
      '[class*="file-title" i], [class*="file-name" i], [class*="filename" i], [class*="file-item" i], [class*="breadcrumb" i]',
    display: "overlay",
    readEditable: true,
    rules: [
      // Seen on public files: smart documents, and the outline beside a Word document.
      // The Word document's own body is a canvas, so it cannot be read or translated.
      { kind: "post", selector: '[data-content-editable-leaf="true"]' },
      { kind: "post", selector: ".headline-inner-text" },
    ],
    post: "body",
  }),
  defineSite({
    id: "telegraph",
    hosts: ["telegra.ph"],
    privateSidebar: true,
    privateLists: ".tl_article_content",
    readEditable: true,
    // Source: on the page for a new article the editor is off while a draft loads and while the
    // article is sent, and a change of its text then is saved as the draft.
    rulesOn: /^[^/]+\/[^/]/,
    // Seen on a public article. It is shown in the very Quill editor that its author's
    // "Edit" button switches on, so the text is read and changed only while that editor is off.
    rules: [
      { kind: "post", selector: '.tl_article:not(.tl_article_edit, .tl_article_saving, :has(.ql-editor:not([contenteditable="false"]))) .tl_article_header h1' },
      {
        kind: "post",
        selector:
          '.ql-editor[contenteditable="false"]:not(.tl_article_edit *, .tl_article_saving *) :is(h1, h3, h4, p, li, blockquote, aside, figcaption)',
      },
    ],
    post: ".tl_article",
    // Source: it takes the captions off the page before it turns the editor on.
    quoteControls: "#_edit_button, .edit_button",
  }),
  defineSite({
    id: "notion",
    hosts: ["www.notion.so", "notion.so", "app.notion.com", ".notion.site"],
    privateSidebar: true,
    // A document's own tabs and buttons are part of it, and pages, workspaces and folders are named by the user.
    privateLists:
      '.notion-page-content, [data-content-editable-root], .notion-sidebar-switcher, [class*="breadcrumb" i], .notion-page-block, .notion-collection-item',
    readEditable: true,
    // Only what cannot be edited is translated: `safety.ts` keeps the rest from being read or changed.
    rules: [
      // Seen on public notion.site pages: titles and texts. The signed-in editor is unverified.
      { kind: "post", selector: '[data-content-editable-leaf="true"], .content-editable-leaf-rtl[contenteditable="false"]' },
      { kind: "post", selector: '.notion-page-block h1, h1[contenteditable="false"]' },
      // Seen: links to further pages, in a document that is not being edited.
      // Its title stands outside the content, and may be all of it that can be edited.
      {
        kind: "post",
        selector: '.notion-page-content a[href] .notranslate:not(.notion-record-icon, :is(.notion-frame, [data-content-editable-root], .notion-page-content):has([contenteditable="true"]) *)',
      },
      // Guess: cards on a board, in a gallery or in a list.
      { kind: "post", selector: '.notion-collection-item :is([contenteditable="false"]:not(:has(a)), .notranslate:not(.notion-record-icon))' },
    ],
    ignore: ".notion-code-block",
    post: "body",
    // Source: within its root Notion puts every text back that it did not change itself, except in
    // a "void", and takes a change around the caret for typing, which it saves where that is allowed.
    exemption: (body) => {
      if (!body.closest("[data-content-editable-root], [data-content-editable-void]")?.hasAttribute("data-content-editable-root")) return undefined;
      // A public page is never edited. In a workspace a locked one can be unlocked, and what is typed into a void is lost.
      if (new URL(location.href).hostname.endsWith(".notion.site") && !document.querySelector('[contenteditable="true"]')) return "data-content-editable-void";
      return holdsSelection(body) ? false : undefined;
    },
    // Source: nor does it put anything back around an error, and attributes of the root itself it does not watch.
    guardPause: { root: "[data-content-editable-root]", attribute: "data-content-editable-error" },
  }),
  defineSite({
    id: "dzen",
    hosts: ["dzen.ru", "www.dzen.ru"],
    accountHosts: ["passport.yandex.ru"],
    // Classes end in a build hash and start with the name of the bundle, so the part between is matched.
    rules: [
      // Seen: cards on the front page, of articles and of videos.
      { kind: "post", selector: '[data-testid="card-part-title"], [data-testid="card-title"], [class*="card-description__description-"]' },
      { kind: "post", selector: '[class*="card-top-avatar__text-"], [class*="OpertopWidgetItem-desktop__storyT"]' },
      // Seen: an article, a news story, and the comments picked out below an article. The full list needs a press.
      { kind: "post", selector: '[data-testid="article-title"], [data-testid="article-render__block"], [class*="rich-text__p-"], [data-testid="story-title"]' },
      { kind: "post", selector: '[class*="comments-drum__text-"]' },
      {
        kind: "name",
        selector:
          '[class*="card-header__title-"], [class*="content-header__channelName-"], [class*="author-title__text-"], [class*="channel-info__title-"], [class*="comments-drum__authorName"], [class*="StoryHeadWithMedia-desktop__autho"], [class*="OpertopWidgetItem-desktop__agency"]',
      },
    ],
    post: '[data-testid="article-item-content"]',
    sections: "news articles video shorts explore about predictions games tv".split(" "),
    // The weather comes with the reader's own city.
    privateLists: '[data-testid="weather-widget"]',
  }),
  defineSite({
    id: "vcru",
    hosts: ["vc.ru"],
    rules: [
      // Seen: the feed, an article, and its comments.
      { kind: "post", selector: ".content-title, .block-text:not(:has(p)), .block-text p, .block-header, .block-list li, .block-quote__text" },
      { kind: "post", selector: ".comment-text, .content-comment__text, .news-widget__title" },
      { kind: "channel", selector: ".content-header__topic" },
      { kind: "name", selector: ".author__name" },
    ],
    post: ".content",
  }),
  defineSite({
    id: "taobao",
    // Alipay takes the payment for an order. Seen: `cashier` hands it on to a host such as `cashierea179`,
    // another one from one time to the next, while `excashier` keeps it.
    hosts: [".taobao.com", "cashier.alipay.com", "excashier.alipay.com"],
    numberedHosts: /^cashier[a-z0-9-]+\.alipay\.com$/,
    rules: [
      // Seen on the front page: goods, banners, entries, and the invitation to log in.
      { kind: "post", selector: ".info-wrapper-title, .info-wrapper-title-text, .business-entry-live-card-inner-title, .business-entry-title-card-top-title" },
      { kind: "post", selector: ".home-ad-banner-item-title-top, .home-ad-banner-item-title-middle, .home-ad-banner-item-subtitle" },
      { kind: "post", selector: ".login-guide-title, .login-guide-desc" },
      // Seen: the tabs above the goods.
      { kind: "menu", selector: ".smallTabTitle" },
      // Guess: search results, and an item with its reviews. Both asked to log in.
      { kind: "post", selector: '[class*="mainTitle--"], [class*="Title--title--"], [class*="ItemTitle--"], [class*="Comments--"] [class*="content--"]' },
      { kind: "name", selector: '[class*="shopName" i]' },
    ],
    ...SHOP,
  }),
  defineSite({
    id: "jd",
    hosts: [".jd.com"],
    rules: [
      // Seen: goods on the front pages of the mainland and the global site.
      { kind: "post", selector: ".item_title, .more2_info_name" },
      // Guess: search results, and an item with its reviews. Both asked to log in.
      { kind: "post", selector: ".sku-name, .gl-item .p-name em, .comment-con" },
      { kind: "name", selector: '[class*="shopName" i]' },
    ],
    // The reader's own city.
    privateLists: '[id^="ttbar-mycity"], [id^="areamini"]',
    ...SHOP,
  }),
  defineSite({ id: "github", hosts: ["github.com"], ...GITHUB }),
];

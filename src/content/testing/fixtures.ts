import type { SiteId } from "../../lib/sites";

/**
 * Markup cut down from what each site really serves; text is shortened.
 * `evidence` says how far that goes: `seen` was captured from a live public page
 * without logging in, `source` follows the site's published client code, and
 * `earlier` follows the notes in the Discord and X adapters, which predate this file.
 * `guess` only proves that our own selector works, not that the site matches it.
 */
export interface Fixture {
  id: SiteId;
  url: string;
  evidence: "seen" | "source" | "earlier" | "guess";
  html: string;
  /** Every text that must be sent for translation, in any order. */
  sent: string[];
}

/** A comment as bilibili nests it: components inside components' shadow roots. */
const shadow = (tag: string, inner: string) =>
  `<${tag}><template shadowrootmode="open">${inner}</template></${tag}>`;

export const FIXTURES: Fixture[] = [
  {
    id: "discord",
    url: "https://discord.com/channels/1/2",
    evidence: "earlier",
    html: `<ol data-list-id="chat-messages"><li id="chat-messages-1-2"><div class="contents_c1"><h3><span class="username_c1">老王同学</span></h3>
      <div id="message-content-2" class="markup_f8 messageContent_f8"><span>你好朋友们</span></div></div>
      <div class="embedFull_b0"><div class="embedTitle_b0"><span>活动公告</span></div><div class="embedDescription_b0">今晚八点开始</div></div>
      <button type="button" class="button_a1"><div class="contents_a1">立即参加</div></button></li>
      <li id="chat-messages-1-3"><div id="message-content-3" class="markup_f8 messageContent_f8">明天再聊吧</div></li></ol>`,
    sent: ["你好朋友们", "活动公告", "今晚八点开始", "立即参加", "明天再聊吧"],
  },
  {
    id: "x",
    url: "https://x.com/home",
    evidence: "earlier",
    html: `<main><div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet"><div data-testid="User-Name"><a href="/u"><span>山田さん</span></a></div>
      <div data-testid="tweetText" lang="ja"><span>今日はいい天気です</span></div></article></div></div></main>`,
    sent: ["今日はいい天気です"],
  },
  {
    id: "douyin",
    url: "https://www.douyin.com/jingxuan",
    evidence: "seen",
    html: `<div class="yk_ZBkpk"><div class="gkRBxZW6"><span data-feed-ad-click-refer="title">门开了，退路就没了</span></div>
      <div class="rEDnbfEe"><span class="qpAHFYJ5" data-feed-ad-click-refer="name">@<span>乐乐的频道</span></span><span>12月11日</span></div></div>`,
    sent: ["门开了，退路就没了"],
  },
  {
    id: "xiaohongshu",
    url: "https://www.rednote.com/explore",
    evidence: "seen",
    html: `<section><div class="footer"><a href="/discovery/item/1" class="title"><span>city的打工人有福了</span></a>
      <div class="author-wrapper"><a class="author"><span class="name">王草莓的朋友圈</span></a></div></div></section>`,
    sent: ["city的打工人有福了"],
  },
  {
    id: "bilibili",
    url: "https://www.bilibili.com/video/BV1",
    evidence: "seen",
    html: `<h1 class="video-title special-text-indent">为什么美国宁可逼出中国自研</h1>
      <div class="basic-desc-info"><span class="desc-info-text">好痛苦，缩减到25分钟。</span></div>
      <div class="video-page-card-small"><div class="info"><a><p class="title">选择大于努力的时代到了</p></a></div></div>
      ${shadow(
        "bili-comments",
        shadow("bili-comment-thread-renderer", shadow("bili-comment-renderer", shadow("bili-rich-text", `<p id="contents"><span>最难找的一集</span></p>`))) +
          shadow("bili-comment-box", `<p id="contents">请输入内容</p>`),
      )}`,
    sent: ["为什么美国宁可逼出中国自研", "好痛苦，缩减到25分钟。", "选择大于努力的时代到了", "最难找的一集"],
  },
  {
    id: "qqnews",
    url: "https://news.qq.com/rain/a/1",
    evidence: "seen",
    html: `<div class="content"><div class="content-article"><h1>女子带狗进火锅店</h1><p class="media-meta"><span>2026-12-24 22:17</span></p>
      <div class="rich_media_content"><p>近日，视频引发热议。</p><p><strong>【来源：新京报】</strong></p></div></div></div>
      <div class="qnr-collapse-text qnc-comment__content"><span><span class="qnc-emoji-text-parser qnc-comment__content">只要重罚一次当成典型</span></span></div>`,
    sent: ["女子带狗进火锅店", "近日，视频引发热议。", "【来源：新京报】", "只要重罚一次当成典型"],
  },
  {
    id: "toutiao",
    url: "https://www.toutiao.com/article/1/",
    evidence: "seen",
    html: `<div class="article-content"><h1>珍贵画面！</h1><div class="article-meta"><span>2026-12-11 07:29</span></div>
      <article class="syl-article-base tt-article-content"><p>他是中国航天事业奠基人。</p></article></div>
      <div class="comment-info"><div class="user-name"><span class="name">暖心用户</span></div><div class="body"><p class="content">致敬伟大的科学家钱老！</p></div></div>
      <div class="feed-card-article-l"><a class="title">中东大变局的机会真来了？</a></div>`,
    sent: ["珍贵画面！", "他是中国航天事业奠基人。", "致敬伟大的科学家钱老！", "中东大变局的机会真来了？"],
  },
  {
    id: "weibo",
    url: "https://weibo.com/7916268037/RxAWveIxa",
    evidence: "seen",
    html: `<header><a usercard="7916" class="_cut_ygi5b_97 _name_ygi5b_120"><span title="LGC传奇杯">LGC传奇杯</span></a></header>
      <div class="wbpro-feed-content"><div class="_text_gy36w_2 _ogText_gy36w_69 wbpro-feed-ogText"><div class="_wbtext_gy36w_45">各位观众、参赛战队：<br><br>虎牙主办方获悉 ...<span class="expand">展开</span></div>
        <div><div class="_transGap_gy36w_93"><a class="_text_13b2e_5"><span>Translate content</span></a></div></div></div></div>
      <div class="wbpro-form"><textarea id="comment-textarea-1"></textarea></div>
      <div class="item1"><div class="item1in"><div class="con1"><div class="text"><a href="/u/32" usercard="32">胆大心细冷静</a><span class="_colon_1dfdo_35">:</span><span>真是命大，昏迷一天还能醒</span></div>
        <div class="info"><div>26-12-25 19:14 <span>内蒙古</span></div></div></div></div></div>
      <div class="item2"><div class="con2"><div class="text"><a href="/u/79" usercard="79">小狗培训班</a><span class="_colon_1dfdo_35">:</span><span><a href="/n/x">@毛茸茸的小五</a> 真就是了…</span></div></div></div>`,
    sent: ["各位观众、参赛战队：", "虎牙主办方获悉 ...", "真是命大，昏迷一天还能醒", "真就是了…"],
  },
  {
    id: "weibo",
    url: "https://m.weibo.cn/status/5380149293881988",
    evidence: "seen",
    html: `<div class="m-text-box"><a><h3 class="m-text-cut">人民日报社</h3></a><h4 class="m-text-cut"><span class="time">2小时前</span></h4></div>
      <article class="weibo-main"><div class="weibo-og"><div class="weibo-text">近日，警方通报少数网民<a href="https://m.weibo.cn/search?q=1" data-hide=""><span class="surl-text">#你好明天#</span></a>已受到处罚 ...<a href="/status/5380149293881988">全文</a></div></div></article>
      <div class="comment-content"><div class="m-text-box"><div class="m-box-center-a"><h4 class="m-text-cut">评论的人</h4></div><h3>支持用力打假！<span class="url-icon"><img alt="[拳頭]"></span></h3></div></div>`,
    sent: ["近日，警方通报少数网民", "你好明天", "已受到处罚 ...", "支持用力打假！"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/hottopic/browse/hottopic?topic_id=28374794",
    evidence: "seen",
    html: `<div class="topic-title-wrapper"><h2 class="topic-title">发个年度打分贴</h2><span class="realtime-num">实时讨论:</span></div><p class="topic-desc"> 挑一个发帖，你来出题！</p>
      <div class="edui-editor-body"><div id="ueditor_replace" class="edui-body-container" contenteditable="true"><p>正在写的贴子</p></div></div>
      <ul class="thread-list"><li class="thread-item"><div class="left"><span class="reply-num">3240</span></div><div class="center"><a href="/p/11" class="title track-thread-title">你们根据实力来打分</a>
        <p class="content">代表作不够硬</p><p class="from-forum">来自<a class="forum-name">起点吧</a></p></div>
        <div class="right"><p class="author-info"><a class="j_user_card"> 我我发财</a></p><span class="last-time">00:00</span></div></li></ul>`,
    sent: ["发个年度打分贴", "挑一个发帖，你来出题！", "你们根据实力来打分", "代表作不够硬", "起点吧"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/p/1",
    evidence: "guess",
    html: `<h3 class="core_title_txt">大家怎么看这件事</h3><div class="p_author_name">楼主大人</div><div class="d_post_content">我觉得还不错</div><span class="lzl_content_main">同意楼上说的</span>`,
    sent: ["大家怎么看这件事", "我觉得还不错", "同意楼上说的"],
  },
  {
    id: "vk",
    url: "https://vk.ru/team",
    evidence: "seen",
    html: `<div data-testid="showmoretext"><div data-testid="showmoretext-in"><div>Встречайте совершенно новый сайт <a href="/x">vk.app/Mbt0dDce</a></div><span role="button" tabindex="0">Показать ещё</span></div></div>
      <div class="reply_author"><a class="author">Алина Балдина</a></div>
      <div class="reply_text"><div id="wpt-1_2"><div class="wall_reply_text">Ссылка на магазин<br>Давайте дружить</div></div></div>`,
    sent: ["Встречайте совершенно новый сайт", "Ссылка на магазин", "Давайте дружить"],
  },
  {
    id: "mailru",
    url: "https://mail.ru/",
    evidence: "seen",
    html: `<div class="news-main__text-wrapper"><div class="news-main__title"><p class="i-link-deco">МИД Финляндии вызвал посла</p></div></div>
      <li class="news-item-container"><div class="news-item"><a class="news-item-link">Взрыв уничтожил дома</a></div></li>`,
    sent: ["МИД Финляндии вызвал посла", "Взрыв уничтожил дома"],
  },
  {
    id: "mailru",
    url: "https://e.mail.ru/inbox/0:1:0/",
    evidence: "guess",
    html: `<h2 class="thread-subject">Счёт за декабрь</h2><div class="letter-body"><p>Добрый день, коллеги</p><p>ivan@example.ru</p></div>`,
    sent: ["Счёт за декабрь", "Добрый день, коллеги"],
  },
  {
    id: "kook",
    url: "https://www.kookapp.cn/app/channels/1/2",
    evidence: "source",
    html: `<div class="message-right"><div class="message-content">今晚一起玩吗</div></div><div class="markdown-preview">服务器公告更新</div>`,
    sent: ["今晚一起玩吗", "服务器公告更新"],
  },
  {
    id: "telegram",
    url: "https://web.telegram.org/a/#1",
    evidence: "source",
    html: `<div class="Message"><div class="content-inner"><div class="text-content clearfix with-meta">Привет, как дела<span class="MessageMeta">изменено 12:30</span></div></div></div>
      <div class="bubble"><div class="bubble-content"><div class="message spoilers-container">До встречи завтра<span class="time">вчера 12:31</span></div></div></div>`,
    sent: ["Привет, как дела", "До встречи завтра"],
  },
  {
    id: "weixin",
    url: "https://wx.qq.com/",
    evidence: "source",
    html: `<div class="message you"><div class="content"><h4 class="nickname">老王同学</h4><div class="bubble js_message_bubble"><div class="bubble_cont">
      <div class="plain"><pre class="js_message_plain">明天几点见面？</pre></div></div></div></div></div>`,
    sent: ["明天几点见面？"],
  },
  {
    id: "tencentdocs",
    url: "https://docs.qq.com/aio/p/1",
    evidence: "seen",
    html: `<div id="root-editable" contenteditable="false"><div class="sc-text-input-content" contenteditable="false" data-content-editable-leaf="true">
      <span data-type="string-token">腾讯文档全端版本介绍</span></div></div>`,
    sent: ["腾讯文档全端版本介绍"],
  },
  {
    id: "tencentdocs",
    url: "https://docs.qq.com/doc/p/1",
    evidence: "seen",
    // A Word document: canvas body, so only the outline can be read.
    html: `<div class="headline"><div class="headline-text"><span class="headline-inner-text">我们收集的信息</span></div></div>
      <div id="doc-editor"><canvas></canvas><div id="melo-hidden-editor" contenteditable="true" role="textbox">正在输入的内容</div></div>`,
    sent: ["我们收集的信息"],
  },
  {
    id: "telegraph",
    url: "https://telegra.ph/api",
    evidence: "seen",
    html: `<main class="tl_article"><header class="tl_article_header"><address><a rel="author">作者名字</a></address></header>
      <article id="_tl_editor" class="tl_article_content ql-container ql-disabled"><div class="ql-editor" contenteditable="false"><h1 dir="auto">Telegraph API</h1>
      <p dir="auto">is a minimalist publishing tool</p><ul><li><em>String, 1-32 characters</em></li></ul></div></article></main>`,
    sent: ["is a minimalist publishing tool", "Telegraph API", "String, 1-32 characters"],
  },
  {
    id: "notion",
    url: "https://notion.notion.site/Page-1",
    evidence: "seen",
    html: `<div class="whenContentEditable" data-content-editable-root="true"><div class="notion-selectable notion-text-block"><div>
      <div class="content-editable-leaf-rtl" contenteditable="false" data-content-editable-leaf="true">We look forward to working with <a href="/h">the security community</a></div></div></div></div>`,
    sent: ["We look forward to working with", "the security community"],
  },
];

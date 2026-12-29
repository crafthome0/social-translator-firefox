import type { SiteId } from "../../lib/sites";

/**
 * Markup cut down from what each site really serves. Tags and classes are the site's;
 * every name, number, comment, headline and place in them is made up.
 * `evidence` says how far that goes: `seen` was captured from a live public page
 * without logging in, `source` follows the site's published client code, and
 * `skeleton` follows signed-in markup supplied with its text blanked.
 * `earlier` follows the notes in the Discord and X adapters, which predate this file.
 * `guess` only proves that our own selector works, not that the site matches it.
 */
export interface Fixture {
  id: SiteId;
  url: string;
  evidence: "seen" | "source" | "skeleton" | "earlier" | "guess";
  html: string;
  /** Every text that must be sent for translation, in any order; the site's own buttons and links come last. */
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
    html: `<ol data-list-id="chat-messages"><li id="chat-messages-1-2"><div class="contents_c1"><h3><span class="username_c1">测试用户甲</span></h3>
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
    html: `<div class="yk_ZBkpk"><div class="gkRBxZW6"><span data-feed-ad-click-refer="title">示例短片的标题</span></div>
      <div class="rEDnbfEe"><span class="qpAHFYJ5" data-feed-ad-click-refer="name">@<span>测试频道甲</span></span><span>12月11日</span></div></div>`,
    sent: ["示例短片的标题"],
  },
  {
    id: "xiaohongshu",
    url: "https://www.rednote.com/explore",
    evidence: "seen",
    html: `<section><div class="footer"><a href="/discovery/item/1" class="title"><span>demo笔记的标题在这里</span></a>
      <div class="author-wrapper"><a class="author"><span class="name">测试作者甲</span></a></div></div></section>`,
    sent: ["demo笔记的标题在这里"],
  },
  {
    id: "bilibili",
    url: "https://www.bilibili.com/video/BV1",
    evidence: "seen",
    html: `<h1 class="video-title special-text-indent">示例视频的标题在这里</h1>
      <div class="basic-desc-info"><span class="desc-info-text">这段简介，是编写的25个字。</span></div>
      <div class="video-page-card-small"><div class="info"><a><p class="title">另一个示例视频的标题</p></a></div></div>
      ${shadow(
        "bili-comments",
        shadow("bili-comment-thread-renderer", shadow("bili-comment-renderer", shadow("bili-rich-text", `<p id="contents"><span>这是一条示例评论</span></p>`))) +
          shadow("bili-comment-box", `<p id="contents">请输入内容</p>`),
      )}`,
    sent: ["示例视频的标题在这里", "这段简介，是编写的25个字。", "另一个示例视频的标题", "这是一条示例评论"],
  },
  {
    id: "qqnews",
    url: "https://news.qq.com/rain/a/1",
    evidence: "seen",
    html: `<div class="content"><div class="content-article"><h1>示例新闻的标题</h1><p class="media-meta"><span>2026-01-02 03:04</span></p>
      <div class="rich_media_content"><p>这是编写的，第一段正文。</p><p><strong>【来源：示例来源】</strong></p></div></div></div>
      <div class="qnr-collapse-text qnc-comment__content"><span><span class="qnc-emoji-text-parser qnc-comment__content">这是一条编写的读者评论</span></span></div>`,
    sent: ["示例新闻的标题", "这是编写的，第一段正文。", "【来源：示例来源】", "这是一条编写的读者评论"],
  },
  {
    id: "toutiao",
    url: "https://www.toutiao.com/article/1/",
    evidence: "seen",
    html: `<div class="article-content"><h1>示例文章标题！</h1><div class="article-meta"><span>2026-01-02 03:04</span></div>
      <article class="syl-article-base tt-article-content"><p>这是编写的一段正文。</p></article></div>
      <div class="comment-info"><div class="user-name"><span class="name">测试用户丙</span></div><div class="body"><p class="content">写得很好，谢谢分享！</p></div></div>
      <div class="feed-card-article-l"><a class="title">推荐的示例文章是哪篇？</a></div>`,
    sent: ["示例文章标题！", "这是编写的一段正文。", "写得很好，谢谢分享！", "推荐的示例文章是哪篇？"],
  },
  {
    id: "weibo",
    url: "https://weibo.com/1000000001/AbCdEfGh1",
    evidence: "seen",
    html: `<header><a usercard="1001" class="_cut_ygi5b_97 _name_ygi5b_120"><span title="测试博主甲">测试博主甲</span></a></header>
      <div class="wbpro-feed-content"><div class="_text_gy36w_2 _ogText_gy36w_69 wbpro-feed-ogText"><div class="_wbtext_gy36w_45">各位读者、测试人员：<br><br>示例主办方通知 ...<span class="expand">展开</span></div>
        <div><div class="_transGap_gy36w_93"><a class="_text_13b2e_5"><span>Translate content</span></a></div></div></div></div>
      <div class="wbpro-form"><textarea id="comment-textarea-1"></textarea></div>
      <div class="item1"><div class="item1in"><div class="con1"><div class="text"><a href="/u/1002" usercard="1002">测试用户丁</a><span class="_colon_1dfdo_35">:</span><span>这条评论，是编写的示例</span></div>
        <div class="info"><div>26-01-02 03:04 <span>某地</span></div></div></div></div></div>
      <div class="item2"><div class="con2"><div class="text"><a href="/u/1003" usercard="1003">测试用户戊</a><span class="_colon_1dfdo_35">:</span><span><a href="/n/x">@测试用户己</a> 回复的示例…</span></div></div></div>`,
    sent: ["各位读者、测试人员：", "示例主办方通知 ...", "这条评论，是编写的示例", "回复的示例…", "Translate content"],
  },
  {
    id: "weibo",
    url: "https://m.weibo.cn/status/1000000000000001",
    evidence: "seen",
    html: `<div class="m-text-box"><a><h3 class="m-text-cut">测试媒体号</h3></a><h4 class="m-text-cut"><span class="time">2小时前</span></h4></div>
      <article class="weibo-main"><div class="weibo-og"><div class="weibo-text">今天，示例机构发布了一条<a href="https://m.weibo.cn/search?q=1" data-hide=""><span class="surl-text">#示例主题#</span></a>的编写通知 ...<a href="/status/1000000000000001">全文</a></div></div></article>
      <div class="comment-content"><div class="m-text-box"><div class="m-box-center-a"><h4 class="m-text-cut">评论的人</h4></div><h3>评论也是编写的！<span class="url-icon"><img alt="[拳頭]"></span></h3></div></div>`,
    sent: ["今天，示例机构发布了一条", "示例主题", "的编写通知 ...", "评论也是编写的！"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/hottopic/browse/hottopic?topic_id=10000001",
    evidence: "seen",
    html: `<div class="topic-title-wrapper"><h2 class="topic-title">示例话题讨论贴</h2><span class="realtime-num">实时讨论:</span></div><p class="topic-desc"> 这是编写的，话题说明！</p>
      <div class="edui-editor-body"><div id="ueditor_replace" class="edui-body-container" contenteditable="true"><p>正在写的贴子</p></div></div>
      <ul class="thread-list"><li class="thread-item"><div class="left"><span class="reply-num">12</span></div><div class="center"><a href="/p/11" class="title track-thread-title">示例贴子的标题</a>
        <p class="content">示例贴子的摘要</p><p class="from-forum">来自<a class="forum-name">示例吧</a></p></div>
        <div class="right"><p class="author-info"><a class="j_user_card"> 测试用户庚</a></p><span class="last-time">00:00</span></div></li></ul>`,
    sent: ["示例话题讨论贴", "这是编写的，话题说明！", "示例贴子的标题", "示例贴子的摘要", "示例吧"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/f?kw=%E7%A4%BA%E4%BE%8B",
    evidence: "seen",
    html: `<form class="search-mid"><div class="frs-search-tag"><div class="forum-name"><span class="forum-name-main">搜索框里的</span><span class="forum-name-suffix">吧</span></div></div></form>
      <div class="list-item"><a class="forum-card-wrapper"><div class="name-info"><div class="forum-name">左边示例</div><div class="forum-suffix">吧</div></div></a></div>
      <div class="top-thread-card"><a class="top-thread-card-item"><div class="thread-title"><div class="text-folding-container"><span><span class="thread-tag">置顶</span></span><span><span>示例活动现在开始</span></span></div></div>
        <div class="thread-content tb-richtext"><span class="text">编写的活动说明</span><span class="clamp-char">...<span>全文</span></span></div></a></div>
      <div class="virtual-list-item"><div class="thread-card"><a class="thread-content-link"><div class="head-line"><a class="head-name">测试用户壬</a><div class="desc-info">回复于1小时前</div></div>
        <div class="thread-link-zone"><div class="thread-title"><div class="tb-richtext title-richtext"><!----><span class="title-prefix">求助</span><span class="text">示例提问的标题</span><!----></div></div>
        <div class="thread-content"><div class="tb-richtext"><span class="text">示例提问的正文</span></div></div></div></a><div class="action-bar-container"><span class="action-number">分享</span></div></div></div>
      <div class="frs-sidebar"><p class="intro-title">示例吧的简介</p><div class="forum-intro"><div class="expand-btn"><span>...<span class="btn-text">展开</span></span></div><span class="intro-content"><span>示例吧的详细介绍</span></span></div>
        <div class="owner-list"><a class="forum-card-wrapper"><div class="forum-name">测试吧主癸</div></a></div><p class="rule-content">第一条示例规定</p></div>`,
    sent: ["左边示例", "置顶", "示例活动现在开始", "编写的活动说明", "求助", "示例提问的标题", "示例提问的正文", "示例吧的简介", "示例吧的详细介绍", "第一条示例规定", "展开"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/p/10000001",
    evidence: "seen",
    html: `<div class="image-text"><div class="pb-title-wrap"><span class="pb-title"><!----> 示例贴子的大标题 </span></div><div class="pb-content-wrap"><div class="richtext-item"><span class="pb-text-wrapper"><span>楼主编写的正文</span><div></div><span>正文的第二行</span></span></div></div></div>
      <div class="virtual-list-item"><div class="pb-comment-item"><div class="head-info"><a class="head-name"> 测试用户子 </a></div><div class="comment-content"><div class="pb-rich-text"><div class="pb-content-item"><span class="pb-text-wrapper text"><span>编写的一条回复</span></span></div></div>
        <div class="comment-desc-left"><span>第3楼</span></div><div class="lzl-wrapper"><div class="pb-lzl-item"><div class="pb-content-item"><span class="pb-text-wrapper text"><span>答复</span></span><a class="pb-at">测试用户丑</a><span class="pb-text-wrapper text"><span>：编写的楼中楼</span></span></div></div></div></div></div></div>
      <div class="reply-area"><div contenteditable="true"><span class="pb-text-wrapper">正在写的回复</span></div></div>
      <div class="enter-forum-content"><p class="forum-des">编写的吧简介</p></div>`,
    sent: ["示例贴子的大标题", "楼主编写的正文", "正文的第二行", "编写的一条回复", "答复", "：编写的楼中楼", "编写的吧简介"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/f/search/res?qw=%E7%A4%BA%E4%BE%8B",
    evidence: "seen",
    html: `<div class="thread-content"><div class="threadcardclass"><div class="thread-card-top"><div class="forum-name"><span class="forum-name-text">搜到的<font class="tb-highlight">示例</font>讨论吧</span></div><span class="forum-attention user">测试用户寅</span><span>发布于 2026-01-02</span></div>
        <div class="title-content-wrap"><div class="title-wrap"><span>搜到的贴子标题</span></div><div class="abstract-wrap"><span>搜到的贴子摘要</span></div></div></div></div>
      <div class="topic-info"><div class="topic-index"><span class="number">4</span></div><div class="topic-name">编写的热门话题</div></div>
      <a class="hot-thread"><span class="thread-title">编写的热门贴子</span></a>`,
    sent: ["搜到的", "示例", "讨论吧", "搜到的贴子标题", "搜到的贴子摘要", "编写的热门话题", "编写的热门贴子"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/home/main?id=1",
    evidence: "seen",
    html: `<div class="user-info"><div class="head-name">测试用户卯</div><span class="uid">ID 100000001</span></div>
      <div class="thread-card"><a class="thread-card-content"><div class="thread-title"><span class="tip">求助</span><span class="title-text">主页贴子的标题</span></div><div class="thread-content"><div class="tb-richtext"><span class="text">主页贴子的正文</span></div></div></a>
        <a class="forum-source"><span class="from">发表于：</span><span class="forum">来源示例</span><span>吧</span></a></div>
      <div class="user-intro"><div class="text-folding-container"><span class="text-content">编写的个人简介</span></div></div>`,
    sent: ["求助", "主页贴子的标题", "主页贴子的正文", "来源示例", "编写的个人简介", "发表于：", "吧"],
  },
  {
    id: "tieba",
    url: "https://tieba.baidu.com/p/1",
    evidence: "guess",
    html: `<h3 class="core_title_txt">大家怎么看这件事</h3><div class="p_author_name">楼主大人</div><div class="d_post_content">我觉得还不错</div><span class="lzl_content_main">同意楼上说的</span>`,
    sent: ["大家怎么看这件事", "我觉得还不错", "同意楼上说的"],
  },
  {
    id: "niconico",
    url: "https://www.nicovideo.jp/watch/sm1000001",
    evidence: "seen",
    html: `<div data-name="stage"><div data-name="comment"><canvas></canvas></div></div>
      <div><h1 class="fs_xl fw_bold">架空の動画 -テスト用-</h1><div><time>2026/1/2</time><span>1,234</span></div></div>
      <div><a data-anchor="1" data-anchor-area="tags" data-anchor-href="/tag/x" href="/tag/x"><span>テスト用のタグ</span></a></div>
      <section><header><div aria-label="詳細を開閉する"><h1 class="fw_bold lc_1">動画の詳細情報</h1></div></header>
        <div data-decoration-video-id="sm1000001"><div class="Pressable cursor_default"><p class="lh_l">架空の動画の説明文です</p></div><dl><dt>投稿日時</dt></dl></div></section>
      <div class="pos_relative"><div data-index="0" style="transform: translateY(0px)"><div class="Pressable cursor_pointer"><div><p class="lc_3" tabindex="0">これは架空の15番目のコメント</p><p><span>00:00</span></p></div>
        <span><button aria-label="ニコるボタン 12件">12</button></span></div></div></div>
      <textarea>書きかけのコメント</textarea>
      <div><a data-anchor-href="/watch/sm1000002" href="/watch/sm1000002">別の架空の動画</a><div class="c_textOnLayer.lowEm fs_s lc_1">その動画の説明。</div></div>
      <a data-anchor-href="/user/1000001" href="/user/1000001"><p class="fw_bold lc_1">テスト投稿者</p></a>`,
    sent: ["架空の動画 -テスト用-", "テスト用のタグ", "架空の動画の説明文です", "これは架空の15番目のコメント", "別の架空の動画", "その動画の説明。", "動画の詳細情報"],
  },
  {
    id: "niconico",
    url: "https://live.nicovideo.jp/",
    evidence: "seen",
    html: `<div class="___program-summary___PzCtd program-summary"><p class="___program-title___UJK1c program-title"><a href="/watch/lv1">第12話「架空の題」</a></p></div>
      <div class="___program-provider-card___TxJNS program-provider-card"><a class="___name-label___V_xeM name-label">テスト配信者</a></div>`,
    sent: ["第12話「架空の題」"],
  },
  {
    id: "yahoojapan",
    url: "https://news.yahoo.co.jp/articles/a1b2",
    evidence: "seen",
    html: `<article id="uamods"><header><h1 class="sc-b9d776c0-1">架空の人物、番組開始を発表</h1><p><time>12/25(金)</time></p></header>
      <div class="article_body highLightSearchTarget"><figure><figcaption><a>架空の写真の説明</a></figcaption></figure><p>架空の人物が新しい番組「<a data-query="x">テスト放送局の時間</a>」に出演。</p></div>
      <a href="https://news.yahoo.co.jp/articles/a1b2/comments">コメントを見る</a></article>
      <a href="https://news.yahoo.co.jp/pickup/1000001"><div><h1><span>架空のお知らせ 配信を開始</span></h1><time>12/25(金) 6:01</time></div></a>`,
    sent: ["架空の人物、番組開始を発表", "架空の写真の説明", "架空の人物が新しい番組「", "テスト放送局の時間", "」に出演。", "架空のお知らせ 配信を開始", "コメントを見る"],
  },
  {
    id: "yahoojapan",
    url: "https://news.yahoo.co.jp/articles/a1b2/comments",
    evidence: "seen",
    html: `<article id="comment-main"><header><h1><a href="https://news.yahoo.co.jp/articles/a1b2">架空の記事の見出し</a></h1></header><ul><li><article><div><p>このコメントを削除しますか？</p></div>
      <article><div><div><h2><a>tester01</a></h2></div><button>非表示・報告</button><ul><li><span>今後表示されなくなります</span></li></ul><p>これは架空の読者コメント。</p></div></article></article></li></ul></article>`,
    sent: ["架空の記事の見出し", "これは架空の読者コメント。", "非表示・報告"],
  },
  {
    id: "yahoojapan",
    url: "https://www.yahoo.co.jp/",
    evidence: "seen",
    html: `<form role="search"><input type="search" name="p" value="書きかけの検索"></form>
      <ul><li><a class="yMWCYupQNdgppL-NV6sMi" href="https://shopping.yahoo.co.jp/"><span>ショッピング</span></a></li></ul>
      <article><a class="yMWCYupQNdgppL-NV6sMi" href="https://news.yahoo.co.jp/pickup/1000001"><div><h1 class="_3cl937Zpn1ce8mDKd5kp7u"><span class="fQMqQTGJTbIMxjQwZA2zk">架空のお知らせ 配信を開始</span></h1><span><svg role="img" aria-label="コメント数"></svg>12</span></div></a></article>
      <article><a href="https://news.yahoo.co.jp/articles/c3d4/images/000"><h1><span>冬の架空写真</span></h1><p><time>12/25(金) 6:01</time></p><cite>架空新聞</cite></a></article>`,
    sent: ["架空のお知らせ 配信を開始", "冬の架空写真", "架空新聞", "ショッピング"],
  },
  {
    id: "yahoojapan",
    url: "https://search.yahoo.co.jp/search?p=1",
    evidence: "seen",
    html: `<form role="search" class="SearchBox__form"><input class="SearchBox__searchInput" name="p" type="search" value="東京 観光"></form>
      <div class="sw-Card__title"><a class="sw-Card__titleInner" href="https://a.example"><h3 class="sw-Card__titleMain sw-Card__titleMain--siteName"><span><b>架空観光</b>の楽しみ方</span></h3>
        <div class="sw-Cite Algo__cite"><cite>https://a.example</cite></div></a></div>
      <p class="sw-Card__summary"><span class="util-Text--sub">2026/12/18</span>これは架空の説明文です！</p>
      <ul><li class="Algo__oslLinksListItem"><a>架空の駅の案内！</a></li></ul>`,
    sent: ["架空観光", "の楽しみ方", "これは架空の説明文です！", "架空の駅の案内！"],
  },
  {
    id: "yahoojapan",
    url: "https://search.yahoo.co.jp/realtime/search?p=1",
    evidence: "seen",
    html: `<form role="search"><input type="search" value="東京"></form><div class="Tweet_bodyContainer__bDlqy"><div class="Tweet_info__Jc_G4"><p class="Tweet_author__Civr5"><span class="Tweet_authorName__SPZwa">名前です</span></p></div>
      <p class="Tweet_body__ZlGr9"><span class="Tweet__reply">返信先:<a>@tester02</a></span>架空の投稿、本文です</p>
      <div class="QuotedTweet_body__jKWwI"><p class="QuotedTweet_text__aRIuF">引用された架空の投稿</p></div></div>`,
    sent: ["架空の投稿、本文です", "引用された架空の投稿"],
  },
  {
    id: "yahoojapan",
    url: "https://search.yahoo.co.jp/image/search?p=1",
    evidence: "seen",
    html: `<div class="sw-Thumbnail"><a class="sw-Thumbnail__details"><span class="sw-Thumbnail__title util-Clamps--2">架空の町の写真集</span><div class="sw-Thumbnail__domainWrapper">example site</div></a></div>
      <ul><li class="sw-WordsListItem"><a class="cl-nofollow"><span>架空マップ</span></a></li></ul>`,
    sent: ["架空の町の写真集", "架空マップ"],
  },
  {
    id: "zhihu",
    url: "https://www.zhihu.com/explore",
    evidence: "seen",
    html: `<div class="ExploreHomePage-square"><div class="css-1g4zjtl"><a class="css-1u3u1p5" href="https://www.zhihu.com/question/1000001">示例问题的标题是什么？</a></div><div>12 万浏览 · 34 回答</div></div>
      <div class="ExploreCollectionCard-contentItem"><a class="ExploreCollectionCard-contentTitle" href="https://zhuanlan.zhihu.com/p/1000002">示例文章增加了11%</a><div class="ExploreCollectionCard-contentExcerpt">这是编写的一段文章摘要。</div>
        <span class="ExploreCollectionCard-contentCountTag">12 赞同</span></div>`,
    sent: ["示例问题的标题是什么？", "示例文章增加了11%", "这是编写的一段文章摘要。"],
  },
  {
    id: "zhihu",
    url: "https://www.zhihu.com/question/1",
    evidence: "skeleton",
    html: `<div class="QuestionHeader-topics"><div class="Tag QuestionTopic css-ch8ocw"><span class="Tag-content"><a class="TopicLink"><div class="css-1gomreu">天文学话题</div></a></span></div></div>
      <h1 class="QuestionHeader-title">为什么天空是蓝色的</h1>
      <div class="QuestionRichText QuestionRichText--expandable QuestionRichText--collapsed"><div><span itemprop="text">小时候就想知道</span><button class="Button QuestionRichText-more">显示全部<span>更多</span></button></div></div>
      <div class="ContentItem AnswerItem" itemprop="acceptedAnswer"><div class="AuthorInfo"><span class="UserLink AuthorInfo-name"><div><a class="UserLink-link">回答的人</a></div></span><div class="AuthorInfo-badge"><div class="ztext AuthorInfo-badgeText">物理学博士在读</div></div></div>
        <div class="RichContent RichContent--unescapable"><span><div class="RichContent-inner"><div class="css-376mun"><span><span class="RichText ztext CopyrightRichText-richText" itemprop="text"><p data-first-child data-pid>因为瑞利散射<span class="highlight-wrap other has-end-icon">波长越短越明显</span></p>
          <figure><div class="RichText-ConditionalImagePortal"></div><figcaption>散射示意图</figcaption></figure><p data-pid><b>总结一下</b></p></span></span></div></div></span>
          <div class="ContentItem-actions RichContent-actions"><button class="Button VoteButton"><span>赞同数量</span></button></div></div></div>
      <div class="HotSearchCard-item"><a class="HotSearchCard-itemLink"><span class="HotSearchCard-itemText">今天的热搜</span><span class="HotSearchCard-heat">482 万</span></a></div>`,
    sent: ["天文学话题", "为什么天空是蓝色的", "小时候就想知道", "物理学博士在读", "因为瑞利散射", "波长越短越明显", "散射示意图", "总结一下", "今天的热搜", "显示全部", "更多", "赞同数量"],
  },
  {
    id: "zhihu",
    url: "https://zhuanlan.zhihu.com/p/1",
    evidence: "skeleton",
    html: `<article class="Post-Main Post-NormalMain"><div class="Post-RichTextContainer"><div class="css-376mun"><span><div class="RichText ztext Post-RichText"><h2>第一节标题</h2><p data-first-child data-pid>正文的第一段</p><blockquote data-pid>引用的一句话</blockquote></div></span></div></div>
        <div class="ContentItem-time" role="button">编辑于昨天</div></article>
      <div class="Comments-container"><div class="InputLike Editable"><div class="Dropzone Editable-content RichText RichText--editable RichText--clearBoth ztext"><div class="DraftEditor-root"><div class="public-DraftEditorPlaceholder-root"><div class="public-DraftEditorPlaceholder-inner">理性发言，友善互动</div></div>
        <div class="DraftEditor-editorContainer"><div class="notranslate public-DraftEditor-content" contenteditable="true" role="textbox"><div data-contents><div class="Editable-unstyled"><span>还没发出的评论</span></div></div></div></div></div></div></div>
        <div data-id><div><a>评论的人</a></div><div class="CommentContent css-va72p6">讲得很清楚</div></div></div>
      <a class="PostItem"><div><h1 class="PostItem-Title">推荐的文章</h1><p class="PostItem-Summary">文章的摘要内容</p><div class="PostItem-Footer"><span>阅读全文</span></div></div></a>`,
    sent: ["第一节标题", "正文的第一段", "引用的一句话", "讲得很清楚", "推荐的文章", "文章的摘要内容", "编辑于昨天"],
  },
  {
    id: "zhihu",
    url: "https://www.zhihu.com/hot",
    evidence: "guess",
    html: `<div class="HotItem-content"><h2 class="HotItem-title">热榜上的问题</h2><p class="HotItem-excerpt">问题的一段说明</p></div>`,
    sent: ["热榜上的问题", "问题的一段说明"],
  },
  {
    id: "vk",
    url: "https://vk.ru/example_club",
    evidence: "seen",
    html: `<div data-testid="showmoretext"><div data-testid="showmoretext-in"><div>Это вымышленная запись для проверки <a href="/x">example.com/abc</a></div><span role="button" tabindex="0">Показать ещё</span></div></div>
      <div class="reply_author"><a class="author">Тестовый Пользователь</a></div>
      <div class="reply_text"><div id="wpt-1_2"><div class="wall_reply_text">Вымышленный комментарий<br>Вторая его строка</div></div></div>`,
    sent: ["Это вымышленная запись для проверки", "Вымышленный комментарий", "Вторая его строка", "Показать ещё"],
  },
  {
    id: "vk",
    url: "https://vk.com/im?sel=1",
    evidence: "guess",
    html: `<div class="ConvoMessage"><div class="ConvoMessage__text">Вымышленное личное сообщение</div></div><div class="im-mess"><div class="im-mess--text">Ответ на него</div></div>`,
    sent: ["Вымышленное личное сообщение", "Ответ на него"],
  },
  {
    id: "mailru",
    url: "https://mail.ru/",
    evidence: "seen",
    html: `<div class="news-main__text-wrapper"><div class="news-main__title"><p class="i-link-deco">Вымышленная главная новость</p></div></div>
      <li class="news-item-container"><div class="news-item"><a class="news-item-link">Ещё одна вымышленная новость</a></div></li>`,
    sent: ["Вымышленная главная новость", "Ещё одна вымышленная новость"],
  },
  {
    id: "mailru",
    url: "https://e.mail.ru/inbox/0:1:0/",
    evidence: "guess",
    html: `<h2 class="thread-subject">Счёт за декабрь</h2><div class="letter-body"><p>Добрый день, коллеги</p><p>ivan@example.ru</p></div>`,
    sent: ["Счёт за декабрь", "Добрый день, коллеги"],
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
    id: "telegram",
    url: "https://web.telegram.org/a/#2",
    evidence: "source",
    html: `<div class="HeaderPinnedMessageWrapper"><div role="button"><p dir="auto">Закреплённая тестовая запись</p></div></div>
      <div class="Message"><div class="EmbeddedMessage"><div class="message-text"><p class="embedded-text-wrapper">Сообщение, на которое ответили</p><div class="message-title"><span class="embedded-sender">Тестовое Имя</span></div></div></div>
        <button class="Button tiny" data-testid="inline-button-callback"><span>Кнопка тестового бота</span></button></div>`,
    sent: ["Закреплённая тестовая запись", "Сообщение, на которое ответили", "Кнопка тестового бота"],
  },
  {
    id: "weixin",
    url: "https://wx.qq.com/",
    evidence: "source",
    html: `<div class="message you"><div class="content"><h4 class="nickname">测试用户甲</h4><div class="bubble js_message_bubble"><div class="bubble_cont">
      <div class="plain"><pre class="js_message_plain">明天几点见面？</pre></div></div></div></div></div>`,
    sent: ["明天几点见面？"],
  },
  {
    id: "weixin",
    url: "https://mp.weixin.qq.com/s/AbCdEfGh",
    evidence: "seen",
    html: `<div id="img-content" class="rich_media_wrp"><h1 class="rich_media_title" id="activity-name"> <span class="js_title_inner">示例公告的标题</span></h1>
      <div id="meta_content" class="rich_media_meta_list"><span class="rich_media_meta rich_media_meta_nickname" id="profileBt"><a class="wx_tap_link" id="js_name"> 示例公众号 </a></span><em id="publish_time" class="rich_media_meta rich_media_meta_text">2026年1月2日 03:04</em></div>
      <div class="rich_media_content js_underline_content" id="js_content" style=""><p><span leaf="">这是编写的第一段正文。</span></p><p><span leaf=""><br></span></p><p style="text-align: right;"><span leaf="">示例机构落款</span></p>
        <section><section><span leaf="">嵌套的一段，<strong>加粗的部分</strong></span></section><section><img class="rich_pages" data-src="x" alt=""></section></section>
        <ul><li><section><span leaf="">列表里的内容</span></section></li></ul><section>没有段落的文字<p><span leaf="">旁边的一段</span></p></section>
        <section class="mp_profile_iframe_wrp"><mp-common-profile class="js_uneditable" data-nickname="示例公众号"></mp-common-profile></section></div></div>
      <div class="interaction_bar"><button class="sns_opr_btn"><span class="sns_opr_gap">分享这篇</span></button></div>`,
    sent: ["示例公告的标题", "这是编写的第一段正文。", "示例机构落款", "嵌套的一段，", "加粗的部分", "列表里的内容", "没有段落的文字", "旁边的一段", "分享这篇"],
  },
  {
    id: "tencentdocs",
    url: "https://docs.qq.com/aio/p/1",
    evidence: "seen",
    html: `<div id="root-editable" contenteditable="false"><div class="sc-text-input-content" contenteditable="false" data-content-editable-leaf="true">
      <span data-type="string-token">示例智能文档的标题</span></div></div>`,
    sent: ["示例智能文档的标题"],
  },
  {
    id: "tencentdocs",
    url: "https://docs.qq.com/doc/p/1",
    evidence: "seen",
    // A Word document: canvas body, so only the outline can be read.
    html: `<div class="headline"><div class="headline-text"><span class="headline-inner-text">示例文档的章节标题</span></div></div>
      <div id="doc-editor"><canvas></canvas><div id="melo-hidden-editor" contenteditable="true" role="textbox">正在输入的内容</div></div>`,
    sent: ["示例文档的章节标题"],
  },
  {
    id: "telegraph",
    url: "https://telegra.ph/Sample-Article-01-02",
    evidence: "seen",
    html: `<main class="tl_article"><header class="tl_article_header"><address><a rel="author">作者名字</a></address></header>
      <article id="_tl_editor" class="tl_article_content ql-container ql-disabled"><div class="ql-editor" contenteditable="false"><h1 dir="auto">Sample Article</h1>
      <p dir="auto">is written only for this test</p><ul><li><em>Some words, 1-32 of them</em></li></ul></div></article></main>`,
    sent: ["is written only for this test", "Sample Article", "Some words, 1-32 of them"],
  },
  {
    id: "notion",
    url: "https://example.notion.site/Page-1",
    evidence: "seen",
    html: `<div class="whenContentEditable" data-content-editable-root="true"><div class="notion-selectable notion-text-block"><div>
      <div class="content-editable-leaf-rtl" contenteditable="false" data-content-editable-leaf="true">This page was written for <a href="/h">the people testing it</a></div></div></div></div>`,
    sent: ["This page was written for", "the people testing it"],
  },
  {
    id: "dzen",
    url: "https://dzen.ru/",
    evidence: "seen",
    html: `<li class="dzen-layout--navigation-tab__tabContent-2d"><a href="/news"><span class="dzen-layout--navigation-tab__text-2g">Новости</span></a></li>
      <div data-testid="weather-widget"><button data-testid="current-city">Выдуманный Город</button></div>
      <li data-testid="news-item"><a class="dzen-desktop--card-top-avatar__rootElement-U"><p class="dzen-desktop--card-top-avatar__text-Pu">Вымышленная новость дня</p></a></li>
      <article><a data-testid="author-block" class="dzen-desktop--card-header__titleAuthor-1O"><div class="dzen-desktop--card-header__title-1L">Тестовый канал</div></a><button data-testid="header-subscribe-btn">Подписаться</button>
        <div data-testid="card-part-title"><h3 class="dzen-desktop--card-title__title-17">Заголовок выдуманной статьи</h3></div><p class="dzen-desktop--card-description__description-3b">Краткое описание выдуманной статьи</p></article>`,
    sent: ["Вымышленная новость дня", "Заголовок выдуманной статьи", "Краткое описание выдуманной статьи", "Новости", "Подписаться"],
  },
  {
    id: "dzen",
    url: "https://dzen.ru/a/aaaaaaaaaaaaaaaa",
    evidence: "seen",
    html: `<div data-testid="article-item-content"><h1 class="content--article-header__title-3r" data-testid="article-title" itemprop="headline">Большой выдуманный заголовок</h1><a class="content--synced-content-header__channelNameBlock-2a"><span class="content--synced-content-header__channelName-1b">Тестовый канал</span></a>
        <div class="content--rich-text__p-QV"><span class="content--rich-text__text-1W">Вступление к выдуманной статье</span></div>
        <div data-testid="article-body"><p class="content--common-block__block-3U" data-testid="article-render__block"><span>Первый абзац, написанный для проверки.</span></p></div></div>
      <div class="comments2--comments-drum__texts-3X"><span class="comments2--comments-drum__authorName-3_">Тестовый Читатель</span><span class="comments2--comments-drum__text-1b">Придуманный отзыв о статье</span></div>`,
    sent: ["Большой выдуманный заголовок", "Вступление к выдуманной статье", "Первый абзац, написанный для проверки.", "Придуманный отзыв о статье"],
  },
  {
    id: "dzen",
    url: "https://dzen.ru/news/story/00000000-0000-0000-0000-000000000000",
    evidence: "seen",
    html: `<h1 data-testid="story-title"><a class="news-site--link__link-3I">Выдуманный сюжет новостей</a></h1><span class="news-site--StoryHeadWithMedia-desktop__authorName-1c">Тестовое агентство</span>
      <p class="news-site--common-block__block-3U" data-testid="article-render__block"><span>Подробности выдуманного сюжета.</span></p><button data-testid="read-more">Читать далее</button>
      <a class="news-site--card-news__titleLink-2Q"><div data-testid="card-title">Соседняя выдуманная новость</div></a>`,
    sent: ["Выдуманный сюжет новостей", "Подробности выдуманного сюжета.", "Соседняя выдуманная новость", "Читать далее"],
  },
  {
    id: "vcru",
    url: "https://vc.ru/services/1000001-vydumannaya-statya",
    evidence: "seen",
    html: `<div class="content"><div class="content-header"><div class="author"><div class="author__main"><a class="author__name" href="/id1000001">Тестовый Автор</a></div><div class="author__details"><a class="content-header__topic" href="/services">Сервисы города</a><a class="noshrink"><time>03:30</time></a></div></div><div class="content-header__actions"><button class="button">Подписаться</button></div></div>
        <div class="content__body"><h1 class="content-title"><span>Выдуманный заголовок материала</span></h1><figure class="block-wrapper"><div class="block-wrapper__content"><div class="block-text"><p>Первый придуманный абзац.</p></div></div></figure>
        <figure class="block-wrapper"><h2 class="block-header"><span>Придуманный подзаголовок</span></h2></figure><figure><ul class="block-list"><li>Пункт придуманного списка</li></ul></figure><blockquote class="block-quote"><div class="block-quote__text"><p>Придуманная цитата</p></div></blockquote></div></div>
      <div class="comments"><div class="comment-tree-item-shell__content"><div class="author comment-author"><a class="author__name" href="/tester">Тестовый Читатель</a></div><div class="comment-text"><p>Придуманный комментарий</p></div><div class="comment-footer"><a class="comment-action">Ответить</a></div></div>
        <div class="comments-form"><div class="contenteditable__input" contenteditable="true"><p>Черновик ответа</p></div></div></div>`,
    sent: ["Выдуманный заголовок материала", "Первый придуманный абзац.", "Придуманный подзаголовок", "Пункт придуманного списка", "Придуманная цитата", "Придуманный комментарий", "Сервисы города", "Подписаться", "Ответить"],
  },
  {
    id: "vcru",
    url: "https://vc.ru/popular",
    evidence: "seen",
    html: `<div class="content content--short"><div class="content__body"><div class="content-title"><a href="/ai/1000002">Заметка для ленты</a></div><div class="content__read-more"><button class="link-button">Показать полностью</button></div></div><a class="content-comment"><div class="content-comment__text">Лучший придуманный ответ</div></a></div>
      <div class="news-widget"><a class="news-widget__title" href="/news/1000003">Короткая придуманная новость</a><button class="news-widget__show-more"><span>Показать ещё</span></button></div>`,
    sent: ["Заметка для ленты", "Лучший придуманный ответ", "Короткая придуманная новость", "Показать полностью", "Показать ещё"],
  },
  {
    id: "taobao",
    url: "https://www.taobao.com/",
    evidence: "seen",
    html: `<ul class="site-nav-bd-l"><li id="J_SiteNavLogin" class="site-nav-menu site-nav-login"><div class="site-nav-sign"><a class="h">测试买家甲</a></div></li><li class="site-nav-menu"><div class="site-nav-menu-hd"><a><span>帮助中心</span></a></div></li>
        <li id="J_MiniCart" class="site-nav-menu site-nav-cart"><div class="site-nav-menu-hd"><a><span>购物车</span></a></div><div class="site-nav-menu-bd"><a>篮子里的示例商品</a></div></li></ul>
      <div class="info-wrapper double-line"><div class="info-wrapper-title"><span class="info-wrapper-title-text">示例毛线帽子冬季保暖款</span></div></div><div class="price-wrapper"><span class="price-unit">¥</span><span class="price-value">45</span></div>
      <a class="home-ad-banner-item"><div class="home-ad-banner-item-title-top">示例补贴活动</div></a><div class="member-bd"><a class="member-nickurl"><strong>测试买家甲</strong></a><a class="member-delivery"><strong>2</strong>待收货</a></div>`,
    sent: ["示例毛线帽子冬季保暖款", "示例补贴活动", "帮助中心", "购物车", "篮子里的示例商品", "待收货"],
  },
  {
    id: "taobao",
    url: "https://item.taobao.com/item.htm?id=100000000001",
    evidence: "guess",
    html: `<h1 class="mainTitle--ocKo1xwj">示例水杯大容量款</h1><span class="shopName--cSjM9uKk">示例小店铺</span><div class="Comments--ab12"><div class="content--FpIOzHeP">杯子很好用的示例评价</div></div>`,
    sent: ["示例水杯大容量款", "杯子很好用的示例评价"],
  },
  {
    id: "taobao",
    url: "https://cashier.alipay.com/index.htm",
    evidence: "seen",
    html: `<ul class="topbar"><li>您好，欢迎使用支付宝付款！</li><li><a href="#">常见问题</a></li></ul><div class="header"><span class="logo-title">我的收银台</span></div>
      <div class="ui-tipbox"><h3 class="ui-tipbox-title">抱歉！示例页面找不到了</h3><p class="ui-tipbox-explain">示例说明：链接可能已过期。</p><p><a class="vertical-bar" href="#">返回支付宝首页</a></p></div>`,
    sent: ["您好，欢迎使用支付宝付款！", "我的收银台", "抱歉！示例页面找不到了", "示例说明：链接可能已过期。", "常见问题", "返回支付宝首页"],
  },
  {
    id: "taobao",
    url: "https://cashierea100.alipay.com/standard/lightpay/lightPayCashier.htm",
    evidence: "guess",
    html: `<div class="order"><p class="order-title">订单名称：示例水杯大容量带盖款</p><div class="amount">应付金额：<strong>45.00</strong> 元</div></div><div class="payer-name">测试人甲</div>
      <form><label>支付口令</label><input type="password" value="密码内容"><button type="submit"><span>确认付款</span></button></form>`,
    sent: ["订单名称：示例水杯大容量带盖款", "应付金额：", "支付口令", "确认付款"],
  },
  {
    id: "jd",
    url: "https://global.jd.com/",
    evidence: "seen",
    html: `<ul class="fl"><li id="ttbar-login-2024" class="shortcut_btn login"><a class="nickname">测试买家乙</a></li><li id="ttbar-mycity-2024"><a class="ui-areamini-text" role="button">示例城市</a></li></ul><ul class="fr"><li class="shortcut_btn"><div class="dt"><a>企业采购</a></div></li></ul>
      <div class="recommend_list"><div class="center clr"><div class="item"><div class="item_title">示例吸尘器家用多功能款</div><div class="price"><span class="symbol">￥</span>999.<span class="price_remaining">00</span></div></div></div></div><div id="settleup" class="dropdown"><a>篮子里的示例商品</a></div>`,
    sent: ["示例吸尘器家用多功能款", "企业采购", "篮子里的示例商品"],
  },
  {
    id: "jd",
    url: "https://www.jd.com/",
    evidence: "seen",
    html: `<a class="more2_lk"><div class="more2_info"><p class="more2_info_name more2_info_name_line1">示例面霜清爽保湿款</p><div class="more2_info_price"><i>¥</i><span class="more2_info_price_txt">280.</span></div></div></a>
      <a class="core_focus_item"><div class="core_focus_item_title">示例电冰箱</div><div class="core_focus_item_desc">示例优惠说明</div></a><ul class="feeds-tab"><li role="tab"><div class="feeds-tab__item-title">为你推荐</div></li></ul>`,
    sent: ["示例面霜清爽保湿款", "示例电冰箱", "示例优惠说明", "为你推荐"],
  },
  {
    id: "jd",
    url: "https://item.jd.com/100000000001.html",
    evidence: "guess",
    html: `<div class="sku-name">示例耳机无线降噪款</div><div class="comment-item"><p class="comment-con">音质不错的示例评价</p></div>`,
    sent: ["示例耳机无线降噪款", "音质不错的示例评价"],
  },
  {
    id: "jd",
    url: "https://chat.jd.com/index.action",
    evidence: "guess",
    html: `<div class="msg-item"><div class="msg-text">示例水杯今天可以发货吗</div></div><p class="notice">请勿向他人透露个人信息。</p><button>发送消息</button>`,
    sent: ["示例水杯今天可以发货吗", "请勿向他人透露个人信息。", "发送消息"],
  },
  {
    id: "github",
    url: "https://github.com/example-user/demo-tool/issues/1",
    evidence: "seen",
    html: `<header><nav aria-label="Breadcrumbs"><a class="contextCrumb__Q8" href="/example-user"><span>example-user</span></a><a class="contextCrumb__Q8" href="/example-user/demo"><span>demo</span></a></nav><nav><a class="prc-components-UnderlineItem-7f" href="/example-user/demo"><span>Code</span></a><a class="prc-components-UnderlineItem-7f" href="/example-user/demo/issues"><span>Issues</span></a></nav></header>
      <h1><bdi class="markdown-title issueTitle__zp" data-testid="issue-title">The sample window stays blank</bdi><span class="issueNumberText__ZP">#1</span></h1><button><span class="prc-Button-Label-FW">New issue</span></button>
      <div data-testid="issue-body"><a class="authorLoginLink__51" href="/tester-one">tester-one</a><div class="markdown-body"><p>Open the made-up settings page.</p><ul><li>It should show a list</li></ul><pre class="notranslate"><code>const answer = sample();</code></pre></div></div>`,
    sent: ["The sample window stays blank", "Open the made-up settings page.", "It should show a list", "Code", "Issues", "New issue"],
  },
  {
    id: "github",
    url: "https://github.com/example-user/demo-tool",
    evidence: "seen",
    html: `<p class="description__ej4leF">A made-up tool for writing tests</p><div class="prc-TopicTag-TopicTagGroup-CP"><a class="prc-TopicTag-TopicTag-LS" href="/topics/testing">testing</a></div>
      <span class="RefSelectorText__DK">feature branch</span><table><tbody><tr><td><div class="react-directory-truncate"><a class="Link--primary" href="/example-user/demo-tool/tree/main/docs">docs</a></div></td><td><div class="react-directory-commit-message"><a class="Link--secondary" href="/example-user/demo-tool/commit/0a1b2c3">Explain the sample setup</a></div></td></tr></tbody></table>
      <article class="markdown-body"><h2 class="heading-element">What is this sample?</h2><p>It is written for a test. Run <code>demo run</code> first.</p></article><a class="languageLink__V8" href="/example-user/demo-tool/search?l=python"><span>Python</span></a>`,
    sent: ["A made-up tool for writing tests", "Explain the sample setup", "What is this sample?", "It is written for a test. Run", "first."],
  },
  {
    id: "github",
    url: "https://github.com/trending",
    evidence: "seen",
    html: `<article class="Box-row"><h2 class="h3"><a class="Link" href="/example-user/horizon"><span class="text-normal">example-user /</span> Horizon</a></h2><p class="col-9 color-fg-muted">A sample radar for made-up news</p><span itemprop="programmingLanguage">Python</span></article>
      <nav class="subnav"><a class="subnav-item" href="/trending/developers">Developers</a></nav>`,
    sent: ["A sample radar for made-up news", "Developers"],
  },
];

import { originalOf } from "./inplace";
import { isPerson } from "./menus";
import { CONTROL } from "./platforms/types";
import { isElement } from "./safety";

/**
 * What identifies a person on the screens in `screens.ts`: their name, account, e-mail,
 * phone, address, card, order and codes. Such a text is neither sent nor changed.
 *
 * Nearly all of those screens need an account, so their markup is not known. Values are told in
 * ways that do not depend on it: by the label in front of them or above their column, by their
 * shape, and by standing beside a phone number or an address. In doubt a text stays as it is.
 */

// --- The words such screens use themselves, which no value is made of ---

const CJK_WORDS =
  // Chinese.
  "收货地址 收货人 收件人 收货 收件 详细地址 所在地区 地址 地区 街道 手机号码 手机号 手机 电话 号码 邮政编码 邮编 邮箱 联系人 联系方式 联系 真实姓名 姓名 " +
  "身份证 证件 账号 帐号 账户 帐户 用户名 用户 会员 昵称 登录 登錄 注册 密码 备用 验证码 验证 代码 短信 扫码 忘记 修改 编辑 删除 添加 新增 使用 设为 设置 默认 保存 取消 确认 确定 提交 选择 " +
  "更换 切换 管理 查看 关闭 返回 继续 刷新 复制 搜索 搜同款 请 填写 输入 必填 订单 下单 编号 交易 支付 付款 收款 银行卡 储蓄卡 信用卡 银行 余额 花呗 白条 分期 发票 抬头 税号 配送 送货 快递 物流 运单 运费 " +
  "包裹 发货 退款 退货 换货 售后 评价 申请 商品 宝贝 规格 颜色 尺码 单价 数量 小计 合计 总计 总价 金额 实付 应付 优惠券 优惠 满减 折扣 红包 积分 淘金币 京豆 更多 全部 展开 收起 客服 帮助 反馈 " +
  "购物车 结算 结 算 立即购买 立即 购买 加入 收藏 店铺 公司 学校 学生 首页 我的 淘宝 京东 天猫 支付宝 微信 在线 方式 时间 日期 状态 操作 详情 信息 备注 留言 提醒 通知 安全 服务 协议 隐私 声明 " +
  "你好 您好 欢迎 免费 新人 福利 待付款 待发货 待收货 待评价 已完成 已取消 高级 任意 万元 金币 马上 向上 向下 上一页 下一页 " +
  "个人 资料 中心 主页 头像 简介 签名 性别 生日 所在地 语言 绑定 解绑 设备 权限 黑名单 粉丝 关注 动态 作品 喜欢 历史 视频 文章 回答 帖子 消息 退出 注销 公开 显示 隐藏 内容 " +
  // Japanese.
  "ログイン ログアウト 登録 会員 アカウント 設定 変更 編集 削除 追加 保存 キャンセル 確認 パスワード メール アドレス 電話 番号 住所 お届け先 お届け 氏名 お名前 名前 注文 履歴 お支払い 支払い 支払 方法 クレジット カード " +
  "購入 配送 配達 領収書 通知 プライバシー セキュリティ 認証 バックアップ コード 連携 退会 ヘルプ お問い合わせ 利用 規約 情報 管理 一覧 詳細 表示 非公開 公開 プロフィール 画像 自己紹介 誕生日 性別 言語 次へ 戻る 閉じる " +
  "送信 検索 マイページ 投稿 動画 マイリスト フォロワー フォロー プレミアム ポイント クーポン お気に入り 閲覧 すべて もっと 見る 必須 任意 入力 ニックネーム ユーザー ようこそ 新規 発行 再 引き落とし 残高";
const CJK = [...new Set(CJK_WORDS.split(" "))].filter((word) => word.length > 1 || word === "请").sort((a, b) => b.length - a.length).join("|");
const CJK_WORD = new RegExp(CJK, "g");
const CJK_FILLER = /[^\p{L}]|[亲您的我已未在为一个和与及或到了是中请のをにはがでともへやおご]|する|した|して|ください|です|ます/gu;

/** Beginnings of Russian words, whose endings change. */
const RU =
  "войти войд вход вошл выйти выйд выход регистр аккаунт профил настройк парол телефон номер почт электронн адрес имя имен фамили логин смен измен редакт удал добав сохран отмен подтверд код уведомл приватн конфиденц безопасн " +
  "оплат оплач платеж платёж банковск карт кредитн заказ достав получател истор подпис друз друг сообщен сообществ групп фото видео музык новост общ язык тем помощ поддержк показ скры продолж далее назад закр выбер выбра управл устройств сесси " +
  "привяз восстанов забыл информац данн день рожд город страниц загруз обзор главн раздел статус основн личн баланс бонус куп корзин чек возврат способ черн чёрн спис закладк все всё новый новая новое резервн двухфактор провер отправ получ создат созда " +
  "публик запис стен подробн ещё еще поиск мои мой моя моё мое ваш польз введ укаж включ отключ доступ прав пост подар приложен браузер альбом клип услови правил мир".split(" ").join(" ");
const RU_STEMS = RU.split(" ");
const RU_STOP = new Set("и в во на с со по для не из о об за к от до или а вы вас вам я мне это как при без под".split(" "));

const EN = new Set(
  ("account profile setting password email e-mail mail phone number address name username user display edit change delete remove add save cancel confirm continue next back close sign log in out up login logout register create forgot reset " +
    "verify verification verified code two factor authentication authenticator security privacy safety notification billing payment pay card credit debit order shipping delivery cart checkout history subscription premium plan language appearance theme " +
    "accessibility help support term policy about connected connection device session app integration data download manage view show hide more all general preference public private visibility bio pronoun company location website upload photo picture avatar " +
    "status enabled disabled enable disable optional required send search voice video friend request server family center content activity advanced keybind mode web key token developer organization repository follower following post reply media like list " +
    "bookmark community primary backup recovery codes new old current update invoice receipt balance gift wallet transaction method default select choose copy generate access permission team member role workspace page document date birth birthday gender country region city state zip postal full first last legal").split(" "),
);
const EN_STOP = new Set("a an the to of in on for and or your my is are you we with by from this it at be can will not".split(" "));

/** Whether a text is mostly the site's own wording. A value beside a label never is. */
function isWording(text: string): boolean {
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) {
    const letters = text.replace(CJK_FILLER, "");
    return letters.replace(CJK_WORD, "").length * 5 <= letters.length * 2;
  }
  const words = (text.toLowerCase().match(/\p{L}[\p{L}'’-]*/gu) ?? []).filter((word) => !RU_STOP.has(word) && !EN_STOP.has(word));
  const known = words.filter((word) => EN.has(word) || EN.has(word.replace(/s$/, "")) || RU_STEMS.some((stem) => word.startsWith(stem)));
  return known.length * 2 >= words.length;
}

/** Help and notices. What follows a label can be long as well, but does not end like this. */
const isSentence = (text: string): boolean => (text.length >= 12 && /[.。!！?？…]$/.test(text)) || text.length > 100;

// --- Labels ---

const CJK_LABEL =
  "收货人(?:姓名)?|收件人(?:姓名)?|寄件人|联系人|持卡人|购买人|买家(?:昵称|姓名)?|[付收]款[方人]|对方(?:账[号户])?|(?:真实)?姓名|昵称|会员名|用户名|登录名|(?:淘宝|京东|支付宝|会员|登录|付款|收款)?[账帐][号户]名?|" +
  "(?:收货|收件|配送|详细|送货)?地址|所在地区|邮政编码|邮编|(?:联系)?(?:电话|方式)|手机(?:号码?)?|(?:电子)?邮箱(?:地址)?|(?:银行)?卡号|(?:身份证|证件)(?:号码?)?|(?:订单|交易|运单|快递单|物流单|流水|支付单)(?:编?号)|发票抬头|税号|生日|出生日期|" +
  "お?名前|氏名|姓|フリガナ|ニックネーム|表示名|ユーザー(?:名|ID)|アカウント(?:名|ID)|(?:登録)?メール(?:アドレス)?|(?:携帯)?電話(?:番号)?|郵便番号|ご?住所|お届け先(?:住所)?|(?:お)?受取人|(?:クレジット)?カード番号|口座番号|(?:ご)?注文番号|(?:お問い合わせ)?伝票番号|生年月日|誕生日|" +
  "이름|성명|닉네임|별명|사용자 ?이름|아이디|이메일(?: ?주소)?|전화번호|휴대폰(?: ?번호)?|(?:배송 ?)?주소|받는 ?(?:사람|분)|카드 ?번호|계좌 ?번호|주문 ?번호|생년월일";
const ALPHA_LABEL =
  "(?:your )?(?:(?:full|first|last|middle|family|given|legal|display|user|account|real|billing|profile)[ -]?)?name|username|nickname|login|account id|user id|(?:primary |backup |billing )?e-?mail(?: address)?|(?:mobile |phone |contact )?(?:phone|number)|" +
  "(?:(?:shipping|delivery|billing|home|street|postal|mailing) )?address(?: line \\d)?|ship(?:ping)? to|recipient|street|zip(?: code)?|postal code|card number|account number|order (?:number|id|no\\.?)|tracking number|date of birth|birth ?day|signed in as|" +
  "имя(?: и фамилия| пользователя| получателя)?|фамилия(?: и имя|, имя, отчество)?|отчество|ф\\.?и\\.?о\\.?|логин|никнейм|псевдоним|короткое имя|(?:номер )?(?:мобильн\\p{L}+ )?телефон\\p{L}*|(?:электронная )?почта|электронный адрес|адрес(?: доставки| электронной почты| проживания| страницы)?|получатель|индекс|почтовый индекс|" +
  "номер (?:карты|сч[её]та|заказа|отправления|паспорта)|паспорт|дата рождения|день рождения";
const LABEL = `(?:${CJK_LABEL}|(?<![\\p{L}\\d])(?:${ALPHA_LABEL})(?!\\p{L}))`;
/** The ones that need no colon, because they are used for nothing else. */
const CERTAIN_LABEL = "收货人|收件人|联系人|持卡人|真实姓名|寄送至|送至|配送至|寄往|付款给|转账给|收款人|订单号|订单编号|运单号|卡号";
const IS_LABEL = new RegExp(String.raw`^[*\s]*${LABEL}[\s*]*(?:[(（][^)）]*[)）])?\s*[:：]?\s*$|${LABEL}\s*[:：]\s*$`, "iu");
const STARTS_WITH_LABEL = new RegExp(String.raw`^[*\s]*(?:${LABEL}\s*[:：]|(?:${CERTAIN_LABEL})\s)`, "iu");

// --- Shapes ---

const HAN = String.raw`\p{Script=Han}`;
const ADDRESS = [
  `${HAN}{2,7}(?:省|自治区|市)\\s*${HAN}{1,8}(?:市|区|區|县|縣|自治州|旗)`,
  `(?:路|街|道|巷|弄|村|镇|乡|小区|花园|大厦|公寓)[${HAN}\\w-]{0,12}(?:\\d+|[一二三四五六七八九十百]+)\\s*(?:号|號|弄|栋|幢|座|单元|室|楼|樓|层)`,
  String.raw`\d+\s*(?:栋|幢|单元|号楼)\s*\d*`,
  String.raw`〒\s*\d{3}-?\d{4}`,
  `(?:東京都|北海道|(?:京都|大阪)府|${HAN}{2,3}県)\\s*${HAN}{1,8}?[市区町村郡]`,
  String.raw`(?:(?<!\p{L})(?:г|гор|ул|пер|пр-т|просп|обл|д|дом|кв|корп|стр)\.?\s+[\p{Lu}\d][^\n]*){2}`,
  String.raw`(?<!\p{L})(?:улица|проспект|переулок|шоссе|бульвар)\s+\p{Lu}`,
  String.raw`(?<!\d)\d{1,5}[A-Za-z]?\s+(?:[A-Z][\w'’.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Square|Sq)(?!\p{L})`,
].join("|");
const MOBILE = String.raw`(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)`;
const PHONE = String.raw`${MOBILE}|\+\d[\d ()-]{7,}\d|(?<!\d)0\d{1,4}-\d{2,4}-\d{3,4}(?!\d)|(?<!\d)8 ?\(?\d{3}\)? ?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)`;
/** `138****1234`, `+7 *** **-12-34`, `a***@x.com`, `•••• 1234`, and names such as `*某某`; but not the star of a required field. */
const MASKED = [
  String.raw`\+?[\d ()-]*\*{2,}[\d*() -]*\d+`,
  String.raw`[\w@.-]*\*{2,}[\w@.*-]*`,
  String.raw`[•·●]{2,}\s*\d*`,
  `(?<!${HAN})${HAN}?\\*+(?!${CJK})${HAN}{1,2}(?!${HAN})`,
  `^\\s*(?!${CJK})${HAN}{1,2}\\*+\\s*$`,
].join("|");
const SOMEBODY = new RegExp(`${ADDRESS}|${PHONE}|\\d{3}\\*{3,}\\d{2,}`, "u");
/** Backup codes and keys: groups of letters and digits, or of capitals. */
const CODES = /^(?=.*(?:\d|[A-Z]{3}))(?:[A-Za-z\d]{3,}|[A-Z\d]{3,})(?:[ -][A-Za-z\d]{3,})+$/;

const ZH_SURNAME =
  "王李张張刘劉陈陳杨楊黄黃赵趙吴吳周徐孙孫马馬朱胡郭何林罗羅郑鄭梁谢謝宋唐许許韩韓冯馮邓鄧曹彭曾萧蕭肖田董袁潘于蒋蔣蔡余杜叶葉程苏蘇魏吕呂丁任沈姚卢盧姜崔钟鍾谭譚陆陸汪范石廖贾賈夏韦韋付傅邹鄒孟熊秦邱江尹薛闫段雷侯龙龍史陶黎贺賀顾顧毛郝龚龔邵万萬钱錢严嚴覃武戴莫孔向汤湯";
const JA_SURNAME = "佐藤|鈴木|高橋|田中|伊藤|渡辺|渡邊|山本|中村|小林|加藤|吉田|山田|佐々木|山口|松本|井上|木村|斎藤|斉藤|清水|山崎|阿部|池田|橋本|山下|石川|中島|前田|藤田|小川|後藤|岡田|長谷川|村上|近藤|石井|坂本|遠藤|青木|藤井|西村|福田|太田|三浦|岡本|松田|中野|原田|小野|田村|竹内|金子|和田|中山|石田|上田|森田";
/** Only where nothing else is likely: a short word in a plain element, not in a link or button. */
const LIKELY_NAME = new RegExp(`^[${ZH_SURNAME}]${HAN}{1,3}$|^(?:${JA_SURNAME})[${HAN}\\p{Script=Hiragana}\\p{Script=Katakana}]{1,4}$`, "u");
/** Two words in capitals, or two short words in Chinese characters or katakana. */
const FULL_NAME = new RegExp(
  `^(?:${JA_SURNAME})[ 　][${HAN}\\p{Script=Hiragana}]{1,4}$|^[\\p{Script=Katakana}ー]+[ 　][\\p{Script=Katakana}ー]+$|^[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?(?: [А-ЯЁ][а-яё]+){1,2}$|^[A-Z][a-z'’-]+(?: [A-Z]\\.?)?(?: [A-Z][a-z'’-]+){1,2}$`,
  "u",
);

/** Two short words in Chinese characters are a name in Japanese. In Chinese they can be a colour and a size. */
const isJapaneseName = (text: string): boolean =>
  /^\p{Script=Han}{1,4}[ 　]\p{Script=Han}{1,4}$/u.test(text) && (/^ja/i.test(document.documentElement.lang) || new URL(location.href).hostname.endsWith(".jp"));

// --- Values inside a text that says more than that ---

const AFTER_LABEL = new RegExp(
  [
    // Up to the next label.
    String.raw`(?<=${LABEL}\s*[:：]\s*)[^\s:：](?:(?!\s+\S{1,8}[:：]).)*`,
    String.raw`(?<=(?:^|[\s,，;；])(?:${CERTAIN_LABEL})\s+)(?!${CJK})\S.*`,
    // Who is greeted, or logged in.
    String.raw`(?<=(?:hi|hello|welcome back|здравствуйте|привет|с возвращением|добро пожаловать)\s*[,，~～!！]?\s*)(?!${CJK}|to |and |в |на |во )(?<!\p{L})[\p{L}\d_*-]+(?=\s*(?:[,，.。!！~]|$))`,
    String.raw`(?<=(?:您好|你好|欢迎回来|hi)\s*[,，~～!！]\s*|尊敬的\s*)(?!${CJK}|顾客|客户)[\p{L}\d_*-]+`,
    String.raw`(?<=(?:signed in as|logged in as|вошли как|登录(?:账号|用户)为?)\s*[:：]?\s*)\S+`,
    String.raw`(?<!\p{L})(?!お客|皆|みな|ユーザー|会員)[^\s、。,，!！]{1,16}(?=(?:さん|様)(?:[、。,\s!！]|$))`,
    String.raw`(?<=(?<![\p{L}\d])(?:u?id|№|no\.)\s*[:：]?\s*)[\w-]*\d[\w-]*`,
    String.raw`(?<=(?:尾号|下\d桁|ending in|\*)\s*)\d{3,4}|(?<=[(（]\s*)\d{4}(?=\s*[)）])`,
  ].join("|"),
  "giu",
);
const VALUES = [
  // A line that is an address, or hardly more than a name with a number.
  String.raw`^(?!\s*(?:${CJK_LABEL}|${CERTAIN_LABEL})[\s:：])(?!\s*\p{L}[\p{L} ]*[:：]).*(?:${ADDRESS}).*$`,
  String.raw`^(?!\s*(?:${CJK_LABEL}|${CERTAIN_LABEL}))\P{L}*\p{L}{1,4}\P{L}*(?:${MOBILE}|\d{3}\*{3,}\d{2,})\P{L}*$`,
  MASKED,
  PHONE,
  // Numbers of orders, parcels, cards, papers and accounts.
  String.raw`(?<![\d.,])\d{5,}[Xx]?(?![\d.])`,
  String.raw`(?<!\w)(?=[A-Z]*\d)[A-Z\d]{10,}(?!\w)`,
  String.raw`(?<!\d)\d{4}(?: \d{4}){2,}(?: \d{1,4})?(?!\d)`,
  String.raw`(?<![\w@])@[\w.]{2,}`,
];
/** An amount to pay must read exactly as the site wrote it. Elsewhere a price belongs to its sentence. */
const AMOUNT = [
  String.raw`(?:[¥￥$€£₽]|CNY|RMB|USD)\s*-?\d[\d,]*(?:\.\d+)?`,
  String.raw`-?\d[\d,.]*(?:\s\d{3})*(?:[.,]\d+)?\s*(?:[元圆円€₽]|руб\.?(?!\p{L}))`,
  String.raw`(?<![\d.])\d[\d,]*\.\d{2}(?![\d.])|^\s*[元圆円]\s*$`,
];
const VALUE = new RegExp(VALUES.join("|"), "gu");
const VALUE_OR_AMOUNT = new RegExp([...AMOUNT, ...VALUES].join("|"), "gu");

/** The parts of a line to cut out before it is sent. `strict` is for the screens themselves. */
export function valuePatterns(strict: boolean, profile?: string): RegExp[] {
  const name = profile === undefined ? null : nameIn(profile);
  return [AFTER_LABEL, strict ? VALUE_OR_AMOUNT : VALUE, ...(name ? [name] : [])];
}

/** The person a page is titled after, wherever a sentence names them. Russian names change their endings. */
function nameIn(title: string): RegExp | null {
  const name = (/^[^|–—·_(（]+?(?= - |[|–—·_(（-]|$)/u.exec(title)?.[0] ?? "").replace(/^@|\s*(?:さん|的(?:个人(?:空间|主页)|主页|微博|贴吧)).*$/gu, "").trim();
  if (name.length < 2 || name.length > 40) return null;
  const words = (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u.test(name) ? [name] : name.split(/\s+/)).filter((word) => word.length > 1 && !isWording(word));
  if (words.length === 0 || words.length > 4) return null;
  const forms = words.map((word) => {
    const plain = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (/^[А-ЯЁа-яё-]+$/.test(word)) return `(?<!\\p{L})${word.slice(0, Math.max(3, word.length - 2))}\\p{L}{0,4}(?!\\p{L})`;
    return /^[\p{Script=Latin}'’-]+$/u.test(word) ? `(?<!\\p{L})${plain}(?:['’]s)?(?!\\p{L})` : plain;
  });
  return new RegExp(forms.join("|"), "gu");
}

// --- Whole texts ---

/** Boxes for the person's name, address or numbers. Only the site's own wording in them is read. */
const PERSONAL_BOX = [
  ...("nick username user-name user_name receiver consignee recipient address addr- idcard card-no cardno card_no order-id orderid order-no orderno payer realname logon-id logonid " +
    "account-name account_name accountname account-menu account-info display-name displayname screen-name")
    .split(" ")
    .map((word) => `[class*="${word}" i]`),
  '.site-nav-login, .member-bd, .J_UserMemberWrap, .user_info, [id^="ttbar-login"], [data-testid*="account" i]',
].join(", ");
const CARD_CHARS = 120;
const BOX_CHARS = 300;

/** Texts found to be personal by something around them, which may stand elsewhere without it. */
const known = new Set<string>();

/** `profile` is the title of the page of a person, which names them. */
export function isPersonal(node: Text, strict: boolean, profile?: string): boolean {
  const el = node.parentElement;
  const text = originalOf(node).trim();
  // The value behind a label in the same text is cut out of it, see `valuePatterns`.
  if (!el || text === "" || IS_LABEL.test(text) || STARTS_WITH_LABEL.test(text)) return false;
  if (strict && CODES.test(text) && !isWording(text)) return true;
  if (profile && text.length > 1 && profile.includes(text) && !isWording(text)) return true;
  if (isWording(text) || isSentence(text)) return false;
  if (known.has(text)) return true;
  const box = el.closest(PERSONAL_BOX);
  if ((box && (box.textContent ?? "").length <= BOX_CHARS) || isLabel(textBefore(node), node) || (strict && isOwnName(el, text))) {
    if (text.length > 1 && strict) known.add(text);
    return true;
  }
  if (!strict) return false;
  const cell = el.closest<HTMLTableCellElement>("td");
  const head = cell?.closest("table")?.rows[0]?.cells[cell.cellIndex];
  if (head && head !== cell && IS_LABEL.test(originalText(head))) return true;
  if (FULL_NAME.test(text) || isJapaneseName(text) || (LIKELY_NAME.test(text) && !el.closest(`a, h1, h2, h3, th, ${CONTROL}`))) return true;
  // Beside a phone number or an address, a short text may be anybody's name.
  if (text.length > 24) return false;
  for (let card: Element | null = el; card && (card.textContent ?? "").length <= CARD_CHARS; card = card.parentElement) {
    if (SOMEBODY.test(originalText(card))) return true;
  }
  return false;
}

/** What the user has in a field of the page, or what stands beside their picture. */
function isOwnName(el: HTMLElement, text: string): boolean {
  const control = el.closest(`a, ${CONTROL}`);
  if (isPerson(el) || (control?.querySelector("img") && originalText(control).trim() === text)) return true;
  return [...document.querySelectorAll<HTMLInputElement>('input:not([type="submit"], [type="button"], [type="reset"], [type="radio"], [type="checkbox"])')].some(
    ({ value }) => value.trim() === text,
  );
}

/** A link in a menu can read "phone" as well, so it is no label. */
const isLabel = (before: Text | null, node: Text): boolean =>
  before !== null && IS_LABEL.test(originalOf(before)) && !before.parentElement?.closest(`a, ${CONTROL}`) && !node.parentElement?.closest("h1, h2, h3, th");

export const originalText = (el: Element): string => textsIn(el).map(originalOf).join(" ");

const NOT_TEXT = "script, style, noscript, template, svg, textarea, select, title";

export function textsIn(root: Node): Text[] {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.trim() && !node.parentElement?.closest(NOT_TEXT)) texts.push(node as Text);
  }
  return texts;
}

/** The text a reader sees right before this one. A field between them takes the label for itself. */
function textBefore(node: Node): Text | null {
  let at: Node | null = node;
  for (let up = 0; at && up < 4; ) {
    if (at.previousSibling) {
      at = at.previousSibling;
      if (isElement(at) && (at.matches(ENTRY) || at.querySelector(ENTRY))) return null;
      const last = at.nodeType === Node.TEXT_NODE ? (at.nodeValue?.trim() ? (at as Text) : undefined) : textsIn(at).at(-1);
      if (last) return last;
    } else {
      at = at.parentNode;
      up += 1;
    }
  }
  return null;
}
const ENTRY = 'input:not([type="hidden"], [type="radio"], [type="checkbox"]), textarea, select';

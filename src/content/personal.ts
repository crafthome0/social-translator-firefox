import { originalOf } from "./inplace";
import { CONTROL } from "./platforms/types";
import { isElement, NOT_TEXT } from "./safety";

/**
 * What identifies a person on the screens in `screens.ts`: codes and keys, card and account
 * numbers, phones, e-mails, and whatever a label says is a name, an address, an account or an
 * order. Such a text is neither sent nor changed.
 *
 * Nearly all of those screens need an account, so their markup is not known: a value is told by
 * its label or by a shape nothing else has. In doubt a text is translated. One that merely looks
 * like a name or a place can as well be a product, a menu or a headline.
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
  "публик запис стен подробн ещё еще поиск мои мой моя моё мое ваш польз введ укаж включ отключ доступ прав пост подар приложен браузер альбом клип услови правил мир обновл".split(" ").join(" ");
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

const isCjk = (text: string): boolean => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
/** With the digits in them, so that a code does not fall apart into words such as "a". */
const wordsIn = (text: string): string[] => (text.match(/[\p{L}\d][\p{L}\d'’-]*/gu) ?? []).filter((word) => /\p{L}/u.test(word));
const isStop = (word: string): boolean => RU_STOP.has(word) || EN_STOP.has(word);
const isListed = (word: string): boolean => EN.has(word) || EN.has(word.replace(/s$/, "")) || RU_STEMS.some((stem) => word.startsWith(stem));

/** Whether a text is mostly the site's own wording. */
function isWording(text: string): boolean {
  if (isCjk(text)) {
    const letters = text.replace(CJK_FILLER, "");
    return letters.replace(CJK_WORD, "").length * 5 <= letters.length * 2;
  }
  const words = wordsIn(text.toLowerCase()).filter((word) => !isStop(word));
  return words.filter(isListed).length * 2 >= words.length;
}

/** Help and notices. What follows a label can be long as well, but does not end like this. */
const isSentence = (text: string): boolean => (text.length >= 12 && /[.。!！?？…]$/.test(text)) || text.length > 100;

/**
 * Whether a text behind a label is the site's own after all, such as "Edit" or what the value is
 * for. Stricter than the two above, because "David Page" and "New York" hold such words too.
 */
function isNotice(text: string, label?: Text): boolean {
  if (CERTAIN.test(text) || /\d{5}/.test(text)) return false;
  // Nobody shows a password. A heading may name a section, with its first text below.
  const isSecret = label !== undefined && IS_SECRET_LABEL.test(originalOf(label));
  const isHeading = label?.parentElement?.closest('h1, h2, h3, h4, h5, h6, [role="heading"]') != null;
  if (isCjk(text)) {
    const hasWord = text.search(CJK_WORD) >= 0;
    if (isWording(text) || (isHeading && text.length > 6)) return true;
    return (isSentence(text) && (hasWord || /[的您请可会将不]|ください|です|ます/.test(text))) || (isSecret && hasWord && !/\s/.test(text));
  }
  const words = wordsIn(text);
  const unknown = words.filter((word) => !isStop(word.toLowerCase()) && !isListed(word.toLowerCase()));
  if (unknown.length === 0) return words.length > 0;
  const isLower = (word: string): boolean => /^\p{Ll}/u.test(word);
  if (isSentence(text) && words.filter(isLower).length * 2 >= words.length) return true;
  // Only the first word of a sentence is in capitals. Every part of a name is.
  if (words.length < 2 || isLower(words[0]!)) return false;
  return words.length > 2 || isHeading ? words.slice(1).every(isLower) : unknown.every(isLower);
}

// --- Labels ---

/** Labels of what gives access, which nobody else may see. */
const SECRET_LABEL =
  "密码|口令|密钥|令牌|(?:备用|恢复)(?:验证)?码|验证码|パスワード|シークレット(?:キー)?|セットアップ ?キー|秘密鍵|トークン|(?:バックアップ|リカバリー?|認証|確認) ?コード|비밀 ?번호|비밀 ?키|토큰|(?:백업|복구|인증) ?코드|" +
  "(?<![\\p{L}\\d])(?:password|passphrase|(?:client |shared )?secret(?: key)?|(?:set-?up|two-factor|2fa|api|access|private|manual entry|recovery) key|(?:access |api |auth |bearer )?token|(?:back-?up|recovery|verification) codes?|" +
  "пароль|токен|(?:секретн\\p{L}+ )?ключ(?: настройки| доступа| api)?|резервн\\p{L}+ код\\p{L}*|код подтверждения)(?!\\p{L})";
/** What goods do in some way, which is no way to reach a person. */
const GOODS_WAY = "(?:充电|连接|供电|安装|开合|闭合|开启|控制|操作|传输|固定|驱动|显示|包装|佩戴|清洁)";
const CJK_LABEL =
  "收货人(?:姓名)?|收件人(?:姓名)?|寄件人|联系人|持卡人|购买人|买家(?:昵称|姓名)?|[付收]款[方人]|对方(?:账[号户])?|(?:真实)?姓名|昵称|会员名|用户名|登录名|(?:淘宝|京东|支付宝|会员|登录|付款|收款)?[账帐][号户]名?|" +
  "(?:收货|收件|配送|详细|送货)?地址|所在地区|邮政编码|邮编|(?:联系)?电话|(?:联系|(?<!" + GOODS_WAY + "))方式|(?<!适用|适配|支持|兼容)手机(?:号码?)?|(?:电子)?邮箱(?:地址)?|(?:银行)?卡号|(?:身份证|证件)(?:号码?)?|(?:订单|交易|运单|快递单|物流单|流水|支付单)(?:编?号)|发票抬头|税号|生日|出生日期|" +
  "お?名前|氏名|姓|フリガナ|ニックネーム|表示名|ユーザー(?:名|ID)|アカウント(?:名|ID)|(?:登録)?メール(?:アドレス)?|(?:携帯)?電話(?:番号)?|郵便番号|ご?住所|お届け先(?:住所)?|(?:お)?受取人|(?:クレジット)?カード番号|口座番号|(?:ご)?注文番号|(?:お問い合わせ)?伝票番号|生年月日|誕生日|" +
  "이름|성명|닉네임|별명|사용자 ?이름|아이디|이메일(?: ?주소)?|전화번호|휴대폰(?: ?번호)?|(?:배송 ?)?주소|받는 ?(?:사람|분)|카드 ?번호|계좌 ?번호|주문 ?번호|생년월일";
const ALPHA_LABEL =
  "(?:your )?(?:(?:full|first|last|middle|family|given|legal|display|user|account|real|billing|profile)[ -]?)?name|username|nickname|login|account id|user id|(?:primary |backup |billing )?e-?mail(?: address)?|(?:mobile |phone |contact )?(?:phone|number)|" +
  "(?:(?:shipping|delivery|billing|home|street|postal|mailing) )?address(?: line \\d)?|ship(?:ping)? to|bill(?:ed|ing) to|recipient|payee|beneficiary|pa(?:id|y) to|street|zip(?: code)?|postal code|card number|account number|order (?:number|id|no\\.?)|tracking number|date of birth|birth ?day|signed in as|" +
  "имя(?: и фамилия| пользователя| получателя)?|фамилия(?: и имя|, имя, отчество)?|отчество|ф\\.?и\\.?о\\.?|логин|никнейм|псевдоним|короткое имя|(?:номер )?(?:мобильн\\p{L}+ )?телефон\\p{L}*|(?:электронная )?почта|электронный адрес|адрес(?: доставки| электронной почты| проживания| страницы)?|получатель|индекс|почтовый индекс|" +
  "номер (?:карты|сч[её]та|заказа|отправления|паспорта)|паспорт|дата рождения|день рождения";
const LABEL = `(?:${SECRET_LABEL}|${CJK_LABEL}|(?<![\\p{L}\\d])(?:${ALPHA_LABEL})(?!\\p{L}))`;
/** The ones that need no colon, because they are used for nothing else. */
const CERTAIN_LABEL = "收货人|收件人|联系人|持卡人|真实姓名|寄送至|送至|配送至|寄往|付款给|转账给|收款人|订单号|订单编号|运单号|卡号";
const IS_LABEL = new RegExp(String.raw`^[*\s]*${LABEL}[\s*]*(?:[(（][^)）]*[)）])?\s*[:：]?\s*$|${LABEL}\s*[:：]\s*$`, "iu");
const IS_SECRET_LABEL = new RegExp(SECRET_LABEL, "iu");
const STARTS_WITH_LABEL = new RegExp(String.raw`^[*\s]*(?:${LABEL}\s*[:：]|(?:${CERTAIN_LABEL})\s)`, "iu");

// --- Shapes ---

const HAN = String.raw`\p{Script=Han}`;
/**
 * Goods named with the words of an address, such as a router, a track or a garden hose. Without a
 * city or a district in front these are no road, and what is counted after them is no house.
 */
const ROAD =
  "(?:路(?!由|亚|飞|虎|易威登|板|车(?!站|间|库|队)|自行车)|街(?!舞|拍|机|球|头(?!\\d))|(?<![轨跑赛味管通频渠])道(?!具|士|闸)|巷|弄|村(?!上|姑)|镇(?!静|痛|纸|尺|定)|乡|" +
  "小区(?!健身)|花园(?!浇水|水管|椅|鞋|剪|灯|工具|装饰)|大厦|公寓(?!床))";
const HOUSE = "(?:(?:号|號)(?!色|码|字|球|针|电池(?![厂城市店公]))|弄|栋|幢|座(?!椅|位|儿童|可坐|电动)|单元|室(?!内|外|\\s*\\d+\\s*厅))";
/** Only down to the house: a city or a street alone is news, a shop or a trip. */
const ADDRESS = [
  `(?:${HAN}{2,7}(?:省|自治区|市|区|區|县|縣|州|旗|镇|乡)\\s*){1,4}${HAN}{0,8}(?:路|街|道|巷|弄|村|镇|乡|小区|花园|大厦|公寓)[${HAN}\\w-]{0,12}\\d+\\s*(?:号|號|弄|栋|幢|座|单元|室)[${HAN}\\w -]*`,
  `${HAN}{0,8}${ROAD}[${HAN}\\w-]{0,12}\\d+\\s*${HOUSE}[${HAN}\\w -]*`,
  String.raw`\d+\s*(?:栋|幢|号楼)\s*\d+\S*`,
  String.raw`〒\s*\d{3}-?\d{4}[^\n]*`,
  `(?:東京都|北海道|(?:京都|大阪)府|${HAN}{2,3}県)\\s*${HAN}{1,8}?[市区町村郡][^\\n、。\\d]{0,12}\\d+(?:[-－‐−]|丁目|番)[^\\n、。]*`,
  String.raw`(?=[^\n]*\d)(?:(?<!\p{L})(?:(?:г|гор|ул|пер|просп|обл|д|дом|кв|корп|стр)\.|пр-т)\s*[\p{Lu}\d][^\n]*?(?=[,;]|$|\s\p{Ll}+\.)[,;]?\s*){2,}`,
  String.raw`(?<!\d)\d{1,5}[A-Za-z]?\s+(?:[A-Z][\w'’.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Square|Sq)\.?(?:,\s*[A-Z\d][\w .-]*)+`,
].join("|");
const MOBILE = String.raw`(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)`;
const PHONE = String.raw`${MOBILE}|\+\d[\d ()-]{7,}\d|(?<!\d)0\d{1,4}-\d{2,4}-\d{3,4}(?!\d)|(?<!\d)8 ?\(?\d{3}\)? ?\d{3}[ -]?\d{2}[ -]?\d{2}(?!\d)`;
/** `138****1234`, `+7 *** **-12-34`, `a***@x.com`, `•••• 1234`; but not the star of a required field. */
const MASKED = [
  String.raw`\+?[\d ()-]*\*{2,}[\d*() -]*\d+`,
  String.raw`[\w.-]*\*{2,}[\w.*-]*@[\w.*-]+`,
  String.raw`[•·●]{2,}\s*\d*`,
].join("|");
const CERTAIN = new RegExp(`${ADDRESS}|${PHONE}|${MASKED}`, "u");
/** Backup codes and keys standing alone: groups of one length and one case, letters and digits mixed. */
function isCodes(text: string): boolean {
  if (!/^(?:[a-z\d]{4,}(?:[ -][a-z\d]{4,})+|[A-Z\d]{4,}(?:[ -][A-Z\d]{4,})+)$/.test(text)) return false;
  const groups = text.split(/[ -]/);
  return (
    groups.every(({ length }) => length === groups[0]!.length) &&
    groups.some((group) => /[a-z]/i.test(group) && /\d/.test(group)) &&
    groups.filter((group) => /\d/.test(group)).length * 2 >= groups.length
  );
}

// --- Values inside a text that says more than that ---

/** What to put in, instead of what is in. */
const INSTRUCTION = String.raw`请|請|输入|輸入|入力|(?:enter|use|choose|must|at least|введите|укажите|придумайте|не менее)\s`;
const AFTER_LABEL = new RegExp(
  [
    // Up to the next label.
    String.raw`(?<=${LABEL}\s*[:：]\s*)(?!${INSTRUCTION})[^\s:：](?:(?!\s+\S{1,8}[:：]).)*`,
    String.raw`(?<=(?:^|[\s,，;；])(?:${CERTAIN_LABEL})\s+)(?!${CJK})\S.*`,
    // Whoever is paid may be named after a shop. Longer than this, it is a rule about paying.
    String.raw`(?<=(?:付款|转账|支付|汇款)给\s*)(?!您|你|我|他|她|商家|卖家|对方|好友|平台)[^\s，。！？,!?][^，。！？,!?]{0,23}(?=$|[，。！？,!?])`,
    // Who is logged in.
    String.raw`(?<=(?:signed in as|logged in as|вошли как|登录(?:账号|用户)为?)\s*[:：]?\s*)\S+`,
    String.raw`(?<=(?<![\p{L}\d])(?:u?id|№|no\.)\s*[:：]?\s*)(?=(?:[\w-]*\d){4})[\w-]+`,
    String.raw`(?<=(?:尾号|下\d桁|ending in)\s*)\d{3,4}|(?<=\*\s*)\d{3,4}(?!\d*\s*(?:\*\s*\d|[cm]?m(?![\p{L}\d])|厘米|毫米|公分|米|寸))|(?<=(?:卡|カード|카드|card|карт\p{L}*)\s*[(（]\s*)\d{4}(?=\s*[)）])`,
  ].join("|"),
  "giu",
);
/** Whoever is paid or logged in, told from the rest of the sentence by the capitals. */
const NAMED =
  /(?<=(?:(?:[Pp]ayment|[Tt]ransfer) to|(?:[Ss]igned|[Ll]ogged) in as:?|[Вв]ошли как:?)\s*)\p{Lu}[\p{L}'’-]*(?: \p{Lu}[\p{L}'’.-]*){1,3}(?=\s*(?:[,.!~]|$))/gu;
const VALUES = [
  ADDRESS,
  MASKED,
  PHONE,
  // Numbers of cards, accounts, papers and orders. A shorter one may count something.
  String.raw`(?<![\d.,])\d{12,}[Xx]?(?![\d.])`,
  String.raw`(?<!\w)(?=(?:[A-Z]*\d){8})[A-Z\d]{10,}(?!\w)`,
  String.raw`(?<!\d)\d{4}(?: \d{4}){2,}(?: \d{1,4})?(?!\d)`,
  // The key of a two-factor app.
  String.raw`(?<!\w)(?=[A-Z ]*[2-7])[A-Z2-7]{4}(?:[ -][A-Z2-7]{4}){2,}(?!\w)|(?<!\w)(?=[a-z ]*[2-7])[a-z2-7]{4}(?:[ -][a-z2-7]{4}){3,}(?!\w)`,
  String.raw`(?<![\w@])@[\w.]{2,}`,
];
/** An amount to pay must read exactly as the site wrote it. Elsewhere a price belongs to its sentence. */
const CURRENCY = "CNY|RMB|USD|JPY|EUR|GBP|KRW|RUB|HKD|TWD";
const SIGN = "[-−–+]?";
const AMOUNT = [
  String.raw`${SIGN}(?:(?:US|HK|NT)?\$|[¥￥€£₽₩]|(?<!\p{L})(?:${CURRENCY}))\s*${SIGN}\d[\d,]*(?:\.\d+)?(?:\s*(?:${CURRENCY})(?!\p{L}))?`,
  String.raw`${SIGN}\d[\d,.]*(?:\s\d{3})*(?:[.,]\d+)?\s*(?:[万萬億亿만]?[元圆円원]|[€₽₩]|(?:${CURRENCY}|руб\.?|р\.?)(?!\p{L}))`,
  String.raw`(?<![\d.])${SIGN}\d[\d,]*\.\d{2}(?![\d.])|^\s*(?:[元圆円원]|руб\.?|р\.)\s*$`,
];
const VALUE = new RegExp(VALUES.join("|"), "gu");
const VALUE_OR_AMOUNT = new RegExp([...AMOUNT, ...VALUES].join("|"), "gu");

/** The parts of a line to cut out before it is sent. `strict` is for the screens themselves. */
export function valuePatterns(strict: boolean): RegExp[] {
  return [AFTER_LABEL, NAMED, strict ? VALUE_OR_AMOUNT : VALUE];
}

// --- Whole texts ---

/** Elements a site names after the one value in them. */
const VALUE_BOX = [
  ..."nick payer-name payername username user-name user_name receiver consignee realname idcard card-no cardno card_no order-id orderid order-no orderno logon-id logonid account-name account_name accountname"
    .split(" ")
    // A "gridCard" is a box for goods.
    .map((word) => `[class*="${word}" i]${word === "idcard" ? ':not([class*="gridcard" i])' : ""}`),
  '.site-nav-login, .J_UserMemberWrap, [id^="ttbar-login"]',
].join(", ");
/** With more text than this it is a box around such values. */
const VALUE_CHARS = 60;

export function isPersonal(node: Text, strict: boolean): boolean {
  const el = node.parentElement;
  const text = originalOf(node).trim();
  // The value behind a label in the same text is cut out of it, see `valuePatterns`.
  if (!el || text === "" || IS_LABEL.test(text) || STARTS_WITH_LABEL.test(text)) return false;
  if (strict && isCodes(text)) return true;
  const isControl = el.closest(`a, h1, h2, h3, ${CONTROL}`) !== null;
  const label = labelOf(node) ?? undefined;
  if (label && !isNotice(text, label)) return true;
  const cell = el.closest<HTMLTableCellElement>("td, dd");
  if (cell && (label || isUnderLabel(cell))) {
    // One part of a name can be a word of the site's, as in "Alice" beside "Page".
    const isPart = /^\p{Lu}\p{Ll}+$/u.test(text) && !isControl && !isNotice(originalText(cell));
    if (isPart || !isNotice(text)) return true;
  }
  const box = el.closest(VALUE_BOX);
  if (box && (box.textContent ?? "").length <= VALUE_CHARS && !(isControl ? isWording(text) || isSentence(text) : isNotice(text))) return true;
  return strict && !isWording(text) && isInField(text);
}

function isUnderLabel(cell: HTMLTableCellElement): boolean {
  const head = cell.closest("table")?.rows[0]?.cells[cell.cellIndex];
  return head !== undefined && head !== cell && IS_LABEL.test(originalText(head));
}

/** What the user has in a field, shown on the page as well. What they look for is no such value. */
const isInField = (text: string): boolean =>
  [...document.querySelectorAll<HTMLInputElement>('input:not([type="submit"], [type="button"], [type="reset"], [type="radio"], [type="checkbox"], [type="search"], [role="searchbox"], [role="combobox"], [name="q"])')].some(
    ({ value }) => value.trim() === text,
  );

/** A link in a menu can read "phone" as well, so it is no label. */
const isLabel = (before: Text | null, node: Text): boolean =>
  before !== null && IS_LABEL.test(originalOf(before)) && !before.parentElement?.closest(`a, ${CONTROL}`) && !node.parentElement?.closest("h1, h2, h3, th");

/** The label a text is the value of, or a further part of the value of. */
function labelOf(node: Text): Text | null {
  let part = node;
  for (let parts = 0; parts < 6; parts += 1) {
    const before = textBefore(part);
    if (!before) return null;
    if (IS_LABEL.test(originalOf(before))) {
      if (!isLabel(before, node)) return null;
      // In a list of like rows only the row after the label is its value.
      return part === node || !(partAround(part, node)?.contains(before) || isRow(before, node)) ? before : null;
    }
    if (!partAround(before, node) || before.parentElement?.closest(`a, ${CONTROL}`) || isNotice(originalOf(before).trim())) return null;
    part = before;
  }
  return null;
}

function isRow(label: Text, node: Text): boolean {
  const part = partAround(label, node);
  return part !== null && isElement(part) && !getComputedStyle(part).display.startsWith("inline");
}

/** The part of a value that holds `text`, when `other` is in another part of the same value. */
function partAround(text: Text, other: Text): Node | null {
  const partOf = (of: Node): Node => {
    let at = of;
    while (at.parentNode && !(at.parentNode.contains(text) && at.parentNode.contains(other))) at = at.parentNode;
    return at;
  };
  const [part, next] = [partOf(text), partOf(other)];
  if (part.parentElement?.closest("dd, td")) return part;
  const isAlike = isElement(part) && isElement(next) ? part.localName === next.localName && part.className === next.className : !isElement(part) || !isElement(next);
  return isAlike ? part : null;
}

export const originalText = (el: Element): string => textsIn(el).map(originalOf).join(" ");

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
      const texts = at.nodeType === Node.TEXT_NODE ? [at as Text] : textsIn(at);
      const last = texts.filter(({ data }) => !/^[\s:：*＊]*$/.test(data)).at(-1);
      if (last) return last;
    } else {
      at = at.parentNode;
      up += 1;
    }
  }
  return null;
}
const ENTRY = 'input:not([type="hidden"], [type="radio"], [type="checkbox"]), textarea, select';

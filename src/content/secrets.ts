/**
 * Cuts private details out of a line before it is sent for translation.
 *
 * The rest of the sentence is still translated and the detail goes back in its place,
 * so the reader misses nothing. Ordinary numbers stay in the sentence: a bare number
 * counts as a code only next to a word that says so.
 */

/** Says outright that a one-time code is near, so anything shaped like one is cut. */
const CODE_WORD =
  /인증 ?번호|인증 ?코드|보안 ?코드|확인 ?코드|로그인 ?코드|일회용|\bOTP\b|one-time|\b(?:verification|security|login|sign-in|confirmation|authentication|access|2fa) (?:code|pin)\b|\bpasscode\b|验证码|校验码|动态码|驗證碼|認証コード|確認コード|(?<!\p{L})код\p{L}* (?:подтвержд|безопасн|доступ|активац|авториз|вход|из )|(?<!\p{L})пароль/iu;
const CODES: readonly RegExp[] = [
  /(?<![\w-])(?:[A-Z]-)?\d{3,8}(?:[ -]\d{3,4})?(?![\w-])/g,
  // Letters and digits mixed.
  /(?<![\w-])(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{4,10}(?![\w-])/gi,
  // Capitals alone could be any abbreviation, except where the code itself has to stand.
  /(?<=(?:\bis|[:：]|는|은|为|是|は)\s*)[A-Z]{4,10}(?![\w-])/g,
];
/** "Code" alone is an everyday word: only what directly follows it is cut. */
const PLAIN_CODE =
  /(?<=(?<!\b(?:source|error|status|zip|postal|area|country|exit) )\bcode(?: is|\s*[:：])\s*|(?<!\p{L})код\s*[:：—-]?\s*)(?=[a-z]*\d)[a-z\d]{3,10}(?:[ -]\d{3,4})?(?![\w-])/giu;

const BACKUP_WORD = /back-?up codes?|recovery codes?|백업 ?코드|복구 ?코드|备用码|恢复码|備用碼|(?:バックアップ|リカバリー?) ?コード|резервн\p{L}* код/iu;
const BACKUP_CODE = /(?<![\w-])[a-z0-9]{4,5}[ -][a-z0-9]{4,5}(?![\w-])/gi;

const PHONE_WORD = /전화|연락처|휴대폰|\b(?:phone|mobile|tel|call)\b|电话|手机|微信|電話|携帯|(?<!\p{L})тел/iu;
const LONG_NUMBER = /(?<![\d.,])\d[\d ()-]{6,}\d(?![\d.,])/g;

/** Private wherever they appear. */
const ALWAYS: readonly RegExp[] = [
  // Email.
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  // A link carrying parameters, which is where reset and login tokens travel.
  /https?:\/\/[^\s?#]+[?#][!-~]+/gi,
  // API keys, session tokens: long, unbroken, letters and digits mixed.
  /(?<![\w.-])(?=[\w.-]*\d)(?=[\w.-]*[a-z])[\w.-]{20,}/gi,
  // The same with the slashes and signs of base64, which take capitals to tell from a path.
  /(?<![\w.+/=:-])(?=[\w.+/=-]*[a-z])(?=[\w.+/=-]*[A-Z])(?=[\w.+/=-]*\d)[\w.+/=-]{24,}/g,
  // Card numbers.
  /(?<!\d)(?:\d{4}[ -]){3}\d{1,4}(?!\d)/g,
  /(?<!\d)3\d{3}[ -]\d{6}[ -]\d{5}(?!\d)/g,
  // Phones: international, grouped, and Chinese and Korean mobiles written solid.
  /\+\d[\d ().-]{7,}\d/g,
  /(?<![\d-])\(?\d{2,4}\)?[ -]\d{3,4}[ -]\d{4}(?![\d-])/g,
  /(?<!\d)(?:1[3-9]\d{9}|01[016-9]\d{7,8})(?!\d)/g,
];

/** The word after "password", when it looks like one or a colon introduces it. */
const PASSWORD =
  /(?:password|passwd|\bpwd\b|passphrase|비밀 ?번호|암호|密码|密碼|口令|パスワード|(?<!\p{L})пароль)(\s*[:：=]\s*|\s*(?:is|은|는|是|为|は)?\s+|(?:是|为|は))(?=([!-~]{4,}))/giu;

/** A password standing alone, as beside its label in another element. */
const LONE_PASSWORD = /^(?=.*[a-z])(?=.*\d)(?=.*[^\w\s])[!-~]{6,}$/i;

/** Backup codes standing alone: groups of one letter case, at least half of them with digits. */
function isCodeList(line: string): boolean {
  const list = line.replace(/^\d{1,2}[.)]\s*/, "");
  if (!/^(?:[a-z\d]{4,5}(?:[ -]+|$)){2,}$/.test(list) && !/^(?:[A-Z\d]{4,5}(?:[ -]+|$)){2,}$/.test(list)) return false;
  const groups = list.split(/[ -]+/);
  return /[a-z]/i.test(list) && groups.filter((group) => /\d/.test(group)).length * 2 >= groups.length;
}

/** A card network's prefix and the check digit, which an order number rarely has both of. */
function isCardNumber(digits: string): boolean {
  if (!/^(?:2[2-7]|3[4-7]|4|5[1-5]|6)/.test(digits)) return false;
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

export interface Piece {
  text: string;
  secret: boolean;
}

/** One word with its counter, which could also be read as a password or a code: `Issues(12)`, `posts 1234`. */
const COUNTED_WORD = /^[a-z]+(?:\s*[(\[][\d.,]+[kKmM]?\+?[)\]]|\s+[\d.,]+)$/i;

/**
 * `verbatim` is what a site keeps as it is, such as file names. With `isLabel` the counter and
 * shortcut of a control are kept as well. They are found in the same line as the secrets, never
 * before them: without its last digits a card number no longer looks like one.
 */
export function splitSecrets(line: string, verbatim: readonly RegExp[] = [], isLabel = false): Piece[] {
  if (!(isLabel && COUNTED_WORD.test(line.trim())) && (LONE_PASSWORD.test(line.trim()) || isCodeList(line.trim()))) return [{ text: line, secret: true }];

  const spans: [start: number, end: number][] = isLabel ? badgesIn(line) : [];
  const cut = (pattern: RegExp): void => {
    for (const match of line.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  };
  ALWAYS.forEach(cut);
  verbatim.forEach(cut);
  cut(PLAIN_CODE);
  if (CODE_WORD.test(line)) CODES.forEach(cut);
  for (const { 0: digits, index } of line.matchAll(/(?<![\d.,])\d{13,19}(?![\d.,])/g)) {
    if (isCardNumber(digits)) spans.push([index, index + digits.length]);
  }
  if (BACKUP_WORD.test(line)) cut(BACKUP_CODE);
  if (PHONE_WORD.test(line)) cut(LONG_NUMBER);
  for (const match of line.matchAll(PASSWORD)) {
    const [whole, joint = "", word = ""] = match;
    const start = match.index + whole.length;
    if (/[:：=]/.test(joint) || /[\d\W_]/.test(word.replace(/[.,!?]+$/, ""))) spans.push([start, start + word.length]);
  }

  const pieces: Piece[] = [];
  let from = 0;
  for (const [start, end] of spans.sort(([a], [b]) => a - b)) {
    if (end <= from) continue;
    if (start > from) pieces.push({ text: line.slice(from, start), secret: false });
    pieces.push({ text: line.slice(Math.max(start, from), end), secret: true });
    from = end;
  }
  if (from < line.length) pieces.push({ text: line.slice(from), secret: false });
  return pieces;
}

const COUNT = String.raw`\d[\d.,:]*(?:\s?(?:[万亿萬億만억]|[kKmMbB](?![a-z])|тыс\.?|млн\.?))?\+?`;
/** Not after a Latin letter, where the number belongs to a name such as "Web3". */
const TRAILING_BADGE = new RegExp(String.raw`(?:\s*[(（[]\s*${COUNT}\s*[)）\]]|(?<![A-Za-z\d.,:])\s*${COUNT})\s*$`, "u");
const LEADING_BADGE = new RegExp(String.raw`^\s*${COUNT}(?:\s+|$)`, "u");
const SHORTCUT = /\s*(?:(?:(?:Ctrl|Control|Alt|Option|Shift|Cmd|Command|Meta)\s*\+\s*)+\S+|[⌘⇧⌥⌃]+\s*\S*|[(（][A-Z][)）])\s*$/;

function badgesIn(line: string): [start: number, end: number][] {
  const start = LEADING_BADGE.exec(line)?.[0].length ?? 0;
  const rest = line.slice(start);
  const end = start + (SHORTCUT.exec(rest)?.index ?? TRAILING_BADGE.exec(rest)?.index ?? rest.length);
  return [[0, start], [end, line.length]];
}

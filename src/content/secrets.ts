/**
 * Cuts private details out of a line before it is sent for translation.
 *
 * The rest of the sentence is still translated and the detail goes back in its place,
 * so the reader misses nothing. Ordinary numbers stay in the sentence: a bare number
 * counts as a code only next to a word that says so.
 */

const CODE_WORD =
  /인증 ?번호|인증 ?코드|보안 ?코드|확인 ?코드|로그인 ?코드|일회용|\bOTP\b|one-time|\b(?:verification|security|login|sign-in|confirmation|authentication|access|2fa) (?:code|pin)\b|\bcode (?:is|:)|\bcode:|\bpasscode\b|验证码|校验码|动态码|驗證碼|認証コード|確認コード|(?<!\p{L})код(?!\p{L})|(?<!\p{L})пароль/iu;
const CODE = /(?<![\w-])(?:[A-Z]-)?\d{3,8}(?:[ -]\d{3,4})?(?![\w-])/g;

const BACKUP_WORD = /back-?up codes?|recovery codes?|백업 ?코드|복구 ?코드|备用码|恢复码|備用碼|резервн\p{L}* код/iu;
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
  // Card numbers.
  /(?<!\d)(?:\d{4}[ -]){3}\d{1,4}(?!\d)/g,
  // Phones: international, grouped, and Chinese and Korean mobiles written solid.
  /\+\d[\d ().-]{7,}\d/g,
  /(?<![\d-])\(?\d{2,4}\)?[ -]\d{3,4}[ -]\d{4}(?![\d-])/g,
  /(?<!\d)(?:1[3-9]\d{9}|01[016-9]\d{7,8})(?!\d)/g,
];

/** The word after "password", when it looks like one or a colon introduces it. */
const PASSWORD =
  /(?:password|passwd|\bpwd\b|passphrase|비밀 ?번호|암호|密码|密碼|口令|パスワード|(?<!\p{L})пароль)(\s*[:：=]\s*|\s*(?:is|은|는|是|为|は)?\s+|(?:是|为|は))(?=([!-~]{4,}))/giu;

/** A whole text that is nothing but a password or a backup code. */
const ALONE = [
  /^(?=.*[a-z])(?=.*\d)(?=.*[^\w\s])[!-~]{6,}$/i,
  /^(?=.*[a-z])(?=.*\d)[a-z0-9]{4,5}[ -][a-z0-9]{4,5}$/,
  /^(?=.*[A-Z])(?=.*\d)[A-Z0-9]{4,5}[ -][A-Z0-9]{4,5}$/,
];

export interface Piece {
  text: string;
  secret: boolean;
}

export function splitSecrets(line: string): Piece[] {
  if (ALONE.some((shape) => shape.test(line.trim()))) return [{ text: line, secret: true }];

  const spans: [start: number, end: number][] = [];
  const cut = (pattern: RegExp): void => {
    for (const match of line.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  };
  ALWAYS.forEach(cut);
  if (CODE_WORD.test(line)) cut(CODE);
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

// Che secret trong văn bản tự do (02 §5): các mẫu khoá và thứ tự che. Cách thay chữ và ký tự định dạng ở `redact-spans.ts`, `redact-format.ts`;
// khoá bị ngắt dòng ở `redact-split.ts`.
import { hasFormat, stripFormat, withoutFormat } from './redact-format.ts';
import { applySpans, type Pass, redactIgnoringFormat, type Span } from './redact-spans.ts';
import { splitKeys, splitSafeCut } from './redact-split.ts';

// ---------------------------------------------------------------------------------------------------------------
// Che secret (02 §5: "Message lỗi và mọi text ghi ra transcript PHẢI qua bộ che secret") — mang từ PoC errors.ts.
//
// Không neo `\b` ở đầu mẫu khoá: khoá dính liền chữ / số / `_` phía trước (`abcghp_…`, `MY_sk-…`, `fooAKIA…`) vẫn phải bị
// che. Ưu tiên che thừa hơn để lọt. Riêng `sk-` có tiền tố quá phổ biến (`task-`, `disk-`, `risk-`…) nên chỉ che khi đứng
// riêng, hoặc khi dính chữ nhưng có dạng khoá thật (`sk-ant-` / `sk-proj-`… hay chuỗi ngẫu nhiên dài có số).

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g;
const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{12,}/g,
  /sk-(?:ant|proj|svcacct|admin)-[A-Za-z0-9_-]{12,}/g,
  /sk-(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{32,}/g,
  /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /glpat-[A-Za-z0-9_.-]{20,}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /whsec_[A-Za-z0-9+/=]{24,}/g,
  /npm_[A-Za-z0-9]{36}/g,
  /AIza[A-Za-z0-9_-]{35}/g,
  /GOCSPX-[A-Za-z0-9_-]{20,}/g,
  /aidst_[0-9a-f]{20,}/gi,
  JWT_PATTERN,
];
/**
 * Khoá riêng dạng PEM / PGP, xuống dòng thật hay viết `\n` trong JSON. Có dòng END → che cả khối (giới hạn độ dài để văn bản
 * nhiều dòng BEGIN không làm chậm). Thiếu END (bị cắt) → che dòng BEGIN và các dòng base64 dài liền sau. Khoá công khai,
 * chứng chỉ không bị che. Phần giữa khoá đứng một mình, không có dòng BEGIN, thì không nhận ra được.
 */
const PEM_HEAD = '-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----';
const PEM_TAIL = '-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----';
const PEM_PATTERNS: readonly RegExp[] = [
  new RegExp(`${PEM_HEAD}[\\s\\S]{0,20000}?${PEM_TAIL}`, 'g'),
  new RegExp(`${PEM_HEAD}(?:(?:\\\\[rn]|[\\s>|+-])*[A-Za-z0-9+/=]{20,})*`, 'g'),
];
// `Bearer` / `Basic` dính chữ cái phía trước (`nonbasic …`) là văn xuôi, không phải header → chỉ chặn chữ cái.
const BEARER_PATTERN = /(?<![A-Za-z])(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
// Không neo đầu: tên biến có tiền tố (`GITHUB_ACCESS_TOKEN`, `DB_PASSWORD`, `userPassword`) vẫn bị che giá trị.
export const SECRET_NAMES = 'api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret(?:[_-]?key)?|password|passwd';
const SECRET_VALUE = `[^\\s"',;]{4,}`;
const ASSIGNMENT_PATTERN = new RegExp(`((?:${SECRET_NAMES})["']?\\s*[:=]\\s*["']?)${SECRET_VALUE}`, 'gi');
/** Kiểu đứng sau tên: `: string | null`, hay không có dấu `:` như của Go (`password string = "…"`). Khi tới lượt của mẫu dưới, kiểu có thể đã thành `[REDACTED]`. */
const COLON_TYPE = `\\s*:[\\w$.&|*?'<>[\\] \\t]{1,100}(?:\\)[ \\t]*)?`;
const PLAIN_TYPE = '[ \\t]+[\\w.*[\\]]{1,60}\\s*';
/** Khai báo có kiểu kèm giá trị (`password: string = "…"`): giá trị đứng sau `=`. */
const TYPED_ASSIGNMENT_PATTERN = new RegExp(`((?:${SECRET_NAMES})["']?[?!]?${COLON_TYPE}=(?![=>])\\s*["']?)(?!\`)${SECRET_VALUE}`, 'gi');

/**
 * Giá trị là chuỗi có nháy, với mọi dấu nối (`=`, `:`, `:=`, `=>`, `==`…), kể cả trong chữ JSON đã thoát nháy (`\"password\": \"…\"`). Giá trị
 * dừng ở nháy cùng loại hay khoảng trắng. Với các dấu nối mà hai mẫu trên không nhận, chữ không có nháy là biểu thức (`token := read()`): để nguyên.
 */
const QUOTED_HEAD = `(?:${SECRET_NAMES})\\\\{0,4}["']?[?!]?(?:(?:${COLON_TYPE}|${PLAIN_TYPE})=(?![=>])|\\s*(?:[!?:=+|&]{0,2}=>?|:))(?:[\\s(]|\\\\[nrt]){0,200}`;
const OPEN_QUOTE = `(?<esc>\\\\{0,4})(?<quote>["'\`])`;
const CLOSE_QUOTE = '\\k<esc>\\k<quote>';
/**
 * Một ký tự trong chuỗi. `SLASH` là dấu `\` viết ở đúng lớp thoát nháy: hai `SLASH` là chữ `\`, `SLASH` rồi tới nháy là nháy bên trong. Nháy `'` và
 * `` ` `` không được thoát theo lớp JSON nên không biết đang ở lớp nào: sau `\` mà liền chữ (`it\'s`) thì là nháy bên trong.
 */
const SLASH = '\\\\\\k<esc>';
const INNER = `(?:\\\\{1,8}(?!")\\k<quote>(?=\\w)|${SLASH}(?:${SLASH}|${CLOSE_QUOTE}))`;
const inString = (char: string): string => `(?:${INNER}|(?!${INNER}|${CLOSE_QUOTE})${char})`;
const QUOTED_PATTERN = new RegExp(`(${QUOTED_HEAD}${OPEN_QUOTE})(${inString('\\S')}{4,})`, 'gi');
/** Danh sách chuỗi (`token = ["…", "…"]`): đi qua từng chuỗi, tới `]` hay `{` đầu tiên nằm ngoài chuỗi. */
const LIST_HEAD = new RegExp(`${QUOTED_HEAD}\\[`, 'gi');
const LIST_ITEM = new RegExp(`${OPEN_QUOTE}(?<value>${inString('\\S')}*)(?:[^\\S\\n]${inString('[^\\n]')}*)?(?:${CLOSE_QUOTE})?|[\\]{]`, 'g');

/**
 * Khai báo kiểu trong code (`token: string)`, `password: string|null;`) không phải giá trị bí mật. Danh sách đóng, viết thường đúng kiểu. Giá
 * trị phải mở đầu bằng tên kiểu, và ngoài dấu câu của code chỉ gồm tên kiểu: có thêm chữ, số hay dấu nháy nào thì vẫn che.
 */
const TYPE_NAME = /^(?:string|number|boolean|undefined|null|unknown|never|void|object|true|false)$/;
const isTypeOnly = (value: string): boolean =>
  value.split(/[()[\]{}<>|&:?=\\]+/).every((word, i) => (i > 0 && word === '') || TYPE_NAME.test(word));

/**
 * Thông tin đăng nhập trong địa chỉ `scheme://tên:mật-khẩu@máy` hay `scheme://token@máy`: che phần giữa `://` và `@`, giữ
 * scheme, máy và đường dẫn. Nhận cả dạng JSON đã thoát ký tự (`:\/\/`, `:\u002f\u002f`). Phần đăng nhập lấy tới `@` cuối cùng
 * trước máy, nên mật khẩu có `@`, `:`, `'`, `]`, `{`, `\` (cả `\\`, `\"` của JSON) vẫn che trọn cụm. Phần này dừng ở khoảng
 * trắng, `"`, `/`, `?`, `#` (cả `\/`, `\u002f`, `\n`… của JSON), nên `@` trong đường dẫn, query hay sau dấu `/` đầu tiên không
 * bị tính. Không có `://` (email, `git@máy:repo`, gói `@scope/tên`) thì không đụng.
 *
 * Giới hạn: mật khẩu có `/`, `?`, `#` chưa mã hoá thì không che. Theo cú pháp địa chỉ, các ký tự đó đã kết thúc phần máy, nên
 * không phân biệt được với địa chỉ thường có `@` trong đường dẫn hay sau `#` (`http://máy:3000/users/@tên`).
 *
 * Mỗi lựa chọn trong nhóm lặp khớp một cách duy nhất (dấu `\` đứng một mình không được theo sau bởi ký tự mà nhánh khác nhận),
 * và độ dài có trần, nên chuỗi dài không gây quay lui bùng nổ.
 */
const URL_USERINFO_PATTERN =
  /(?<![A-Za-z])([A-Za-z][A-Za-z0-9+.-]{0,31}:(?:\/\/|\\\/\\\/|\\u002[fF]\\u002[fF]))((?:\\["\\]|\\(?!["\\/nrt]|u002[fF])|[^\s/?#"<>`|\\]){1,4096})@/g;
/** Tên `git` không kèm mật khẩu (`ssh://git@máy`) là tên chung, không bí mật → giữ. Mọi tên khác che, vì token ngắn trông như tên. */
const KEEP_USER = 'git';

export const REDACTED = '[REDACTED]';

type Replacer = (match: string, ...groups: string[]) => string;

/** Lượt che theo một mẫu: mỗi chỗ khớp thay bằng `f(...)`. */
export function patternPass(re: RegExp, f: Replacer): Pass {
  return (s) => {
    const spans: Span[] = [];
    re.lastIndex = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      const rep = f(m[0], ...(m.slice(1) as string[]));
      // Chỉ khác nhau ở ký tự định dạng (`[REDACTED]` của lần che trước kèm ký tự định dạng) là đã che rồi: giữ, để che lần hai không đổi.
      if (rep !== m[0] && withoutFormat(rep) !== withoutFormat(m[0])) spans.push([m.index, m.index + m[0].length, rep]);
      if (m[0] === '') re.lastIndex++;
    }
    return spans;
  };
}

/** Che mọi khoảng trong `found`; các khoảng chồng nhau gộp thành một. */
function maskAll(found: [start: number, end: number][]): readonly Span[] {
  found.sort((x, y) => x[0] - y[0]);
  const spans: Span[] = [];
  for (const [start, end] of found) {
    const last = spans.at(-1);
    if (last && start <= last[1]) spans[spans.length - 1] = [last[0], Math.max(last[1], end), REDACTED];
    else spans.push([start, end, REDACTED]);
  }
  return spans;
}

/**
 * Khoá dính liền (`ghp_…ghp_…`, hai JWT liền nhau): mỗi mẫu dò cả chuỗi riêng, nhưng chỗ khớp của khoá trước có thể ăn mất
 * phần đầu của khoá sau cùng loại, tới ký tự đầu tiên mà mẫu không nhận (`_`, `.`). Vì vậy mỗi mẫu dò lại từ một khoảng trước
 * cuối chỗ khớp, rồi các chỗ chồng nhau được gộp thành một. Phần bị ăn dài nhất là vài ký tự (`ghp`), riêng JWT là cả đoạn
 * đầu (`eyJ` và tối đa 1 000 ký tự).
 */
const TOKEN_REACH = 16;
const JWT_REACH = 1_024;

function* matches(re: RegExp, s: string, reach: number): Generator<RegExpExecArray> {
  re.lastIndex = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const end = m.index + m[0].length;
    yield m;
    re.lastIndex = Math.max(m.index + 1, end - reach);
  }
}

function tokenPass(s: string): readonly Span[] {
  const found = splitKeys(s);
  for (const re of SECRET_TOKEN_PATTERNS) for (const m of matches(re, s, re === JWT_PATTERN ? JWT_REACH : TOKEN_REACH)) found.push([m.index, m.index + m[0].length]);
  return maskAll(found);
}

/**
 * Khoảng cần che của một giá trị không nháy. Mẫu lấy cả nháy `` ` `` bao ngoài (kèm ngoặc đóng) và dấu `\` của nháy JSON đứng ngay sau: để lại các dấu đó, không thì
 * chuỗi bao ngoài mất nháy đóng.
 */
function bareSpan(s: string, start: number, end: number): [start: number, end: number] {
  const slashes = /["'`]/.test(s[end] ?? '') ? (/\\*$/.exec(s.slice(start, end))?.[0].length ?? 0) : 0;
  const value = s.slice(start, end - slashes);
  const inner = /^`?([^`]*)(?:`[)\]}.]*)?$/.exec(value)?.[1] ?? value;
  const from = start + (inner !== value && value.startsWith('`') ? 1 : 0);
  return [from, from + (/^[[({]*$/.test(inner) ? 0 : inner.length)];
}

/** Giá trị của mọi cách gán. Các mẫu dò trên cùng một bản chữ rồi mới gộp, nên chỗ che của mẫu này không làm mẫu khác mất cái tên. */
function valuePass(s: string): readonly Span[] {
  const found: [number, number][] = [];
  const add = (start: number, end: number): void => {
    if (start < end && withoutFormat(s.slice(start, end)) !== REDACTED) found.push([start, end]);
  };
  // Cuối giá trị có thể là tên của giá trị kế tiếp (`secret: "password: …"`), nên dò lại từ đó như với khoá dính liền.
  for (const re of [ASSIGNMENT_PATTERN, TYPED_ASSIGNMENT_PATTERN]) {
    for (const { index, 0: text, 1: key = '' } of matches(re, s, TOKEN_REACH)) {
      const [from, to] = bareSpan(s, index + key.length, index + text.length);
      const quoted = /["'`]/.test(s[from - 1] ?? '');
      if (quoted || !isTypeOnly(s.slice(from, to))) add(from, to);
    }
  }
  for (const { index, 0: text, 1: key = '' } of matches(QUOTED_PATTERN, s, TOKEN_REACH)) if (!isTypeOnly(text.slice(key.length))) add(index + key.length, index + text.length);
  LIST_HEAD.lastIndex = 0;
  while (LIST_HEAD.test(s)) {
    LIST_ITEM.lastIndex = LIST_HEAD.lastIndex;
    let m = LIST_ITEM.exec(s);
    for (; m?.groups?.value !== undefined; m = LIST_ITEM.exec(s)) {
      const { esc = '', quote = '', value } = m.groups;
      const start = m.index + esc.length + quote.length;
      if (value.length >= 4 && !isTypeOnly(value)) add(start, start + value.length);
    }
    LIST_HEAD.lastIndex = m ? m.index : s.length; // đi tiếp từ cuối danh sách, để không chuỗi nào được đọc hai lần
  }
  return maskAll(found);
}

/** Các lượt che, theo thứ tự: lượt sau chạy trên kết quả của lượt trước. */
const PASSES: readonly Pass[] = [
  patternPass(URL_USERINFO_PATTERN, (m, scheme = '', user = '') => (user === KEEP_USER ? m : `${scheme}${REDACTED}@`)),
  ...PEM_PATTERNS.map((re) => patternPass(re, () => REDACTED)),
  tokenPass,
  patternPass(BEARER_PATTERN, (_m, kind = '') => `${kind} ${REDACTED}`),
  // Hai lần: kiểu lạ (`password: Map(x) = "…"`) chỉ nhận ra được sau khi nó đã thành `[REDACTED]`.
  valuePass,
  valuePass,
];

const applyPasses = (text: string): string => PASSES.reduce((out, pass) => applySpans(out, pass(out)), text);

/**
 * Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent.
 *
 * Chữ có ký tự định dạng thì che ba lần. Lần đầu dò trên bản đã bỏ chúng, để thấy trọn cả khoá. Lần hai dò trên chữ như đang có, vì ký
 * tự định dạng còn là ranh giới của khoá (`x\u200Bsk-…`). Lần cuối dò lại trên bản đã bỏ, cho chỗ mà lần hai vừa tạo ra.
 */
export function redactSecrets(text: string): string {
  if (!hasFormat(text)) return applyPasses(text);
  return redactIgnoringFormat(applyPasses(redactIgnoringFormat(text, PASSES)), PASSES);
}

// ---------------------------------------------------------------------------------------------------------------
// Phần đã ổn định của chữ đang viết dở (02 §5 "Chữ dở", F03 R4c): khoá có thể bị cắt giữa hai mẩu chữ, nên chỉ phần
// mà thêm bao nhiêu chữ phía sau cũng không làm đổi kết quả che mới được đưa ra giao diện.

const PEM_BEGIN = /-----BEGIN/g;
const PEM_HEAD_AT = new RegExp(PEM_HEAD, 'y');
const PEM_END = new RegExp(PEM_TAIL, 'g');
/** Độ dài tối đa của dòng BEGIN khoá riêng: đủ chừng này chữ mà vẫn không khớp thì không phải khoá riêng. */
const PEM_HEAD_MAX = 80;

/**
 * Lùi `cut` ra khỏi khối khoá riêng: khối chưa có dòng END (hoặc dòng BEGIN chưa đủ chữ để biết) bắt đầu trước `cut`,
 * hay khối đã đóng mà `cut` rơi vào giữa → về đầu khối. Ngoài ra giữ nguyên.
 */
function pemSafeCut(raw: string, cut: number): number {
  PEM_BEGIN.lastIndex = 0;
  for (let m = PEM_BEGIN.exec(raw); m && m.index < cut; m = PEM_BEGIN.exec(raw)) {
    PEM_HEAD_AT.lastIndex = m.index;
    if (!PEM_HEAD_AT.test(raw)) {
      if (raw.length - m.index < PEM_HEAD_MAX) return m.index; // chưa đủ chữ để biết
      continue; // khối khác (chứng chỉ, khoá công khai): không bị che
    }
    PEM_END.lastIndex = PEM_HEAD_AT.lastIndex;
    const end = PEM_END.exec(raw);
    if (!end || end.index + end[0].length > cut) return m.index;
    PEM_BEGIN.lastIndex = end.index + end[0].length;
  }
  return cut;
}

/** Lùi về đầu khoảng trắng cuối cùng trước `cut`: phần đầu kết thúc bằng chữ đã trọn (đã có khoảng trắng theo sau). */
function wordCut(raw: string, cut: number): number {
  let i = cut;
  while (i > 0 && !/\s/.test(raw[i - 1] ?? '')) i--;
  while (i > 0 && /\s/.test(raw[i - 1] ?? '')) i--;
  return i;
}

/** Lùi tới khi vừa ở ranh giới chữ vừa ngoài khối khoá riêng và khoá bị ngắt dòng (mỗi vòng `cut` giảm nên luôn dừng). */
function stableCut(raw: string): number {
  const splitCut = splitSafeCut(raw, (at) => wordCut(raw, at));
  const safeCut = (cut: number): number => splitCut(pemSafeCut(raw, cut));
  let cut = wordCut(raw, raw.length);
  for (let safe = safeCut(cut); safe !== cut; safe = safeCut(cut)) cut = wordCut(raw, safe);
  return cut;
}

/**
 * Vị trí cắt ổn định của chữ thô `raw` (chưa che): phần `raw.slice(0, cut)` che xong sẽ là phần đầu của bản che của
 * mọi chuỗi bắt đầu bằng `raw`. Cắt ở đầu khoảng trắng cuối cùng (mẫu khoá không chứa khoảng trắng; mẫu `Bearer` và
 * `key: value` chỉ che phần sau khoảng trắng), không cắt trong khối khoá riêng hay khoá bị ngắt dòng. Phần giữ lại chờ thêm chữ. Tìm trên bản đã
 * bỏ ký tự định dạng, như lúc che.
 */
export function stableRedactCut(raw: string): number {
  if (!hasFormat(raw)) return stableCut(raw);
  const { bare, pos } = stripFormat(raw);
  const cut = stableCut(bare);
  return cut === 0 ? 0 : (pos[cut] ?? raw.length); // giữ cả ký tự định dạng ngay sau chữ cuối
}

/** Phần chữ dở được phép hiện: `redactSecrets` của phần đã ổn định (`stableRedactCut`). */
export function redactStablePrefix(raw: string): string {
  return redactSecrets(raw.slice(0, stableRedactCut(raw)));
}

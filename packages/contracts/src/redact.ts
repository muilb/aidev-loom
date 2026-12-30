// Che secret trong văn bản tự do (02 §5). Không phụ thuộc module nào khác của contracts.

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
const ASSIGNMENT_PATTERN =
  /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret(?:[_-]?key)?|password|passwd)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi;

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
/** Một chỗ thay: `[đầu, cuối)` của chữ đang che thành `text`. */
type Span = readonly [start: number, end: number, text: string];
/** Một lượt che: các chỗ thay trong `s`, theo thứ tự, không chồng nhau. */
type Pass = (s: string) => readonly Span[];

/** Lượt che theo một mẫu: mỗi chỗ khớp thay bằng `f(...)`. */
function patternPass(re: RegExp, f: Replacer): Pass {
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

/**
 * Khoá dính liền (`ghp_…ghp_…`, hai JWT liền nhau): mỗi mẫu dò cả chuỗi riêng, nhưng chỗ khớp của khoá trước có thể ăn mất
 * phần đầu của khoá sau cùng loại, tới ký tự đầu tiên mà mẫu không nhận (`_`, `.`). Vì vậy mỗi mẫu dò lại từ một khoảng trước
 * cuối chỗ khớp, rồi các chỗ chồng nhau được gộp thành một. Phần bị ăn dài nhất là vài ký tự (`ghp`), riêng JWT là cả đoạn
 * đầu (`eyJ` và tối đa 1 000 ký tự).
 */
const TOKEN_REACH = 16;
const JWT_REACH = 1_024;

function tokenPass(s: string): readonly Span[] {
  const found: [number, number][] = [];
  for (const re of SECRET_TOKEN_PATTERNS) {
    re.lastIndex = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      const end = m.index + m[0].length;
      found.push([m.index, end]);
      re.lastIndex = Math.max(m.index + 1, end - (re === JWT_PATTERN ? JWT_REACH : TOKEN_REACH));
    }
  }
  found.sort((x, y) => x[0] - y[0]);
  const spans: Span[] = [];
  for (const [start, end] of found) {
    const last = spans.at(-1);
    if (last && start < last[1]) spans[spans.length - 1] = [last[0], Math.max(last[1], end), REDACTED];
    else spans.push([start, end, REDACTED]);
  }
  return spans;
}

/** Các lượt che, theo thứ tự: lượt sau chạy trên kết quả của lượt trước. */
const PASSES: readonly Pass[] = [
  patternPass(URL_USERINFO_PATTERN, (m, scheme = '', user = '') => (user === KEEP_USER ? m : `${scheme}${REDACTED}@`)),
  ...PEM_PATTERNS.map((re) => patternPass(re, () => REDACTED)),
  tokenPass,
  patternPass(BEARER_PATTERN, (_m, kind = '') => `${kind} ${REDACTED}`),
  patternPass(ASSIGNMENT_PATTERN, (m, key = '') => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`)),
];

function applySpans(s: string, spans: readonly Span[]): string {
  if (spans.length === 0) return s;
  const parts: string[] = [];
  let from = 0;
  for (const [start, end, text] of spans) {
    parts.push(s.slice(from, start), text);
    from = end;
  }
  parts.push(s.slice(from));
  return parts.join('');
}

/**
 * Ký tự định dạng không nhìn thấy: nhóm Cf của Unicode (U+200B, U+200D, U+2060, U+FEFF, dấu gạch mềm, ký tự đổi chiều, ký tự
 * thẻ…), bộ chọn biến thể (cả của chữ Mông Cổ), U+034F và các ký tự lấp chỗ trống (U+115F, U+1160, U+3164, U+FFA0, U+2800).
 * Mẫu được dò trên bản đã bỏ các ký tự này; phần không bị che giữ nguyên từng ký tự, kể cả U+200D của emoji ghép.
 */
// Dấu nối (bộ chọn biến thể, U+1160) đứng riêng một nhánh để không bị đọc là ghép với ký tự trước nó trong cùng nhóm.
const FORMAT = /[\p{Cf}\u115F\u2800\u3164\uFFA0]|[\u034F\u180B-\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]|\u1160/u;

const FORMAT_ALL = new RegExp(FORMAT.source, 'gu');
const withoutFormat = (t: string): string => t.replace(FORMAT_ALL, '');

/** Bảng tra `FORMAT` cho các đơn vị trong BMP, dựng ở lần đầu cần; ngoài BMP thì nhớ theo điểm mã (có trần). */
let bmpFormat: Uint8Array | undefined;
const astralFormat = new Map<number, boolean>();
const ASTRAL_CACHE_MAX = 4_096;

/** Độ dài (đơn vị UTF-16) của ký tự định dạng bắt đầu ở `i`; 0 nếu không phải. */
function formatAt(text: string, i: number): number {
  const cp = text.codePointAt(i) ?? 0;
  if (cp > 0xffff) {
    let hit = astralFormat.get(cp);
    if (hit === undefined) {
      hit = FORMAT.test(String.fromCodePoint(cp));
      if (astralFormat.size < ASTRAL_CACHE_MAX) astralFormat.set(cp, hit);
    }
    return hit ? 2 : 0;
  }
  if (!bmpFormat) {
    bmpFormat = new Uint8Array(0x10000);
    for (let c = 0; c < 0x10000; c++) bmpFormat[c] = FORMAT.test(String.fromCharCode(c)) ? 1 : 0;
  }
  return bmpFormat[cp] ?? 0;
}

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  const plain = PASSES.reduce((out, pass) => applySpans(out, pass(out)), text);
  // Có ký tự định dạng: che thêm trên bản đã bỏ chúng. Lượt trên bản gốc vẫn chạy trước, vì ở đó ký tự định dạng là ranh giới
  // (`x\u200Bsk-…`), còn bỏ đi thì khoá dính vào chữ đứng trước.
  return FORMAT.test(plain) ? redactAround(plain) : plain;
}

/**
 * Chữ đang che và, với từng đơn vị UTF-16, vị trí của nó trong bản đã bỏ ký tự định dạng; -1 = chữ do lượt che viết vào.
 * `null`: chưa lượt nào thay gì, mỗi đơn vị ở đúng vị trí của nó.
 */
interface Tracked { s: string; at: Int32Array | null }

function identity(length: number): Int32Array {
  const at = new Int32Array(length);
  for (let i = 0; i < length; i++) at[i] = i;
  return at;
}

/** Một lượt che có ghi lại nguồn của từng đơn vị. Phần đầu giống nhau của chỗ khớp và chữ thay vào (`key: `, `Bearer `) giữ nguồn. */
function trackedPass(t: Tracked, spans: readonly Span[]): Tracked {
  if (spans.length === 0) return t;
  const { s } = t;
  const at = t.at ?? identity(s.length);
  const out = applySpans(s, spans);
  const next = new Int32Array(out.length);
  let from = 0;
  let to = 0;
  for (const [start, end, rep] of spans) {
    next.set(at.subarray(from, start), to);
    to += start - from;
    let same = 0;
    while (same < rep.length && same < end - start && rep[same] === s[start + same]) same++;
    next.set(at.subarray(start, start + same), to);
    next.fill(-1, to + same, to + rep.length);
    to += rep.length;
    from = end;
  }
  next.set(at.subarray(from), to);
  return { s: out, at: next };
}

/**
 * Che trên bản đã bỏ ký tự định dạng rồi dựng lại từ bản gốc: chữ không bị che lấy từ bản gốc, kèm mọi ký tự định dạng nằm ngoài
 * các chỗ bị che; ký tự định dạng nằm giữa hai chữ của một chỗ bị che thì mất theo chỗ đó.
 */
function redactAround(text: string): string {
  const pos = new Int32Array(text.length); // vị trí trong bản gốc của từng đơn vị của bản đã bỏ
  let n = 0;
  let from = 0;
  const bare: string[] = [];
  for (let i = 0; i < text.length; ) {
    const len = formatAt(text, i);
    if (len === 0) {
      pos[n++] = i++;
      continue;
    }
    bare.push(text.slice(from, i));
    i += len;
    from = i;
  }
  bare.push(text.slice(from));
  const done = PASSES.reduce<Tracked>((t, pass) => trackedPass(t, pass(t.s)), { s: bare.join(''), at: null });
  if (!done.at) return text; // không có gì để che
  const { at } = done;
  const place = (k: number): number => pos[k] ?? 0;
  const parts: string[] = [];
  let run = 0; // đoạn đang giữ của bản gốc: [run, end)
  let end = 0;
  let prev = -1; // vị trí (trong bản đã bỏ) của chữ giữ ngay trước; -2 = vừa qua chữ do lượt che viết
  let added = -1; // đầu đoạn chữ do lượt che viết đang dở trong `done.s`; -1 = không có
  for (let j = 0; j < done.s.length; j++) {
    const k = at[j] ?? -1;
    if (k < 0) {
      if (added < 0) {
        // Ký tự định dạng ngay trước chỗ che nằm ngoài khoá: giữ.
        parts.push(text.slice(run, place(prev + 1)));
        added = j;
      }
      prev = -2;
      continue;
    }
    if (added >= 0) {
      parts.push(done.s.slice(added, j));
      added = -1;
    }
    // Liền chữ giữ trước (hay là chữ đầu tiên): kéo dài đoạn, lấy cả các ký tự định dạng ở giữa.
    if (k !== prev + 1) {
      if (prev !== -2) parts.push(text.slice(run, end));
      // Ngay sau chỗ che: các ký tự định dạng giữa chữ cuối của khoá và chữ này nằm ngoài khoá, giữ.
      run = prev === -2 ? place(k - 1) + 1 : place(k);
    }
    end = place(k) + 1;
    prev = k;
  }
  // Ký tự định dạng sau chữ cuối cùng nằm ngoài mọi chỗ che: giữ.
  if (added >= 0) parts.push(done.s.slice(added), text.slice(place(n - 1) + 1));
  else parts.push(text.slice(run, prev === n - 1 ? text.length : end));
  return parts.join('');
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

/** Khoảng trắng thật: `\s` của JS khớp cả U+FEFF, mà bộ che bỏ qua ký tự đó khi dò, nên không tính nó là chỗ ngắt chữ. */
const SPACE = new RegExp(`(?!(?:${FORMAT.source}))\\s`, 'u');

/** Lùi về đầu khoảng trắng cuối cùng trước `cut`: phần đầu kết thúc bằng chữ đã trọn (đã có khoảng trắng theo sau). */
function wordCut(raw: string, cut: number): number {
  let i = cut;
  while (i > 0 && !SPACE.test(raw[i - 1] ?? '')) i--;
  while (i > 0 && SPACE.test(raw[i - 1] ?? '')) i--;
  return i;
}

/**
 * Vị trí cắt ổn định của chữ thô `raw` (chưa che): phần `raw.slice(0, cut)` che xong sẽ là phần đầu của bản che của
 * mọi chuỗi bắt đầu bằng `raw`. Cắt ở đầu khoảng trắng cuối cùng (mẫu khoá không chứa khoảng trắng; mẫu `Bearer` và
 * `key: value` chỉ che phần sau khoảng trắng), không cắt trong khối khoá riêng. Phần giữ lại chờ thêm chữ.
 */
export function stableRedactCut(raw: string): number {
  // Lùi tới khi vừa ở ranh giới chữ vừa ngoài khối khoá riêng (mỗi vòng `cut` giảm nên luôn dừng).
  let cut = wordCut(raw, raw.length);
  for (let safe = pemSafeCut(raw, cut); safe !== cut; safe = pemSafeCut(raw, cut)) cut = wordCut(raw, safe);
  return cut;
}

/** Phần chữ dở được phép hiện: `redactSecrets` của phần đã ổn định (`stableRedactCut`). */
export function redactStablePrefix(raw: string): string {
  return redactSecrets(raw.slice(0, stableRedactCut(raw)));
}

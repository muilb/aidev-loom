// Che secret trong văn bản tự do (02 §5). Không phụ thuộc module nào khác của contracts.

// ---------------------------------------------------------------------------------------------------------------
// Che secret (02 §5: "Message lỗi và mọi text ghi ra transcript PHẢI qua bộ che secret") — mang từ PoC errors.ts.
//
// Không neo `\b` ở đầu mẫu khoá: khoá dính liền chữ / số / `_` phía trước (`abcghp_…`, `MY_sk-…`, `fooAKIA…`) vẫn phải bị
// che. Ưu tiên che thừa hơn để lọt. Riêng `sk-` có tiền tố quá phổ biến (`task-`, `disk-`, `risk-`…) nên chỉ che khi đứng
// riêng, hoặc khi dính chữ nhưng có dạng khoá thật (`sk-ant-` / `sk-proj-`… hay chuỗi ngẫu nhiên dài có số).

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
  /eyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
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
/** Các lượt che, theo thứ tự: lượt sau chạy trên kết quả của lượt trước. */
const PASSES: readonly (readonly [RegExp, Replacer])[] = [
  [URL_USERINFO_PATTERN, (m, scheme = '', user = '') => (user === KEEP_USER ? m : `${scheme}${REDACTED}@`)],
  ...[...PEM_PATTERNS, ...SECRET_TOKEN_PATTERNS].map((re) => [re, () => REDACTED] as const),
  [BEARER_PATTERN, (_m, kind = '') => `${kind} ${REDACTED}`],
  [ASSIGNMENT_PATTERN, (m, key = '') => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`)],
];

/**
 * Ký tự định dạng không nhìn thấy: nhóm Cf của Unicode (U+200B, U+200D, U+2060, U+FEFF, dấu gạch mềm, ký tự đổi chiều, ký tự
 * thẻ…), bộ chọn biến thể và U+034F. Chen giữa một khoá thì khoá vẫn đọc được nhưng mẫu không khớp, nên mẫu được dò trên bản đã
 * bỏ các ký tự này. Phần không bị che giữ nguyên từng ký tự, kể cả U+200D của emoji ghép.
 */
const FORMAT = /[\p{Cf}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;
const FORMAT_ALL = new RegExp(FORMAT.source, 'gu');

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  if (!FORMAT.test(text)) return PASSES.reduce((out, [re, f]) => out.replace(re, f), text);
  return redactAround(text);
}

/** Chữ đang che và, với từng đơn vị UTF-16, vị trí của nó trong bản đã bỏ ký tự định dạng; -1 = chữ do lượt che viết vào. */
interface Tracked { s: string; at: Int32Array }

/** Một lượt che có ghi lại nguồn của từng đơn vị. Phần đầu giống nhau của chỗ khớp và chữ thay vào (`key: `, `Bearer `) giữ nguồn. */
function trackedPass({ s, at }: Tracked, re: RegExp, f: Replacer): Tracked {
  const spans: [start: number, end: number, rep: string][] = [];
  const out = s.replace(re, (m: string, ...args: unknown[]) => {
    const rep = f(m, ...(args.slice(0, -2) as string[]));
    if (rep !== m) spans.push([args[args.length - 2] as number, (args[args.length - 2] as number) + m.length, rep]);
    return rep;
  });
  if (spans.length === 0) return { s, at };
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
  const pos = new Int32Array(text.length);
  const ids = new Int32Array(text.length);
  let n = 0;
  let from = 0;
  const bare: string[] = [];
  FORMAT_ALL.lastIndex = 0;
  for (let m = FORMAT_ALL.exec(text); ; m = FORMAT_ALL.exec(text)) {
    const stop = m ? m.index : text.length;
    for (let i = from; i < stop; i++, n++) {
      pos[n] = i;
      ids[n] = n;
    }
    bare.push(text.slice(from, stop));
    if (!m) break;
    from = stop + m[0].length;
  }
  const done = PASSES.reduce<Tracked>((t, [re, f]) => trackedPass(t, re, f), { s: bare.join(''), at: ids.subarray(0, n) });
  const place = (k: number): number => pos[k] ?? 0;
  const parts: string[] = [];
  let run = 0; // đoạn đang giữ của bản gốc: [run, end)
  let end = 0;
  let prev = -1; // vị trí (trong bản đã bỏ) của chữ giữ ngay trước; -2 = vừa qua chữ do lượt che viết
  let added = -1; // đầu đoạn chữ do lượt che viết đang dở trong `done.s`; -1 = không có
  for (let j = 0; j < done.s.length; j++) {
    const k = done.at[j] ?? -1;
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

/** Lùi về đầu khoảng trắng cuối cùng trước `cut`: phần đầu kết thúc bằng chữ đã trọn (đã có khoảng trắng theo sau). */
function wordCut(raw: string, cut: number): number {
  let i = cut;
  while (i > 0 && !/\s/.test(raw[i - 1] ?? '')) i--;
  while (i > 0 && /\s/.test(raw[i - 1] ?? '')) i--;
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

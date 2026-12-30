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
 * scheme, máy và đường dẫn. Phần này dừng ở `/`, `?`, `#` và khoảng trắng, nên `@` trong đường dẫn hay sau dấu `/` đầu tiên
 * không bị tính; mật khẩu chứa `@` hay `:` lạ thì lấy tới `@` cuối cùng trước máy. Không có `://` (email, `git@máy:repo`,
 * gói `@scope/tên`) thì không đụng. Giới hạn độ dài để chuỗi dài không làm chậm.
 */
const URL_USERINFO_PATTERN = /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/)([^\s/?#"'<>`\\[\]{}|]{1,4096})@/g;
/** Chỉ có tên, không mật khẩu, ngắn và trông như tên người dùng (`ssh://git@máy`) → giữ; dài hơn coi là token. */
const PLAIN_USER = /^[A-Za-z][A-Za-z0-9._-]{0,19}$/;

export const REDACTED = '[REDACTED]';

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  let out = text.replace(URL_USERINFO_PATTERN, (m, scheme: string, user: string) => (PLAIN_USER.test(user) ? m : `${scheme}${REDACTED}@`));
  for (const re of PEM_PATTERNS) out = out.replace(re, REDACTED);
  for (const re of SECRET_TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_PATTERN, (_m, kind: string) => `${kind} ${REDACTED}`);
  return out.replace(ASSIGNMENT_PATTERN, (m, key: string) => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`));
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

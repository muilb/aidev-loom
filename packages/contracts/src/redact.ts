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
  /eyJ[A-Za-z0-9_-]{10,1000}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
];
/**
 * Khoá riêng dạng PEM / PGP, xuống dòng thật hay viết `\n` trong JSON. Có dòng END → che cả khối (giới hạn độ dài để văn bản
 * nhiều dòng BEGIN không làm chậm). Thiếu END (bị cắt) → che dòng BEGIN và các dòng base64 dài liền sau. Khoá công khai,
 * chứng chỉ không bị che. Phần giữa khoá đứng một mình, không có dòng BEGIN, thì không nhận ra được.
 */
const PEM_HEAD = '-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----';
const PEM_PATTERNS: readonly RegExp[] = [
  new RegExp(`${PEM_HEAD}[\\s\\S]{0,20000}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----`, 'g'),
  new RegExp(`${PEM_HEAD}(?:(?:\\\\[rn]|[\\s>|+-])*[A-Za-z0-9+/=]{20,})*`, 'g'),
];
// `Bearer` / `Basic` dính chữ cái phía trước (`nonbasic …`) là văn xuôi, không phải header → chỉ chặn chữ cái.
const BEARER_PATTERN = /(?<![A-Za-z])(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
// Không neo đầu: tên biến có tiền tố (`GITHUB_ACCESS_TOKEN`, `DB_PASSWORD`, `userPassword`) vẫn bị che giá trị.
const ASSIGNMENT_PATTERN =
  /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret(?:[_-]?key)?|password|passwd)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi;

export const REDACTED = '[REDACTED]';

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of PEM_PATTERNS) out = out.replace(re, REDACTED);
  for (const re of SECRET_TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_PATTERN, (_m, kind: string) => `${kind} ${REDACTED}`);
  return out.replace(ASSIGNMENT_PATTERN, (m, key: string) => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`));
}

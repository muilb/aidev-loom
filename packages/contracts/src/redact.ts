// Che secret trong văn bản tự do (02 §5). Không phụ thuộc module nào khác của contracts.

// ---------------------------------------------------------------------------------------------------------------
// Che secret (02 §5: "Message lỗi và mọi text ghi ra transcript PHẢI qua bộ che secret") — mang từ PoC errors.ts.

const SECRET_TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{12,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
];
const BEARER_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const ASSIGNMENT_PATTERN =
  /\b((?:[A-Z0-9_]*API[_-]?KEY|api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd)["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi;

export const REDACTED = '[REDACTED]';

/** Thay mọi thứ trông như khoá / token bằng `[REDACTED]`. Hàm thuần, idempotent. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_PATTERN, (_m, kind: string) => `${kind} ${REDACTED}`);
  return out.replace(ASSIGNMENT_PATTERN, (m, key: string) => (m.endsWith(REDACTED) ? m : `${key}${REDACTED}`));
}

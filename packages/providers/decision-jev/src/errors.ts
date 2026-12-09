// Map lỗi HTTP của Jev → DecisionError.code (02 §5b, F14 R8). Thông điệp đã che khoá và
// KHÔNG chép `input` của 422 (API trả lại nguyên giá trị đầu vào — có thể là state chứa code).
import { DecisionError } from '@aidev/contracts';
import type { DecisionErrorCode } from '@aidev/contracts';

const MAX_MESSAGE = 300;

/** Che khoá (nếu biết) và mọi chuỗi dạng `Bearer …`; cắt độ dài. */
export function redact(text: string, key?: string): string {
  let out = key ? text.split(key).join('<redacted>') : text;
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>');
  return out.length > MAX_MESSAGE ? `${out.slice(0, MAX_MESSAGE)}…` : out;
}

interface DetailObject {
  error_type?: unknown;
  message?: unknown;
}
interface DetailItem {
  loc?: unknown;
  msg?: unknown;
  type?: unknown;
}

/** Lấy (errorType, message) an toàn từ body lỗi `{detail: {...}}` hoặc `{detail: [...]}`. */
export function describeErrorBody(body: unknown): { errorType: string; message: string } {
  const detail = typeof body === 'object' && body !== null ? (body as { detail?: unknown }).detail : undefined;
  if (Array.isArray(detail)) {
    const parts = (detail as DetailItem[]).slice(0, 3).map((d) => {
      const loc = Array.isArray(d.loc) ? d.loc.join('.') : '';
      return `${loc}: ${typeof d.msg === 'string' ? d.msg : '?'}`;
    });
    const first = detail[0] as DetailItem | undefined;
    return { errorType: typeof first?.type === 'string' ? first.type : 'validation_error', message: parts.join('; ') };
  }
  if (typeof detail === 'object' && detail !== null) {
    const d = detail as DetailObject;
    return { errorType: typeof d.error_type === 'string' ? d.error_type : '', message: typeof d.message === 'string' ? d.message : '' };
  }
  if (typeof detail === 'string') return { errorType: '', message: detail };
  if (typeof body === 'string') return { errorType: '', message: body };
  return { errorType: '', message: '' };
}

export function codeForStatus(status: number, errorType: string, message: string): DecisionErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 413) return 'too_large';
  if (status === 400 && /max_tokens_exceeded|context length/i.test(`${errorType} ${message}`)) return 'too_large';
  if (status === 400 || status === 404 || status === 415 || status === 422) return 'invalid';
  if (status === 429) return 'rate_limited';
  if (status === 529 || status === 503) return 'overloaded';
  if (status >= 500) return 'transient';
  return 'internal';
}

export function mapHttpError(status: number, body: unknown, key?: string): DecisionError {
  const { errorType, message } = describeErrorBody(body);
  const code = codeForStatus(status, errorType, message);
  const text = redact([`HTTP ${status}`, errorType, message].filter(Boolean).join(' — '), key);
  return new DecisionError(code, text, status);
}

// Map lỗi HTTP của Jev → DecisionError.code (02 §5b, F14 R8). Lỗi chỉ giữ HTTP status, mã, `request-id` và tối đa
// 200 ký tự đầu của message đã che secret (ADR-010); KHÔNG chép `input` của 422 (API trả lại nguyên giá trị đầu vào —
// có thể là state chứa code).
import { DecisionError } from '@aidev/contracts';
import type { DecisionErrorCode } from '@aidev/contracts';

/** F14 R8, ADR-010: message lỗi tối đa 200 ký tự (sau khi che). */
export const MAX_ERROR_MESSAGE = 200;

/** Header `request-id` theo profile: TypeSafe ghi thật `x-typesafe-request-id` (S10); hai tên sau cho AIML API (chưa xác nhận). */
export const REQUEST_ID_HEADERS = ['x-typesafe-request-id', 'x-request-id', 'request-id'] as const;

/**
 * `DecisionError` + `requestId` (F14 R8). Contracts chưa có `DecisionError.requestId` — khai tạm ở đây, cùng tên thuộc
 * tính mà `errorRequestId` của decision-testkit đọc; bỏ khi PR contracts thêm trường này.
 */
export type JevDecisionError = DecisionError & { requestId?: string };

/** Che khoá (nếu biết) và mọi chuỗi dạng `Bearer …`; cắt còn ≤ 200 ký tự (che TRƯỚC khi cắt: không lọt nửa khoá). */
export function redact(text: string, key?: string): string {
  let out = key ? text.split(key).join('<redacted>') : text;
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>');
  return out.length > MAX_ERROR_MESSAGE ? `${out.slice(0, MAX_ERROR_MESSAGE - 1)}…` : out;
}

/** Tạo lỗi đã che + cắt, gắn `requestId` nếu có. */
export function jevError(code: DecisionErrorCode, message: string, opts: { status?: number; requestId?: string; key?: string } = {}): JevDecisionError {
  const err: JevDecisionError = new DecisionError(code, redact(message, opts.key), opts.status);
  if (opts.requestId) err.requestId = opts.requestId.slice(0, 200);
  return err;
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

export function mapHttpError(status: number, body: unknown, key?: string, requestId?: string): JevDecisionError {
  const { errorType, message } = describeErrorBody(body);
  const code = codeForStatus(status, errorType, message);
  return jevError(code, [`HTTP ${status}`, errorType, message].filter(Boolean).join(' — '), { status, requestId, key });
}

/** Đọc `request-id` từ header của response (null nếu không có). */
export function requestIdOf(headers: { get(name: string): string | null }): string | undefined {
  for (const h of REQUEST_ID_HEADERS) {
    const v = headers.get(h);
    if (v) return v;
  }
  return undefined;
}

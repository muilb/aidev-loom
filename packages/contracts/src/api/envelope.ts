// Envelope của Engine API (01 §4, 02 §11, §13): request / response / push trên MessagePort hoặc stdio.
// Mọi message mang `apiVersion`; engine từ chối version không khớp (mã `unsupported`).
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { TrustRequiredSchema } from './trust.ts';

/** Phiên bản contract Engine API. Tăng khi đổi không tương thích (sau M0: PR contracts riêng, Owner duyệt). */
export const API_VERSION = 1;

/** Mã lỗi API — danh sách đóng (02 §13). */
export const API_ERROR_CODES = [
  'invalid_input', 'not_found', 'conflict', 'validation_failed', 'trust_required', 'audit_unavailable', 'unsupported', 'internal',
] as const;
export const ApiErrorCodeSchema = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/**
 * `reason` bắt buộc của `audit_unavailable` (02 §13, F13 R4b): engine không ghi được event audit nên từ chối
 * command cần ghi event; query vẫn chạy. Cùng tên với `AuditKeyStatus` (trừ `ok`).
 */
export const AUDIT_UNAVAILABLE_REASONS = ['no_safe_storage', 'active_key_lost'] as const;
export type AuditUnavailableReason = (typeof AUDIT_UNAVAILABLE_REASONS)[number];

/** Lý do một mục `AgentRef` trong chuỗi bị bỏ qua khi resolve (02 §7.2, 01 §3.3). */
export const RESOLVE_SKIP_REASONS = [
  'not_logged_in',
  'model_not_found',
  'role_not_supported',
  'provider_capability',
  'model_capability',
  'read_scope',
  'team_restricted',
  'diversity',
  'unknown_provider',
  /** Session bắt đầu từ một PR, provider chưa khai `capabilities.prSource` (F10 R20). */
  'pr_source',
] as const;
export const ResolveSkipReasonSchema = z.enum(RESOLVE_SKIP_REASONS);
export type ResolveSkipReason = z.infer<typeof ResolveSkipReasonSchema>;

const AgentRefLite = z.strictObject({ provider: z.string().min(1), model: z.string().min(1) });

export const ApiErrorSchema = z
  .strictObject({
  code: ApiErrorCodeSchema,
  /** Đã che secret; chỉ để log / chẩn đoán. UI hiển thị theo `code` / `reason` qua i18n. */
  message: z.string().max(4000),
  /** Mã chi tiết dạng snake_case (khoá i18n), ví dụ `not_repo_root`, `api_version`. */
  reason: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
  /** Lỗi theo trường: tên trường (ví dụ `request`, `params.ticket`) → mã lỗi snake_case. */
  fieldErrors: z.record(z.string().min(1).max(200), z.string().min(1).max(200)).optional(),
  /** `validation_failed` do resolve agent: vai trò, hoặc khoá reviewer `<bước>#<thứ tự>` của bước `review` → các mục bị bỏ qua (02 §7.2). */
  agentErrors: z.record(z.string(), z.array(z.strictObject({ ref: AgentRefLite, reason: ResolveSkipReasonSchema }))).optional(),
  /** Dữ liệu phụ để hiển thị (ví dụ `{ repoRoot: 'D:\\repo' }` cho AC-12-01). */
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  /** Bắt buộc với `trust_required` (02 §13, F12 R2b): diff lệnh so với tập đã tin cậy, và file workflow chưa tin cậy (nếu có). */
  trust: TrustRequiredSchema.optional(),
})
  .refine((e) => (e.code === 'trust_required') === (e.trust !== undefined), { message: 'trust_iff_trust_required', path: ['trust'] })
  .refine((e) => e.code !== 'audit_unavailable' || AUDIT_UNAVAILABLE_REASONS.some((r) => r === e.reason), {
    message: 'audit_unavailable_needs_reason',
    path: ['reason'],
  });
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** Id của một request (client sinh, duy nhất trong một kết nối). */
export const RequestIdSchema = z.string().min(1).max(64);

/** Gọi một command (đổi trạng thái) hoặc query (đọc). `input` validate theo schema của `name` ở cả hai đầu. */
export const ApiRequestSchema = z.strictObject({
  apiVersion: z.literal(API_VERSION),
  id: RequestIdSchema,
  kind: z.enum(['command', 'query']),
  name: z.string().regex(/^[a-z][a-zA-Z]*(\.[a-z][a-zA-Z]*)*$/).max(64),
  input: z.unknown(),
});
export type ApiRequest = z.infer<typeof ApiRequestSchema>;

/**
 * Topic push (02 §11): `sessions`, `session:<id>`, `slots`, `approvals`, `audit`, `board`, `workflows`, `pr`. Một kết nối cho cả app
 * (NFR-03); `sessions`, `slots`, `approvals` luôn được đẩy; `session:<id>`, `audit` (job nền của F13), `board` (F17), `workflows` (F05) và
 * `pr` (F10 R11) chỉ khi client đã đăng ký topic đó.
 *
 * Trạng thái ban đầu: ngay khi một client kết nối (sau `ready`), engine đẩy một event `slots` và một event
 * `approvals` mang trạng thái hiện tại (Phase 1: `approvals.pending = 0`; chưa có scheduler → `slots` nhàn rỗi với
 * `maxParallel` mặc định). Sau đó mỗi topic chỉ được đẩy khi có thay đổi, gộp theo NFR-03. Client không cần query để
 * vẽ thanh trạng thái lần đầu. `sessions` và `session:<id>` không có push ban đầu: client gọi query rồi nghe thay đổi.
 */
export const TopicSchema = z.union([
  z.enum(['sessions', 'slots', 'approvals', 'audit', 'board', 'workflows', 'pr']),
  z.templateLiteral(['session:', IdSchema]),
]);
export type Topic = z.infer<typeof TopicSchema>;

/** Đăng ký / huỷ đăng ký topic `session:<id>` (F03 R9: đổi session thì chuyển kênh, vẫn một kết nối). */
export const SubscribeRequestSchema = z.strictObject({
  apiVersion: z.literal(API_VERSION),
  id: RequestIdSchema,
  kind: z.enum(['subscribe', 'unsubscribe']),
  topic: TopicSchema,
});
export type SubscribeRequest = z.infer<typeof SubscribeRequestSchema>;

export const ClientMessageSchema = z.union([ApiRequestSchema, SubscribeRequestSchema]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/** Trả lời một request (cả subscribe: `output = null`). */
export const ApiResponseSchema = z.union([
  z.strictObject({ apiVersion: z.literal(API_VERSION), id: RequestIdSchema, ok: z.literal(true), output: z.unknown() }),
  z.strictObject({ apiVersion: z.literal(API_VERSION), id: RequestIdSchema, ok: z.literal(false), error: ApiErrorSchema }),
]);
export type ApiResponse = z.infer<typeof ApiResponseSchema>;

/** Số lần push tối đa mỗi giây cho mỗi kết nối (NFR-03): engine gộp event trong cửa sổ ≥ 100 ms. */
export const MAX_PUSH_PER_SECOND = 10;

/** Push từ engine: một batch event đã commit (INV-03) của một topic. `events` validate theo schema của topic. */
export const PushMessageSchema = z.strictObject({
  apiVersion: z.literal(API_VERSION),
  kind: z.literal('push'),
  topic: TopicSchema,
  events: z.array(z.unknown()).min(1).max(1000),
});
export type PushMessage = z.infer<typeof PushMessageSchema>;

export const EngineMessageSchema = z.union([ApiResponseSchema, PushMessageSchema]);
export type EngineMessage = z.infer<typeof EngineMessageSchema>;

/** Lỗi có mã API — handler ném, router đổi thành `ApiResponse` lỗi. */
export class ApiFailure extends Error {
  readonly error: ApiError;
  constructor(error: ApiError) {
    super(`${error.code}: ${error.message}`);
    this.name = 'ApiFailure';
    this.error = error;
  }
}

export function apiError(code: ApiErrorCode, message: string, extra: Omit<ApiError, 'code' | 'message'> = {}): ApiError {
  return { code, message, ...extra };
}

/** Chuyển lỗi zod thành `fieldErrors` (đường dẫn nối bằng `.`, mã lỗi zod) cho `invalid_input`. */
export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.length ? issue.path.map(String).join('.') : '$';
    if (issue.code === 'unrecognized_keys') {
      for (const k of issue.keys) out[key === '$' ? k : `${key}.${k}`] = 'unknown';
    } else if (out[key] === undefined) {
      out[key] = issue.code;
    }
  }
  return out;
}

/** `true` khi message có `apiVersion` khác `API_VERSION` (router trả `unsupported`, reason `api_version`). */
export function hasForeignApiVersion(msg: unknown): boolean {
  if (typeof msg !== 'object' || msg === null || !('apiVersion' in msg)) return true;
  return (msg as { apiVersion: unknown }).apiVersion !== API_VERSION;
}

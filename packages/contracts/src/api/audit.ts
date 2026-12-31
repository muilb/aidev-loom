// API F13 Phase 2 (plan F13 §4, §6; spec R4–R9; 02 §11): xem Audit, báo cáo usage, xác minh chuỗi, xuất JSONL, dọn
// dữ liệu. Lệnh chạy nền (verify, export, cleanup) trả `jobId`; tiến độ và kết quả đi qua topic `audit`
// (`AuditJobEventSchema` ở `topics.ts`). Huỷ bằng `audit.cancel` (Q2 của plan F13, đề xuất).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { DECISION_SOURCES, DecisionPointSchema } from '../decide.ts';
import { MemoryUsageTotalsSchema } from '../memory.ts';
import { EmptyInputSchema, endpoint } from './endpoint.ts';
import { ApiErrorCodeSchema } from './envelope.ts';
import { DOMAIN_EVENT_TYPES, DomainEventViewSchema, EventActorSchema } from './session-views.ts';

const count = z.number().int().nonnegative();

// ───────────────────────── audit.list ─────────────────────────

/** Bộ lọc màn Audit (R5, R8). `actor: 'agent'` = mọi `agent:<role>`; nhóm `decision_*` = hai loại trong `types`. */
export const AuditFilterSchema = z
  .strictObject({
    projectId: IdSchema.optional(),
    sessionId: IdSchema.optional(),
    types: z.array(z.enum(DOMAIN_EVENT_TYPES)).min(1).max(50).optional(),
    actor: z.union([EventActorSchema, z.literal('agent')]).optional(),
    from: TimestampSchema.optional(),
    to: TimestampSchema.optional(),
  })
  .refine((f) => f.from === undefined || f.to === undefined || f.from <= f.to, { message: 'range_invalid', path: ['to'] });
export type AuditFilter = z.infer<typeof AuditFilterSchema>;

/** Một dòng Audit: event + session chứa nó (để bấm mở session, R5); event không có session → `null`. */
export const AuditEventViewSchema = DomainEventViewSchema.extend({
  session: z.strictObject({ seq: z.number().int().positive(), title: z.string(), projectId: IdSchema.nullable() }).nullable(),
});
export type AuditEventView = z.infer<typeof AuditEventViewSchema>;

/** Trần một trang Audit (INV-11): 200. Thứ tự `id` giảm dần. */
export const AUDIT_PAGE_MAX = 200;
export const AuditListInputSchema = z.strictObject({
  filter: AuditFilterSchema.default({}),
  cursor: CursorSchema.optional(),
  limit: limitSchema(AUDIT_PAGE_MAX, 50),
});

// ───────────────────────── usage.report ─────────────────────────

export const USAGE_GROUP_BY = ['project', 'workflow', 'provider', 'day'] as const;
export const UsageGroupBySchema = z.enum(USAGE_GROUP_BY);
export type UsageGroupBy = z.infer<typeof UsageGroupBySchema>;

/** Khoảng tối đa khi gộp theo ngày: 366 ngày → ≤ 367 dòng, dưới trần 500 dòng của `UsageReportSchema` (INV-11). */
export const USAGE_DAY_RANGE_MAX_MS = 366 * 24 * 60 * 60 * 1000;

export const UsageReportInputSchema = z
  .strictObject({
    groupBy: UsageGroupBySchema,
    range: z
      .strictObject({ from: TimestampSchema, to: TimestampSchema })
      .refine((r) => r.from <= r.to, { message: 'range_invalid', path: ['to'] }),
  })
  .refine((i) => i.groupBy !== 'day' || i.range.to - i.range.from <= USAGE_DAY_RANGE_MAX_MS, {
    message: 'range_too_long',
    path: ['range'],
  });

/**
 * Một dòng báo cáo (R7): `budgetTokens` = token tính budget (02 §14.2), bốn cột token thô, `costUsd` chỉ cộng lượt có
 * chi phí (`null` = không lượt nào có), `turnsWithoutCost` = số lượt provider không báo chi phí ("chưa gồm N lượt").
 */
export const UsageRowSchema = z.strictObject({
  key: z.string().max(200),
  turns: count,
  budgetTokens: count,
  input: count,
  output: count,
  cacheRead: count,
  cacheWrite: count,
  costUsd: z.number().nonnegative().nullable(),
  turnsWithoutCost: count,
});
export type UsageRow = z.infer<typeof UsageRowSchema>;

/** Phần Jev theo điểm quyết định (R7): số lần gọi, token vào, số lần theo nguồn, độ trễ p50 / p95 (`null` = chưa gọi). */
export const UsageJevPointSchema = z.strictObject({
  point: DecisionPointSchema,
  calls: count,
  inputTokens: count,
  sources: z.strictObject(Object.fromEntries(DECISION_SOURCES.map((s) => [s, count])) as Record<(typeof DECISION_SOURCES)[number], typeof count>),
  p50Ms: count.nullable(),
  p95Ms: count.nullable(),
});

/** Báo cáo usage: ≤ 500 dòng (INV-11), dòng tổng, phần Jev, cột Memory (F15 R47–R48; `*Est` là ước lượng). */
export const UsageReportSchema = z.strictObject({
  rows: z.array(UsageRowSchema).max(500),
  total: UsageRowSchema,
  jev: z.strictObject({ byPoint: z.array(UsageJevPointSchema).max(500) }),
  /** `shareOfBudgetTokens` ∈ [0, 1] so với tổng token tính budget; `null` khi tổng bằng 0. */
  memory: MemoryUsageTotalsSchema.omit({ decisionCalls: true }).extend({ shareOfBudgetTokens: z.number().min(0).max(1).nullable() }),
});
export type UsageReport = z.infer<typeof UsageReportSchema>;

// ───────────────────────── audit.verify ─────────────────────────

/**
 * Lý do gãy chuỗi (R4 + hai lý do có từ Phase 1, Q8 của plan F13: giữ đủ 7):
 * - `chain_broken`: `hash_prev` không khớp dòng trước (xoá / chèn giữa chuỗi);
 * - `hash_mismatch`: nội dung đổi mà không tính lại hash;
 * - `mac_mismatch`: tính lại hash nhưng không có khoá HMAC (AC-13-01);
 * - `unknown_key`: `key_id` không có trong keyring;
 * - `key_mismatch`: ký bằng khoá không phải khoá đang hiệu lực của chuỗi;
 * - `rotation_invalid`: `key_rotated` / `key_reset` sai bằng chứng;
 * - `anchor_mismatch`: hash ở neo khác hash trong DB.
 */
export const BREAK_REASONS = [
  'chain_broken', 'hash_mismatch', 'mac_mismatch', 'unknown_key', 'key_mismatch', 'rotation_invalid', 'anchor_mismatch',
] as const;
export const BreakReasonSchema = z.enum(BREAK_REASONS);
export type BreakReason = z.infer<typeof BreakReasonSchema>;

const eventId = z.number().int().positive();
/** Kết quả xác minh (R4): `ok` kèm số event `macUnverified`; `broken` tại `id` kèm lý do; `truncated` sau `id`. */
export const VerifyResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('ok'), count, lastId: count, macUnverified: count }),
  z.strictObject({ status: z.literal('broken'), count, brokenAt: eventId, reason: BreakReasonSchema }),
  z.strictObject({ status: z.literal('truncated'), count, lastId: count, anchorId: eventId }),
]);
export type VerifyResult = z.infer<typeof VerifyResultSchema>;

// ───────────────────────── audit.export ─────────────────────────

/** Đường dẫn tuyệt đối: Windows (`C:\…`), mạng (`\\server\share\…`) hoặc POSIX; đã tồn tại → `conflict` (Q7 của plan F13). */
export const ExportPathSchema = z
  .string()
  .min(3)
  .max(1024)
  .refine((p) => /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]+\\[^\\]+/.test(p) || p.startsWith('/'), { message: 'path_not_absolute' })
  .refine((p) => !p.includes('\0'), { message: 'path_invalid' });

export const AuditExportInputSchema = z.strictObject({
  filter: AuditFilterSchema.default({}),
  path: ExportPathSchema,
  includeTranscripts: z.boolean().default(false),
});

/** Kết quả xuất: `auditRecorded = false` khi khoá audit không ghi được nên không có event `audit_exported` (Q6). */
export const ExportResultSchema = z.strictObject({ path: ExportPathSchema, count, bytes: count, auditRecorded: z.boolean() });
export type ExportResult = z.infer<typeof ExportResultSchema>;

// ───────────────────────── data.cleanup ─────────────────────────

/** Loại dọn (R9, Q4 của plan F13): nén transcript, xoá thân transcript (tuỳ chọn), xoá file phiên SDK (F06 R17), xoá đính kèm theo session (F18 R19). */
export const CLEANUP_KINDS = ['transcript_gzip', 'transcript_purge', 'sdk_session', 'attachments'] as const;
export const CleanupKindSchema = z.enum(CLEANUP_KINDS);
export type CleanupKind = z.infer<typeof CleanupKindSchema>;

/** Xem trước "Dọn ngay" (Q3): `planId` dùng một lần, hết hạn ở `expiresAt`; mỗi loại có số mục và dung lượng. */
export const CleanupPlanSchema = z.strictObject({
  planId: IdSchema,
  expiresAt: TimestampSchema,
  kinds: z.array(z.strictObject({ kind: CleanupKindSchema, items: count, bytes: count })).max(CLEANUP_KINDS.length),
});
export type CleanupPlan = z.infer<typeof CleanupPlanSchema>;

/** Kết quả từng loại: `skipped` = mục bị bỏ (đã ghim, đang chạy, không còn file). `failed`: phần của `skipped` chưa dọn xong vì xoá lỗi, chỉ có ở `attachments`. */
export const CleanupKindResultSchema = z.strictObject({ kind: CleanupKindSchema, items: count, bytes: count, skipped: count, failed: count.optional() });
export type CleanupKindResult = z.infer<typeof CleanupKindResultSchema>;

// ───────────────────────── job nền ─────────────────────────

export const AUDIT_JOB_KINDS = ['verify', 'export', 'cleanup'] as const;
export const AUDIT_JOB_STATES = ['running', 'done', 'cancelled', 'failed'] as const;
export const AuditJobIdSchema = IdSchema;
export const JobRefSchema = z.strictObject({ jobId: AuditJobIdSchema });

/** Kết quả theo loại job: `verify` → `VerifyResult`, `export` → `ExportResult`, `cleanup` → kết quả theo loại. */
const jobResult = {
  verify: VerifyResultSchema,
  export: ExportResultSchema,
  cleanup: z.strictObject({ kinds: z.array(CleanupKindResultSchema).max(CLEANUP_KINDS.length) }),
} as const;

const jobBase = {
  type: z.literal('job'),
  jobId: AuditJobIdSchema,
  state: z.enum(AUDIT_JOB_STATES),
  progress: z.strictObject({ done: count, total: count }),
  error: z.strictObject({ code: ApiErrorCodeSchema, message: z.string().max(2000) }).optional(),
};
function jobEvent<K extends keyof typeof jobResult>(kind: K) {
  return z
    .strictObject({ ...jobBase, kind: z.literal(kind), result: jobResult[kind].optional() })
    .refine((e) => e.state !== 'done' || e.result !== undefined, { message: 'result_required', path: ['result'] })
    .refine((e) => e.state !== 'failed' || e.error !== undefined, { message: 'error_required', path: ['error'] });
}

/** Event topic `audit` (Q2): tiến độ và kết quả một job nền; `result` có khi `done`, `error` có khi `failed`. */
export const AuditJobEventSchema = z.union([jobEvent('verify'), jobEvent('export'), jobEvent('cleanup')]);
export type AuditJobEvent = z.infer<typeof AuditJobEventSchema>;

const JobStartedSchema = JobRefSchema;

export const auditQueries = {
  'audit.list': endpoint(AuditListInputSchema, pageSchema(AuditEventViewSchema, AUDIT_PAGE_MAX)),
  'usage.report': endpoint(UsageReportInputSchema, UsageReportSchema),
  'data.cleanupPreview': endpoint(EmptyInputSchema, CleanupPlanSchema),
} as const;

export const auditCommands = {
  'audit.verify': endpoint(EmptyInputSchema, JobStartedSchema),
  'audit.export': endpoint(AuditExportInputSchema, JobStartedSchema),
  'audit.cancel': endpoint(JobRefSchema, z.strictObject({ cancelled: z.boolean() })),
  'data.cleanup': endpoint(z.strictObject({ planId: IdSchema }), JobStartedSchema),
} as const;

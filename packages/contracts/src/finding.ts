// Finding do bước `check` / `review` / `policy` báo ra (02 §3.7, §10.3).
import { z } from 'zod';
import { IdSchema } from './common.ts';

export const FINDING_SEVERITIES = ['critical', 'major', 'minor', 'info'] as const;
export const FindingSeveritySchema = z.enum(FINDING_SEVERITIES);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

/** Trạng thái vòng đời (02 §10.3); `merged_into` là trạng thái cuối, `dismissed` chỉ người mở lại được (`finding.reopen`, F09 R12). */
export const FINDING_STATES = ['open', 'reopened', 'marked_resolved', 'resolved', 'dismissed', 'merged_into'] as const;
export const FindingStateSchema = z.enum(FINDING_STATES);
export type FindingState = z.infer<typeof FindingStateSchema>;

/** `source_kind` của fingerprint (02 §10.3): `check:<tên>` | `review` | `policy` | `agent:<id bước>` (bước có `fail_when`, F06 R18). */
export const FindingSourceSchema = z.union([
  z.enum(['review', 'policy']),
  z.templateLiteral(['check:', z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)]),
  z.templateLiteral(['agent:', z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)]),
]);
export type FindingSource = z.infer<typeof FindingSourceSchema>;

/** Khoá reviewer trong một bước: `<id bước>#<thứ tự>` (`reviewerKey`, F07 R5). */
export const REVIEWER_KEY = /^[a-z][a-z0-9-]{0,39}#[1-9]$/;

/**
 * Một finding. Bước `check` / `review` / `policy` báo ra trong `StepResult.findings` (không có `state`; `id` = finding
 * đang mở mà bước báo lại, như `ref` của F07 R2, hoặc vắng = finding mới, kernel tính fingerprint). Trong
 * `StepContext.feedback`: finding đã lưu, có `id`, chỉ `open` / `reopened` (không bao giờ `dismissed`, INV-18).
 * `file`, `line` được `null` (ví dụ thiếu AC, F07 R2). `reporter`: reviewer nào báo, chỉ bước `review` ghi; hai reviewer cùng
 * báo một lỗi là hai mục, lõi gộp thành một finding với hai lần báo (F07 R5). `fallback`: finding dự phòng của `fail_when`, chứa cả câu
 * trả lời vì agent không nêu lỗi nào theo khuôn (F06 R18). `sameAs`: finding này trùng với một finding khác của cùng lần chạy,
 * ghi theo khoá của finding được giữ (`id` đã lưu, hoặc fingerprint nếu là finding mới); chỉ `ctx.review.merge` đặt (T-07-18).
 */
export const FindingSchema = z.strictObject({
  id: IdSchema.optional(),
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  severity: FindingSeveritySchema,
  message: z.string().min(1).max(4000),
  source: FindingSourceSchema,
  state: z.enum(['open', 'reopened']).optional(),
  reporter: z.string().regex(REVIEWER_KEY).optional(),
  fallback: z.literal(true).optional(),
  sameAs: z.string().min(1).max(64).optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

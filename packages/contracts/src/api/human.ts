// Command phía người tham gia (F09 §6, 02 §11): quyết định approval, trả lời input dạng approval, bỏ qua / mở lại
// finding. Chỉ đăng ký ở router IPC (INV-10). `input.submit` khai ở `api/session.ts` (union hai dạng, Q-F09-2).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { ApprovalDecisionSchema, COMMENT_MAX_CHARS, MIN_REASON_CHARS } from '../human.ts';
import { FINDING_STATES, FindingSeveritySchema, FindingSourceSchema, FindingStateSchema } from '../step.ts';
import { OkOutputSchema, endpoint } from './endpoint.ts';
import { SessionOutputSchema } from './session.ts';

const comment = z.string().trim().max(COMMENT_MAX_CHARS);

/**
 * `approval.decide` (R2, R9, F08 R10): `comment` bắt buộc (không rỗng) với `request_changes` / `reject`; `override`
 * cần lý do ≥ 10 ký tự (đặt trong `comment`). Quyết định lần hai / approval không còn `pending` → lỗi `conflict`.
 */
export const ApprovalDecideInputSchema = z
  .strictObject({ approvalId: IdSchema, decision: ApprovalDecisionSchema, comment: comment.optional() })
  .superRefine((v, ctx) => {
    const len = v.comment?.length ?? 0;
    if ((v.decision === 'request_changes' || v.decision === 'reject') && len === 0) {
      ctx.addIssue({ code: 'custom', message: 'comment_required', path: ['comment'] });
    }
    if (v.decision === 'override' && len < MIN_REASON_CHARS) ctx.addIssue({ code: 'custom', message: 'reason_too_short', path: ['comment'] });
  });
export type ApprovalDecideInput = z.infer<typeof ApprovalDecideInputSchema>;

/** R12: lý do ≥ 10 ký tự (sau khi bỏ khoảng trắng đầu / cuối). */
export const FindingDismissInputSchema = z.strictObject({
  findingId: IdSchema,
  reason: z.string().trim().min(MIN_REASON_CHARS).max(COMMENT_MAX_CHARS),
});
export const FindingReopenInputSchema = z.strictObject({ findingId: IdSchema });

// ───────────────────────── session.findings (02 §11, F09 R12, F03 R13) ─────────────────────────

export const SESSION_FINDINGS_PAGE_DEFAULT = 100;
export const SESSION_FINDINGS_PAGE_MAX = 500;

/**
 * Một finding đã lưu của session (bảng `findings`, 02 §10.1, §10.3): có `id` để gọi `finding.dismiss` / `finding.reopen`.
 * `firstSeenIteration` / `lastSeenIteration` = `iteration` của `first_seen_run` / `last_seen_run`.
 * `markedProbability`: xác suất Jev khi `marked_resolved` ("marked_resolved (Jev 0.91)", F03 R13), còn lại null.
 * `note`: lý do người ghi khi `dismissed` (`resolution_note`), còn lại null. `mergedInto`: chỉ khi `merged_into`.
 * Ba trường này chỉ được có giá trị ở đúng trạng thái của mình (kiểm trong schema). `mergedInto` bắt buộc khi `merged_into`;
 * `markedProbability` / `note` có thể null ngay cả ở trạng thái của mình (không có bản ghi `decisions`, dòng cũ thiếu
 * `resolution_note`) để một dòng thiếu không làm hỏng cả trang. Vòng thấy đầu không sau vòng thấy cuối.
 */
export const FindingViewSchema = z.strictObject({
  id: IdSchema,
  severity: FindingSeveritySchema,
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  message: z.string().min(1).max(4000),
  source: FindingSourceSchema,
  state: FindingStateSchema,
  firstSeenIteration: z.number().int().positive(),
  lastSeenIteration: z.number().int().positive(),
  markedProbability: z.number().min(0).max(1).nullable(),
  note: z.string().max(COMMENT_MAX_CHARS).nullable(),
  mergedInto: IdSchema.nullable(),
  updatedAt: TimestampSchema,
}).superRefine((f, ctx) => {
  const fields = [
    ['markedProbability', f.state === 'marked_resolved', f.markedProbability !== null, false],
    ['note', f.state === 'dismissed', f.note !== null, false],
    ['mergedInto', f.state === 'merged_into', f.mergedInto !== null, true],
  ] as const;
  for (const [path, ownState, present, required] of fields) {
    if (present && !ownState) ctx.addIssue({ code: 'custom', message: 'not_allowed_for_state', path: [path] });
    if (required && ownState && !present) ctx.addIssue({ code: 'custom', message: 'required_for_state', path: [path] });
  }
  if (f.firstSeenIteration > f.lastSeenIteration) ctx.addIssue({ code: 'custom', message: 'first_after_last', path: ['firstSeenIteration'] });
});
export type FindingView = z.infer<typeof FindingViewSchema>;

/**
 * Finding của session theo thứ tự tạo (`id` tăng dần; `nextCursor` = id cuối trang). `states` vắng = mọi trạng thái;
 * có = chỉ các trạng thái đó (lọc ở tab Kiểm tra › Findings, F03 R13). Session không tồn tại → `not_found`.
 */
export const SessionFindingsInputSchema = z.strictObject({
  sessionId: IdSchema,
  states: z
    .array(FindingStateSchema)
    .min(1)
    .max(FINDING_STATES.length)
    .refine((s) => new Set(s).size === s.length, { message: 'duplicate_state' })
    .optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(SESSION_FINDINGS_PAGE_MAX, SESSION_FINDINGS_PAGE_DEFAULT),
});

export const humanQueries = {
  'session.findings': endpoint(SessionFindingsInputSchema, pageSchema(FindingViewSchema, SESSION_FINDINGS_PAGE_MAX)),
} as const;

export const humanCommands = {
  'approval.decide': endpoint(ApprovalDecideInputSchema, SessionOutputSchema),
  'finding.dismiss': endpoint(FindingDismissInputSchema, OkOutputSchema),
  'finding.reopen': endpoint(FindingReopenInputSchema, OkOutputSchema),
} as const;

// Command phía người tham gia (F09 §6, 02 §11): quyết định approval, trả lời input dạng approval, bỏ qua / mở lại
// finding. Chỉ đăng ký ở router IPC (INV-10). `input.submit` khai ở `api/session.ts` (union hai dạng, Q-F09-2).
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { ApprovalDecisionSchema, COMMENT_MAX_CHARS, MIN_REASON_CHARS } from '../human.ts';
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

export const humanCommands = {
  'approval.decide': endpoint(ApprovalDecideInputSchema, SessionOutputSchema),
  'finding.dismiss': endpoint(FindingDismissInputSchema, OkOutputSchema),
  'finding.reopen': endpoint(FindingReopenInputSchema, OkOutputSchema),
} as const;

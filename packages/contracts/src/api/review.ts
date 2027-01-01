// Query `session.reviews` (F07 §5, §6; 02 §11): các lần chạy bước `review`, để tab Kiểm tra dựng mỗi reviewer một thẻ; và bước `agent`
// có `fail_when` (F06 §5).
import { z } from 'zod';
import { CursorSchema, IdSchema, limitSchema, pageSchema, TimestampSchema } from '../common.ts';
import { FindingSeveritySchema, FindingStateSchema } from '../finding.ts';
import { REVIEW_LIMITS, REVIEWERS_MAX, ReviewStepOutputSchema } from '../review.ts';
import { JUDGE_NOTE, StepRunStateSchema } from '../session.ts';
import { StepIdSchema } from '../workflow.ts';
import { endpoint } from './endpoint.ts';

/** Trang nhỏ hơn trần chung (INV-11): một lần chạy có tới 3 reviewer × 100 finding và 1 000 dòng ngữ cảnh. */
export const SESSION_REVIEWS_PAGE_DEFAULT = 5;
export const SESSION_REVIEWS_PAGE_MAX = 20;

/**
 * Finding như reviewer này báo ở lần chạy này: `severity`, `file`, `line`, `message` là của chính lần báo, có thể khác lần báo của reviewer
 * kia hay của vòng sau. `id` và `state` là của finding trong bảng `findings`, `state` lấy lúc đọc.
 */
export const ReviewFindingViewSchema = z.strictObject({
  id: IdSchema,
  severity: FindingSeveritySchema,
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  message: z.string().min(1).max(4000),
  state: FindingStateSchema,
});
export type ReviewFindingView = z.infer<typeof ReviewFindingViewSchema>;

const output = ReviewStepOutputSchema.shape;
/** Kết quả một reviewer, theo thứ tự khai trong workflow; finding nặng đứng trước. */
export const ReviewerViewSchema = output.reviews.element.extend({ findings: z.array(ReviewFindingViewSchema).max(REVIEW_LIMITS.findings) });
export type ReviewerView = z.infer<typeof ReviewerViewSchema>;

/** Bước `agent` có `fail_when` tự chấm (F06 R18); có khi lần chạy đã xét xong điều kiện. */
export const SelfReportViewSchema = z.strictObject({
  findings: z.array(ReviewFindingViewSchema).max(REVIEW_LIMITS.findings),
  /** Câu trả lời không tách được thành từng lỗi: `findings` là một mục chứa cả câu trả lời. */
  fallback: z.boolean(),
  /** Agent báo chưa đạt nhưng người dùng đã bỏ qua mọi lỗi nên bước đạt. */
  dismissed: z.boolean(),
});
export type SelfReportView = z.infer<typeof SelfReportViewSchema>;

/** Một lần chạy bước `review`, hoặc bước `agent` có `fail_when` (`output` luôn null, kết quả ở `self`). `output` null: chưa xong, hoặc dừng trước khi có kết quả; vì sao thì xem `reason`. */
export const ReviewRunViewSchema = z.strictObject({
  stepRunId: IdSchema,
  stepId: StepIdSchema,
  attempt: z.number().int().positive(),
  /** Vòng của session, cùng số với `firstSeenIteration` ở `session.findings`. */
  iteration: z.number().int().positive(),
  state: StepRunStateSchema,
  reason: z.string().max(200).nullable(),
  startedAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
  output: z.strictObject({
    checkedSha: output.checkedSha,
    verdict: output.verdict,
    reviewers: z.array(ReviewerViewSchema).max(REVIEWERS_MAX),
    context: output.context,
    unseen: output.unseen,
  }).nullable(),
  self: SelfReportViewSchema.optional(),
  ...JUDGE_NOTE,
});
export type ReviewRunView = z.infer<typeof ReviewRunViewSchema>;

/** Mới nhất trước; `stepRunId` = chỉ lần chạy đó. Session không tồn tại → `not_found`. */
export const SessionReviewsInputSchema = z.strictObject({
  sessionId: IdSchema,
  stepRunId: IdSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(SESSION_REVIEWS_PAGE_MAX, SESSION_REVIEWS_PAGE_DEFAULT),
});

export const reviewQueries = {
  'session.reviews': endpoint(SessionReviewsInputSchema, pageSchema(ReviewRunViewSchema, SESSION_REVIEWS_PAGE_MAX)),
} as const;

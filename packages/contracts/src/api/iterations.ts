// Query `session.iterations` (F03 R12, AC-03-10; 02 §2.3, §11): mỗi vòng của session một mục, cho công tắc "Theo vòng" ở dải bước.
import { z } from 'zod';
import { CursorSchema, IdSchema, limitSchema, pageSchema } from '../common.ts';
import { FindingSeveritySchema, FindingStateSchema } from '../finding.ts';
import { COMMENT_MAX_CHARS } from '../human.ts';
import { StepRunStateSchema } from '../session.ts';
import { StepIdSchema } from '../workflow.ts';
import { endpoint } from './endpoint.ts';
import { SESSION_STEPS_MAX } from './session-run.ts';
import { CommitShaSchema } from './trust.ts';

export const SESSION_ITERATIONS_PAGE_DEFAULT = 10;
export const SESSION_ITERATIONS_PAGE_MAX = 20;
/** Trần số finding mỗi vòng, bằng trần ghi `step_run_feedback`; lời dài hơn thì cắt, bản đủ ở `session.findings`. */
export const ITERATION_FEEDBACK_MAX = 100;
export const ITERATION_MESSAGE_MAX = 300;

const count = z.number().int().nonnegative();

/** Finding đã đưa cho agent ở đầu vòng (`step_run_feedback`). `state` là trạng thái lúc đọc. */
export const IterationFeedbackSchema = z.strictObject({
  id: IdSchema,
  severity: FindingSeveritySchema,
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().positive().nullable(),
  message: z.string().min(1).max(ITERATION_MESSAGE_MAX),
  state: FindingStateSchema,
});
export type IterationFeedback = z.infer<typeof IterationFeedbackSchema>;

export const SessionIterationSchema = z.strictObject({
  /** Cùng số với `firstSeenIteration` ở `session.findings`. */
  iteration: z.number().int().positive(),
  /** Vì sao mở vòng: bước `stepId` trượt, hoặc người yêu cầu sửa ở bước đó (`comment` là lời họ ghi). Null ở vòng đầu. */
  opened: z.strictObject({ by: z.enum(['goto', 'request_changes']), stepId: StepIdSchema, comment: z.string().max(COMMENT_MAX_CHARS).nullable() }).nullable(),
  /** Bước đã chạy trong vòng, theo thứ tự snapshot, mỗi bước lấy lần chạy cuối của vòng đó. */
  steps: z.array(z.strictObject({ stepId: StepIdSchema, stepRunId: IdSchema, state: StepRunStateSchema })).max(SESSION_STEPS_MAX),
  feedback: z.array(IterationFeedbackSchema).max(ITERATION_FEEDBACK_MAX),
  /** `head_before` đầu tiên và `head_after` cuối cùng của vòng, dùng cho `session.diff`. Null khi vòng chưa có commit mới. */
  commits: z.strictObject({ from: CommitShaSchema, to: CommitShaSchema }).nullable(),
  /** Mọi bước kiểm đã bắt đầu trong vòng (`check`, `review`, bước có `fail_when`; ít nhất một) đều có một lần chạy xong. Hết giờ, mất mạng, lỗi môi trường là chưa xong. */
  checked: z.boolean(),
  /**
   * Lúc vòng kết thúc (vòng mới nhất: lúc đọc); việc xảy ra về sau không đổi số của vòng cũ. `found`: thấy lần đầu ở vòng này. `resolved`,
   * `dismissed`: đóng, hay người dùng bỏ qua, trong vòng này. `open`: còn mở, kể cả cái mang từ vòng trước; `reopened`: trong vòng này đã mở lại.
   * Finding đã gộp vào cái khác không tính.
   */
  findings: z.strictObject({ found: count, resolved: count, reopened: count, open: count, dismissed: count }),
});
export type SessionIteration = z.infer<typeof SessionIterationSchema>;

/** Vòng mới nhất trước. Session không tồn tại → `not_found`. */
export const SessionIterationsInputSchema = z.strictObject({
  sessionId: IdSchema,
  cursor: CursorSchema.regex(/^[1-9]\d{0,8}$/).optional(),
  limit: limitSchema(SESSION_ITERATIONS_PAGE_MAX, SESSION_ITERATIONS_PAGE_DEFAULT),
});

export const iterationQueries = {
  'session.iterations': endpoint(SessionIterationsInputSchema, pageSchema(SessionIterationSchema, SESSION_ITERATIONS_PAGE_MAX)),
} as const;

// Lệnh, query và topic của góp ý trên PR (F10 R11–R14, 02 §11; T-10-34). Chỉ màn hình gọi được (INV-10).
import { z } from 'zod';
import { PrUrlInputSchema } from '../board/card.ts';
import { IdSchema, TimestampSchema } from '../common.ts';
import {
  PR_FEEDBACK_KINDS, PR_FEEDBACK_LIMITS, PR_READ_ERRORS, PR_STATES, PrFeedbackEntrySchema, PrFeedbackItemSchema, PrFeedbackTargetSchema, PrForeignCommitsSchema,
  PrReadingSchema,
} from '../pr-feedback.ts';
import { MAX_REQUEST_CHARS } from '../workflow.ts';
import { PR_PUSH_BLOCKS } from '../workspace.ts';
import { ProjectRefSchema, SessionRefSchema, endpoint } from './endpoint.ts';
import { SessionForkOutputSchema } from './session.ts';
import { CommitShaSchema } from './trust.ts';

const count = z.number().int().nonnegative();
const maxItems = PR_FEEDBACK_LIMITS.perKind * PR_FEEDBACK_KINDS.length;

/** `reason` của lệnh `pr.feedback.*` (02 §13), đều đi với `conflict`. `fix_running` kèm session đang sửa ở `pr.feedback`. */
export const PR_FEEDBACK_ERROR_REASONS = [
  'feedback_changed', 'stopped_all', 'fix_running', 'pr_not_open', 'pr_not_own_branch', 'pr_history_rewritten', 'pr_config_changed', 'pr_commit_missing', 'pr_unreadable',
  'card_in_review',
] as const;

export const PrFeedbackViewSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  /** Session đẩy gần nhất lên PR; khác session đang hỏi thì màn đó chỉ có link sang (F03 R1e). */
  latestSessionId: IdSchema,
  /** Yêu cầu của session gốc, để màn chọn soạn đúng chữ agent sẽ nhận (`prFeedbackRequest`). */
  request: z.string().max(MAX_REQUEST_CHARS),
  /** Bản đọc được gần nhất; null = chưa đọc được lần nào. */
  reading: PrReadingSchema.omit({ items: true }).nullable(),
  entries: z.array(PrFeedbackEntrySchema).max(maxItems),
  readAt: TimestampSchema.nullable(),
  /** Lý do lần đọc gần nhất không được; bản cũ vẫn giữ. */
  error: z.enum(PR_READ_ERRORS).nullable(),
  /** null = commit cuối là commit app đẩy, hoặc chưa biết. */
  foreign: PrForeignCommitsSchema.nullable(),
  target: PrFeedbackTargetSchema,
  /** Session đang sửa theo góp ý, chưa kết thúc. */
  runningSessionId: IdSchema.nullable(),
  /** Số vòng đã giao trên PR này. */
  rounds: count,
});
export type PrFeedbackView = z.infer<typeof PrFeedbackViewSchema>;

/** Mã trong tên khung của `prFeedbackRequest`: màn chọn sinh mới cho mỗi lần giao bằng bộ sinh ngẫu nhiên an toàn (64 bit). */
export const PrFrameIdSchema = z.string().regex(/^[0-9a-f]{16}$/);

/** Góp ý chọn gửi kèm bản đã xem; `headSha` là commit cuối đã hiện, null khi chưa đọc được PR (R15). Khác bản hiện có → `feedback_changed`. */
export const PrFeedbackStartInputSchema = z
  .strictObject({
    sessionId: IdSchema,
    headSha: CommitShaSchema.nullable(),
    items: z.array(z.strictObject({ id: PrFeedbackItemSchema.shape.id, contentHash: PrFeedbackItemSchema.shape.contentHash })).max(maxItems),
    note: z.string().max(PR_FEEDBACK_LIMITS.given).optional(),
    /** Mã khung của chữ người dùng đã xem, để engine soạn ra đúng chữ đó. */
    frameId: PrFrameIdSchema,
    /** Người dùng chọn "Mở PR mới". */
    newPr: z.literal(true).optional(),
  })
  .refine((i) => new Set(i.items.map((x) => x.id)).size === i.items.length, { message: 'duplicate_item', path: ['items'] })
  .refine((i) => i.items.length > 0 || (i.note ?? '').trim() !== '', { message: 'empty', path: ['items'] })
  .refine((i) => i.headSha !== null || (i.items.length === 0 && i.newPr === true), { message: 'unread_needs_new_pr', path: ['headSha'] });

export const PrFeedbackSummaryRowSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  latestSessionId: IdSchema,
  state: z.enum(PR_STATES).nullable(),
  /** Theo `isNewFeedback`. */
  newCount: count,
  approved: count,
  changesRequested: count,
  runningSessionId: IdSchema.nullable(),
});

/** "Sao chép tóm tắt" của một lần sửa (R16). `answer` đã che secret; dài hơn trần thì cắt phần đầu, vì danh sách theo mã nằm ở cuối. */
export const PR_FIX_ANSWER_MAX = 60_000;
export const PrFixSummarySchema = z.strictObject({
  answer: z.string().min(1).max(PR_FIX_ANSWER_MAX),
  /** Phần đầu của câu trả lời đã bị cắt vì dài quá trần; màn hình báo cho người chép biết. */
  cut: z.boolean(),
  /** Commit app đã đẩy; null = lần sửa không đẩy gì lên. */
  commit: CommitShaSchema.nullable(),
});
export type PrFixSummary = z.infer<typeof PrFixSummarySchema>;

/** Session sửa đang dừng vì không đẩy tiếp được vào `prUrl` (R8b): màn hình hiện lý do và nút "Mở PR mới" (`session.resume` với `newPr`). */
export const PrPushBlockedSchema = z.strictObject({ prUrl: PrUrlInputSchema, reason: z.enum(PR_PUSH_BLOCKS) });
export type PrPushBlocked = z.infer<typeof PrPushBlockedSchema>;

export const prFeedbackCommands = {
  /** Đọc lại PR ngay; lỗi mạng hay đăng nhập nằm ở `error`, không ném. */
  'pr.feedback.refresh': endpoint(SessionRefSchema, PrFeedbackViewSchema),
  /** Yêu cầu gốc được giữ nên đính kèm của nó đi theo (F18 R20). */
  'pr.feedback.start': endpoint(PrFeedbackStartInputSchema, SessionForkOutputSchema),
} as const;

export const prFeedbackQueries = {
  /** null = session không có PR do máy này tạo. Không gọi mạng. */
  'pr.feedback': endpoint(SessionRefSchema, PrFeedbackViewSchema.nullable()),
  /** null = không phải session sửa theo góp ý, chưa xong, hoặc agent không trả lời gì. */
  'pr.fixSummary': endpoint(SessionRefSchema, PrFixSummarySchema.nullable()),
  /** null = session không dừng vì lý do này, hoặc đã chạy tiếp. Đọc từ dữ liệu đã lưu, không gọi mạng. */
  'pr.pushBlocked': endpoint(SessionRefSchema, PrPushBlockedSchema.nullable()),
  /** Mỗi PR một dòng, cho thẻ ở Bảng việc; mới đổi trước. */
  'pr.feedbackSummary': endpoint(ProjectRefSchema, z.strictObject({ items: z.array(PrFeedbackSummaryRowSchema).max(500) })),
} as const;

/** Topic `pr` (phải đăng ký): PR vừa có bản đọc mới hoặc đổi session đang sửa. Không mang chữ của góp ý. */
export const PrTopicEventSchema = z.strictObject({ type: z.literal('pr_feedback'), prUrl: PrUrlInputSchema, projectId: IdSchema, sessionId: IdSchema });
export type PrTopicEvent = z.infer<typeof PrTopicEventSchema>;

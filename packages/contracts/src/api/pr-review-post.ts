// Query và lệnh đăng nhận xét của AI lên PR (F10 R21–R23, 02 §11; T-10-63). Chỉ màn hình gọi được (INV-10): không bước workflow,
// output của agent hay lịch nào có đường tới `pr.review.post`.
import { z } from 'zod';
import { PrUrlInputSchema } from '../board/card.ts';
import { IdSchema } from '../common.ts';
import { PR_STATES } from '../pr-feedback.ts';
import { PR_REVIEW_POST_LIMITS, PrDiffLinesSchema, PrReviewDraftItemSchema } from '../pr-review-post.ts';
import { SessionRefSchema, endpoint } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

/** Trạng thái của một lần đăng (`pr_review_posts`). `unknown`: đã gửi mà chưa biết GitHub nhận hay chưa (R23). */
export const PR_REVIEW_POST_STATES = ['sending', 'posted', 'unknown', 'failed'] as const;

/**
 * `reason` của `pr.review.post` (02 §13), đi với `conflict` trừ `over_limits` (`validation_failed`). `preview_changed`: chữ engine soạn
 * khác bản đã xem. `new_commits`: PR có commit mới mà `allowPrHead` không phải commit cuối đang có. `unconfirmed`: chưa chắc đã đăng, vì lần này gửi mà không
 * biết GitHub nhận hay chưa, hoặc chưa xác minh được lần trước nên chưa gửi; bấm lại thì app tìm mã trên PR trước. `rejected`: GitHub từ chối, không đăng gì.
 */
export const PR_REVIEW_POST_REASONS = ['not_from_pr', 'session_running', 'over_limits', 'preview_changed', 'new_commits', 'pr_not_open', 'pr_unreadable', 'unconfirmed', 'rejected'] as const;

export const PrReviewDraftSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  number: z.number().int().positive(),
  /** Commit đã review (R18): nhận xét gắn vào đúng commit này. */
  headSha: CommitShaSchema,
  /** Tài khoản `gh` sẽ đứng tên; null = chưa đọc được, chưa đăng được. */
  account: z.string().min(1).max(100).nullable(),
  /** Mã của lần bấm sắp tới, đã có trong bản xem trước (R21, R23). */
  postId: IdSchema,
  items: z.array(PrReviewDraftItemSchema).max(1000),
  /** null = máy này không còn commit của PR nên không biết dòng nào gắn được: mọi nhận xét vào phần chung, và màn hình ghi rõ lý do đó. */
  diff: PrDiffLinesSchema.nullable(),
  /** null = chưa đọc được PR. */
  state: z.enum(PR_STATES).nullable(),
  /** Số commit mới từ lúc review; null = chưa đọc được. */
  newCommits: z.number().int().nonnegative().nullable(),
  /** Commit cuối đang có trên PR; null = chưa đọc được. */
  prHead: CommitShaSchema.nullable(),
  /** Lần đăng gần nhất của session này, nếu có. */
  last: z.strictObject({ state: z.enum(PR_REVIEW_POST_STATES), reviewUrl: z.string().url().max(2048).nullable() }).nullable(),
});
export type PrReviewDraft = z.infer<typeof PrReviewDraftSchema>;

/** Trần ở đây chỉ chặn dữ liệu rác; trần của R21 do `prReviewPostProblems` kiểm để nêu được mục vượt. */
export const PrReviewPostInputSchema = z.strictObject({
  sessionId: IdSchema,
  /** Nhận xét đã chọn, theo thứ tự hiện; `text` là chữ sau khi người dùng sửa. */
  items: z.array(z.strictObject({ id: IdSchema, text: z.string().max(PR_REVIEW_POST_LIMITS.totalChars) })).min(1).max(1000)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, { message: 'duplicate_item' }),
  summary: z.string().max(PR_REVIEW_POST_LIMITS.totalChars),
  postId: IdSchema,
  previewHash: z.string().regex(/^[0-9a-f]{64}$/),
  /** Commit cuối của PR mà người dùng đã đồng ý đăng dù nó có sau lúc review (R23); PR đổi tiếp sau đó thì phải hỏi lại. */
  allowPrHead: CommitShaSchema.optional(),
});
export type PrReviewPostInput = z.infer<typeof PrReviewPostInputSchema>;

/** `found`: lần trước đã đăng thật, app tìm thấy mã trên PR nên không gửi lại (AC-10-58). */
export const PrReviewPostOutputSchema = z.strictObject({ result: z.enum(['posted', 'found']), reviewUrl: z.string().url().max(2048), count: z.number().int().positive() });

export const prReviewPostQueries = { 'pr.review.draft': endpoint(SessionRefSchema, PrReviewDraftSchema) } as const;
export const prReviewPostCommands = { 'pr.review.post': endpoint(PrReviewPostInputSchema, PrReviewPostOutputSchema) } as const;

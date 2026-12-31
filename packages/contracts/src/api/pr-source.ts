// Query của việc bắt đầu session từ một PR (F10 R17–R20, 02 §11; T-10-55). Chỉ màn hình gọi được (INV-10); mỗi lần gọi là một lần đọc GitHub.
import { z } from 'zod';
import { PrUrlInputSchema } from '../board/card.ts';
import { IdSchema } from '../common.ts';
import { PR_READ_ERRORS } from '../pr-feedback.ts';
import { PR_SOURCE_LIMITS, PrOpenItemSchema, PrSourceExcludedSchema, PrSourceSchema } from '../pr-source.ts';
import { ProjectRefSchema, endpoint } from './endpoint.ts';
import { CommitShaSchema } from './trust.ts';

/** `other_repo`: link không thuộc đúng repo của `origin`; `pr_not_open`: đã đóng hoặc đã gộp. */
export const PR_SOURCE_ERRORS = [...PR_READ_ERRORS, 'other_repo', 'pr_not_open'] as const;
export type PrSourceError = (typeof PR_SOURCE_ERRORS)[number];

/** `reason` của `conflict` khi `session.create` có `fromPr` (02 §13): PR đã đổi so với bản đang xem. */
export const PR_SOURCE_CHANGED = ['pr_head_moved', 'pr_content_changed'] as const;

const failed = z.strictObject({ ok: z.literal(false), error: z.enum(PR_SOURCE_ERRORS) });
const contentHash = z.string().regex(/^[0-9a-f]{64}$/);

export const PrOpenListSchema = z.discriminatedUnion('ok', [
  /** Mới cập nhật trước; `more`: còn PR đang mở ngoài danh sách, chọn bằng cách dán link. */
  z.strictObject({ ok: z.literal(true), items: z.array(PrOpenItemSchema).max(PR_SOURCE_LIMITS.open), more: z.boolean() }),
  failed,
]);
export type PrOpenList = z.infer<typeof PrOpenListSchema>;

export const PrSourceViewSchema = z.discriminatedUnion('ok', [z.strictObject({ ok: z.literal(true), source: PrSourceSchema, contentHash }), failed]);
export type PrSourceView = z.infer<typeof PrSourceViewSchema>;

/** PR người dùng đã xem, ở `session.create`. Engine tự đọc lại và tự soạn chữ: ở đây không có chữ nào của PR. */
export const FromPrInputSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  headSha: CommitShaSchema,
  contentHash,
  excluded: PrSourceExcludedSchema,
  cardId: IdSchema.optional(),
  /** Người dùng đã đồng ý chạy bước `check` trên code của PR (R20). */
  allowChecks: z.literal(true).optional(),
});
export type FromPrInput = z.infer<typeof FromPrInputSchema>;

export const prSourceQueries = {
  'pr.open': endpoint(ProjectRefSchema, PrOpenListSchema),
  'pr.source': endpoint(z.strictObject({ projectId: IdSchema, prUrl: PrUrlInputSchema, cardId: IdSchema.optional() }), PrSourceViewSchema),
} as const;

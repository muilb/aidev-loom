// Góp ý trên PR GitHub (F10 R8b, R11–R13, ADR-030; T-10-34): dữ liệu một lần đọc PR, và nơi phần sửa sẽ được đẩy lên. Bộ đọc
// (`adapters/git`), kho (`service-pr-feedback`) và màn hình dùng chung. Mọi chữ đã qua bộ che secret trước khi vào đây (INV-12).
import { z } from 'zod';
import { PrUrlInputSchema } from './board/card.ts';
import { IdSchema, TimestampSchema } from './common.ts';
import { CommitShaSchema } from './api/trust.ts';

export const PR_FEEDBACK_LIMITS = {
  /** Mục mới nhất đọc cho mỗi loại (R11). */
  perKind: 100,
  /** Ký tự mỗi góp ý và phần ghi thêm khi giao (R14); dài hơn vẫn hiện, không giao được. */
  given: 4000,
  /** GitHub nhận tối đa 65 536 ký tự; chừa chỗ cho phần chữ thay secret. */
  body: 70_000,
  diffHunk: 8000,
  /** File của commit không do app đẩy (R8b); file phải xem kỹ luôn có mặt nên trần của danh sách rộng hơn. */
  foreignFiles: 300,
  maxFlaggedFiles: 3000,
  /** Từ vòng sửa thứ 4 thì nhắc trao đổi trực tiếp hoặc chia việc (R14). */
  roundsBeforeHint: 3,
} as const;

const count = z.number().int().nonnegative();
const repoPath = z.string().min(1).max(4096);
/** Tên tài khoản hoặc tên người viết commit; tài khoản đã xoá thì bộ đọc ghi `ghost` như GitHub. */
const personName = z.string().min(1).max(200);

/** `review`: lời của cả lần review; `comment`: bình luận chung; `line`: góp ý theo dòng. */
export const PR_FEEDBACK_KINDS = ['review', 'comment', 'line'] as const;
export const PR_REVIEW_STATES = ['approved', 'changes_requested', 'commented', 'dismissed'] as const;

export const PrFeedbackItemSchema = z
  .strictObject({
    /** Mã của GitHub, không đổi khi góp ý bị sửa. */
    id: z.string().min(1).max(200),
    /** SHA-256 của `prFeedbackHashInput`: khác đi là góp ý đã bị sửa. */
    contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    kind: z.enum(PR_FEEDBACK_KINDS),
    author: personName,
    bot: z.boolean(),
    /** Thuộc bản review do app đăng (R24): nhãn "AI", không chọn sẵn. Vắng = không phải, hoặc bản đọc lưu trước khi có trường này. */
    ai: z.literal(true).optional(),
    /** Của chính chủ PR (người và agent có thể dùng chung tài khoản). */
    prAuthor: z.boolean(),
    body: z.string().min(1).max(PR_FEEDBACK_LIMITS.body),
    createdAt: TimestampSchema,
    url: PrUrlInputSchema,
    /** Chỉ `review`; `dismissed` = đã rút. */
    reviewState: z.enum(PR_REVIEW_STATES).optional(),
    /** Đã đánh dấu xong trên GitHub. */
    resolved: z.boolean(),
    /** Chỉ `line`. `line` vắng = GitHub không còn biết dòng nào. */
    at: z
      .strictObject({
        path: repoPath,
        line: z.number().int().positive().optional(),
        /** Đoạn code GitHub gắn kèm; chỉ để xem, không vào yêu cầu. */
        diffHunk: z.string().max(PR_FEEDBACK_LIMITS.diffHunk),
        /** Đoạn code đã đổi từ lúc góp ý. */
        outdated: z.boolean(),
        /** Các góp ý cùng một chuỗi trao đổi. */
        threadId: z.string().min(1).max(200),
      })
      .optional(),
  })
  .refine((i) => (i.kind === 'line') === (i.at !== undefined), { message: 'at_iff_line', path: ['at'] })
  .refine((i) => (i.kind === 'review') === (i.reviewState !== undefined), { message: 'state_iff_review', path: ['reviewState'] });
export type PrFeedbackItem = z.infer<typeof PrFeedbackItemSchema>;

/** Chuỗi để băm một góp ý; bên gọi băm SHA-256 trên UTF-8. Tính trên chữ đã che secret, là chữ người dùng thấy. */
export const prFeedbackHashInput = (i: Pick<PrFeedbackItem, 'body' | 'at'>): string => JSON.stringify(['aidev-pr-feedback', 1, i.body, i.at?.path ?? null]);

export const PR_STATES = ['open', 'merged', 'closed'] as const;
/** Kết quả một lần đọc PR (R11). `items` cũ trước, mới sau; bình luận rỗng và mô tả PR không có ở đây. */
export const PrReadingSchema = z.strictObject({
  state: z.enum(PR_STATES),
  /** Branch và commit cuối trên remote. */
  branch: z.string().min(1).max(255),
  headSha: CommitShaSchema,
  /** Branch nằm ở repo khác (fork). */
  fork: z.boolean(),
  changedAt: TimestampSchema,
  /** Theo review mới nhất của từng người (R13). */
  approved: count,
  changesRequested: count,
  items: z.array(PrFeedbackItemSchema).max(PR_FEEDBACK_LIMITS.perKind * PR_FEEDBACK_KINDS.length),
  /** Còn góp ý cũ hơn chưa đọc. */
  hasOlder: z.boolean(),
  /** Số góp ý bị bỏ qua vì app không đọc được; màn hình báo số này kèm link sang PR. Vắng = bản đọc lưu trước khi có trường này. */
  skipped: count.optional(),
});
export type PrReading = z.infer<typeof PrReadingSchema>;

/** Commit có trên PR mà app không đẩy và base cũng không có (R8b). */
export const PrForeignCommitsSchema = z.strictObject({
  count: z.number().int().positive(),
  authors: z.array(z.strictObject({ name: personName, bot: z.boolean() })).min(1).max(100),
  /** `flagged`: khai báo gói, script hoặc `.github/`, cần xem kỹ vì bước kiểm tra sẽ chạy chúng. */
  files: z.array(z.strictObject({ path: repoPath, flagged: z.boolean() })).max(PR_FEEDBACK_LIMITS.maxFlaggedFiles),
  /** Số file chưa liệt kê. */
  moreFiles: count,
});
export type PrForeignCommits = z.infer<typeof PrForeignCommitsSchema>;

/** Vì sao lần đọc gần nhất không được. `gh_missing`, `host_unsupported`: thử lại cũng không đọc được (R15). */
export const PR_READ_ERRORS = ['gh_missing', 'host_unsupported', 'not_logged_in', 'no_access', 'offline', 'rate_limited', 'failed'] as const;
export type PrReadError = (typeof PR_READ_ERRORS)[number];

/** Điều kiện thiếu nên phải mở PR mới (R8b). `pr_config_changed`: commit của người khác chạm `.aidev/`. */
export const PR_NEW_REASONS = ['pr_not_open', 'pr_not_own_branch', 'pr_history_rewritten', 'pr_config_changed', 'pr_commit_missing', 'gh_missing', 'host_unsupported'] as const;
/** Chưa giao được. Chỉ `card_in_review` do phải mở PR mới: thẻ đang "Chờ review", phải dùng "Cần sửa" trên thẻ (R14). */
export const PrFeedbackBlockSchema = z.discriminatedUnion('reason', [
  z.strictObject({ reason: z.literal('pr_unreadable') }),
  z.strictObject({ reason: z.literal('fix_running'), sessionId: IdSchema }),
  z.strictObject({ reason: z.literal('card_in_review'), cardId: IdSchema }),
]);

/** Nơi phần sửa được đẩy lên nếu giao bây giờ. */
export const PrFeedbackTargetSchema = z.strictObject({
  /** null = sửa tiếp trong PR này được; có lý do = chỉ mở được PR mới. */
  newPrReason: z.enum(PR_NEW_REASONS).nullable(),
  /** Chặn khi sửa tiếp trong PR này, và khi chọn "Mở PR mới"; null = giao được. */
  blockContinue: PrFeedbackBlockSchema.nullable(),
  blockNewPr: PrFeedbackBlockSchema.nullable(),
});
export type PrFeedbackTarget = z.infer<typeof PrFeedbackTargetSchema>;

/** Lần giao gần nhất của một góp ý; `changed`: đã bị sửa trên GitHub từ lúc giao. */
export const PrFeedbackGivenSchema = z.strictObject({ sessionId: IdSchema, changed: z.boolean() });
export const PrFeedbackEntrySchema = z.strictObject({ item: PrFeedbackItemSchema, given: PrFeedbackGivenSchema.nullable() });
export type PrFeedbackEntry = z.infer<typeof PrFeedbackEntrySchema>;

/**
 * Góp ý mới (con số ở header và trên thẻ; R13, R24): của người viết, không phải của bot hay do AI đăng, chưa giao hoặc bị sửa sau khi giao, chưa đánh dấu xong, review
 * chưa rút. Màn chọn chọn sẵn các mục này, trừ mục đã giao và mục có ký tự không nhìn thấy.
 */
export const isNewFeedback = ({ item, given }: PrFeedbackEntry): boolean => !item.bot && !item.ai && (given === null || given.changed) && !item.resolved && item.reviewState !== 'dismissed';

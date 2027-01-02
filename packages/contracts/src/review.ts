// Bước `review` (F07 §4, §6; ADR-003): schema `with`, kết quả một reviewer trả về, output của bước và cổng `ctx.review`.
import { z } from 'zod';
import { type AgentRole, RoleAssignmentSchema } from './agent.ts';
import type { AbortSignalLike } from './common.ts';
import { agentRefFromYaml, YamlAgentRefSchema } from './roles.ts';
import { type Finding, FINDING_SEVERITIES, FindingSeveritySchema, REVIEWER_KEY } from './finding.ts';
import { StepMemorySchema } from './workflow.ts';
import { isInsidePath } from './workflow-refs.ts';

/** Số reviewer tối đa trong một bước (Q-F07-5, Owner chốt 2026-12-30). */
export const REVIEWERS_MAX = 3;
/** Trần ký tự đưa vào prompt của một reviewer: diff cả session, diff vòng này, nội dung `context` (F07 R1, R1b). */
export const REVIEW_LIMITS = { diff: 200_000, roundDiff: 60_000, context: 60_000, findings: 100, unseenFiles: 100 } as const;

const ROLE_BASE = 'reviewer' satisfies AgentRole;
const agentRef = YamlAgentRefSchema.transform(agentRefFromYaml);

/** Một reviewer. Vắng `role` = vai trò gốc `reviewer`; vắng `agent` = chuỗi của vai trò. */
export const ReviewerSpecSchema = z.strictObject({
  role: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).default(ROLE_BASE),
  /** Một mục hoặc chuỗi ưu tiên; `codex` = model mặc định của provider, như `.aidev/roles.yaml`. */
  agent: z.union([agentRef.transform((ref) => [ref]), z.array(agentRef).min(1).max(10)]).optional(),
});
export type ReviewerSpec = z.infer<typeof ReviewerSpecSchema>;

const InsidePathSchema = z.string().min(1).max(260).refine(isInsidePath, { message: 'path_outside_repo' });

/**
 * Ngữ cảnh để đối chiếu (R1b): chữ, hoặc file / mẫu đường dẫn tính từ gốc repo. `text` không đặt trần hay cấm rỗng ở đây vì bước
 * đọc lại config sau khi thay template; trần của cả phần này là `REVIEW_LIMITS.context`.
 */
export const ReviewContextSchema = z.union([
  z.strictObject({ text: z.string() }),
  z.strictObject({ files: z.array(InsidePathSchema).min(1).max(50) }),
]);
export type ReviewContext = z.infer<typeof ReviewContextSchema>;

const limit = z.number().int().nonnegative().max(1000);
/** Số finding còn mở được phép ở mỗi mức; vượt thì bước trượt. Mức không khai thì không giới hạn. */
export const ReviewThresholdSchema = z.strictObject({
  max_critical: limit.default(0), max_major: limit.default(0), max_minor: limit.optional(), max_info: limit.optional(),
});
export type ReviewThreshold = z.infer<typeof ReviewThresholdSchema>;

/** `with` của bước `review` (F07 §4). */
export const ReviewStepWithSchema = z.strictObject({
  reviewers: z.array(ReviewerSpecSchema).min(1).max(REVIEWERS_MAX).default([{ role: ROLE_BASE }]),
  /** `true`: các reviewer chạy cùng lúc (R5), vẫn theo hàng lượt của provider; kết quả gộp như khi chạy lần lượt. */
  parallel: z.boolean().default(false),
  diversity: RoleAssignmentSchema.shape.diversity.unwrap().default('model'),
  context: z.array(ReviewContextSchema).max(20).default([]),
  /** File tiêu chí đi kèm prompt, tính từ thư mục workflow như `prompt_file`. */
  criteria_file: InsidePathSchema.optional(),
  memory: StepMemorySchema.optional(),
  /** Kèm quy tắc của nhóm (`CLAUDE.md` ở `origin/<branch base>`) cho mọi reviewer, như bước `agent` (R1d). */
  project_instructions: z.boolean().optional(),
  threshold: ReviewThresholdSchema.default({ max_critical: 0, max_major: 0 }),
});
export type ReviewStepWith = z.infer<typeof ReviewStepWithSchema>;

/** Khoá của một reviewer trong bước, `index` từ 0. Dùng cho agent trong snapshot, lần báo finding và output. */
export const reviewerKey = (stepId: string, index: number): string => `${stepId}#${index + 1}`;

// ───────────────────────── Reviewer trả về (R2, ADR-003) ─────────────────────────

export const REVIEW_VERDICTS = ['pass', 'fail'] as const;
export const ReviewVerdictSchema = z.enum(REVIEW_VERDICTS);
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

/** `ref` sai không làm hỏng cả kết quả (R2: bỏ `ref`), nên ở đây chỉ là chuỗi. */
const ReviewerFindingSchema = z.strictObject({
  ref: z.string().max(100).nullable(),
  file: z.string().min(1).max(1024).nullable(),
  line: z.number().int().min(1).nullable(),
  severity: FindingSeveritySchema,
  message: z.string().min(1).max(4000),
});
export const ReviewerReplySchema = z.strictObject({ verdict: ReviewVerdictSchema, findings: z.array(ReviewerFindingSchema).max(REVIEW_LIMITS.findings) });
export type ReviewerReply = z.infer<typeof ReviewerReplySchema>;

/** Cùng nội dung với `ReviewerReplySchema`, viết theo tập con strict để gửi provider (02 §3.8 quy tắc 9). */
export const REVIEWER_REPLY_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'findings'],
  properties: {
    verdict: { type: 'string', enum: REVIEW_VERDICTS },
    findings: {
      type: 'array',
      maxItems: REVIEW_LIMITS.findings,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['ref', 'file', 'line', 'severity', 'message'],
        properties: {
          ref: { type: ['string', 'null'], maxLength: 100, description: 'Id of an open finding you are reporting again, otherwise null' },
          file: { type: ['string', 'null'], minLength: 1, maxLength: 1024, description: 'Path from the repository root, or null when no file applies' },
          line: { type: ['integer', 'null'], minimum: 1 },
          severity: { type: 'string', enum: FINDING_SEVERITIES },
          message: { type: 'string', minLength: 1, maxLength: 4000 },
        },
      },
    },
  },
} as const;

// ───────────────────────── Output của bước (§6) ─────────────────────────

/**
 * Thay đổi không vừa chỗ trong prompt: `count` trên `total` file đổi chưa đưa trọn cho reviewer, `files` là tên của các file đầu. Reviewer có
 * thể tự mở đọc thêm, nên đây là phần **có thể** chưa xem. File nhạy cảm và file nhị phân vốn không đưa nội dung thì không tính vào `count`.
 */
export const ReviewUnseenSchema = z.strictObject({
  count: z.number().int().positive(),
  total: z.number().int().positive(),
  files: z.array(z.string().min(1).max(1024)).max(REVIEW_LIMITS.unseenFiles),
}).refine((u) => u.files.length <= u.count && u.count <= u.total, 'files ≤ count ≤ total');
export type ReviewUnseen = z.infer<typeof ReviewUnseenSchema>;

/** Finding của từng reviewer đọc từ `finding_occurrences` theo `reporter`, không lặp ở đây. */
export const ReviewStepOutputSchema = z.strictObject({
  /** Commit đã review; lõi ghi vào `step_runs.checked_sha`. */
  checkedSha: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  verdict: ReviewVerdictSchema,
  reviews: z.array(z.strictObject({ reporter: z.string().regex(REVIEWER_KEY), provider: z.string().min(1), model: z.string().min(1), verdict: ReviewVerdictSchema })).max(REVIEWERS_MAX),
  /** `inlined: false`: hết chỗ trong prompt, reviewer chỉ nhận đường dẫn. File nhạy cảm bị bỏ thì không có ở đây. */
  context: z.array(z.strictObject({ kind: z.enum(['text', 'file']), path: z.string().max(1024).optional(), chars: z.number().int().nonnegative(), inlined: z.boolean() })).max(1000),
  /** Vắng = reviewer đã nhận đủ phần thay đổi (F10 R20). */
  unseen: ReviewUnseenSchema.optional(),
});
export type ReviewStepOutput = z.infer<typeof ReviewStepOutputSchema>;

// ───────────────────────── Cổng `ctx.review` ─────────────────────────

export interface ReviewReport extends ReviewerReply {
  reporter: string;
}

/** Kết quả gộp mọi reviewer của một lần chạy (R2, R4, R5). */
export interface ReviewMerge {
  /** Đưa vào `StepResult.findings`: mỗi lần báo một mục, có `reporter`; `ref` sai đã bỏ. */
  findings: readonly Finding[];
  /** Chỉ theo ngưỡng, đã gộp trùng và không tính finding người dùng đã bỏ qua. */
  verdict: ReviewVerdict;
  /** Cặp chưa chắc có trùng nhau không, theo vị trí trong `findings`; để hỏi Jev (T-07-18). */
  unsure: readonly (readonly [number, number])[];
}

/**
 * Phần đọc git và finding cho bước `review`, và phần đọc diff cho `changes` của bước `agent`; `engine-host` nối. Mọi nội dung đọc ở `checkedSha`, không đọc file chưa commit
 * (AC-07-14), và đã che khoá.
 */
export interface ReviewGateway {
  /** `checkedSha`: HEAD lúc bước bắt đầu. `round`: commit trước và sau bước sửa gần nhất, `null` ở vòng đầu. `changed`: có file nào khác giữa `baseSha` và `checkedSha` không, tính cả file nhạy cảm và file nhị phân (R1e). */
  target(): Promise<{ checkedSha: string; baseSha: string; changed: boolean; round: { from: string; to: string } | null }>;
  /** Commit mà lần chạy trước gần nhất của bước `agent` này đã đưa vào prompt (`changes` trong output, F06 R19); chưa có → null. */
  seen(): string | null;
  /** Diff cắt theo `maxChars`; file nhạy cảm chỉ có tên. `unseen`: các file bị cắt, có khi `truncated`. */
  diff(from: string, to: string, maxChars: number, signal?: AbortSignalLike): Promise<{ text: string; truncated: boolean; unseen?: ReviewUnseen }>;
  /** File khớp mẫu, trong phạm vi đọc của project. `text: null`: hết `maxChars` hoặc không phải chữ. `dropped`: file nhạy cảm bị bỏ. */
  files(sha: string, patterns: readonly string[], maxChars: number, signal?: AbortSignalLike): Promise<{
    files: readonly { path: string; text: string | null; chars: number }[];
    dropped: readonly string[];
  }>;
  /** Finding `open` / `reopened` mà bước này đã báo ở các lần trước, có `id`, nặng trước. Bước `agent` có `fail_when` cũng dùng (F06 R20). */
  open(): readonly Finding[];
  /** `same`: cặp trong `unsure` của lần gọi trước mà nay biết là một (T-07-18) → gộp vào một finding, tính ngưỡng một lần. */
  merge(reports: readonly ReviewReport[], threshold: ReviewThreshold, same?: ReviewMerge['unsure']): ReviewMerge;
}

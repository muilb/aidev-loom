// Command / query phía session (02 §11; F01 §6, F02 §6, F03 §6, F04 §6). Tên = khoá của object.
import { z } from 'zod';
import { AttachmentIdsSchema } from '../attachment.ts';
import { CursorSchema, IdSchema, limitSchema, pageSchema } from '../common.ts';
import { InputSubmitApprovalSchema } from '../human.ts';
import { MAX_REQUEST_CHARS, ParamsSchema, StepIdSchema, WorkflowIdSchema, WorkflowSourceSchema } from '../workflow.ts';
import { PrContentViewSchema } from '../workspace.ts';
import { SessionRefSchema, endpoint } from './endpoint.ts';
import { FromPrInputSchema } from './pr-source.ts';
import { SessionLiveSchema } from './session-live.ts';
import {
  DomainEventViewSchema,
  ProjectBriefSchema,
  ProjectHealthSchema,
  SessionDetailSchema,
  SessionNodeSchema,
  SessionTitleSchema,
  TranscriptEntrySchema,
} from './session-views.ts';

/** Output chung của command đổi một session: trạng thái mới đã commit. */
export const SessionOutputSchema = z.strictObject({ session: SessionDetailSchema });

const positive = z.number().int().positive();
/** Budget người đặt (`session.create`, `session.resume`): mỗi trường tuỳ chọn; giới hạn trần do engine kiểm. */
export const BudgetInputSchema = z
  .strictObject({ tokens: positive.optional(), turns: positive.optional(), minutes: positive.optional() })
  .refine((b) => b.tokens !== undefined || b.turns !== undefined || b.minutes !== undefined, { message: 'empty_budget' });
export type BudgetInput = z.infer<typeof BudgetInputSchema>;

/** Base khi tạo session có workspace (F02 R7, F10 R1). Phase 1 (chat) không dùng. */
export const SessionBaseSchema = z.strictObject({ kind: z.enum(['remote', 'local']), branch: z.string().min(1).max(255) });
export type SessionBase = z.infer<typeof SessionBaseSchema>;

/**
 * `reason` của lỗi `validation_failed` khi cổng tạo session chặn (F02 R5, R7; F10 R1; F12 R2c; 02 §13). Thứ tự kiểm theo
 * thứ tự UI hiện lý do:
 * - tiền kiểm workspace (F10 R1, project có workflow `workspace: worktree`): `base_unavailable` (không chốt được commit
 *   base: project chưa có branch base, branch không có, chưa từng fetch được) → `namespace_missing` (không xác định được
 *   namespace `<user>`) → `namespace_taken` (repo có branch local tên đúng `aidev` hoặc `aidev/<user>` nên git không tạo được
 *   branch nào bên dưới; `details.branch` = branch đó) → `lfs_missing` (base dùng LFS mà máy thiếu `git lfs`). Bốn lý do này đứng **trước** tin cậy:
 *   chưa chốt được base thì chưa đọc được cấu hình `.aidev/` ở commit cấu hình;
 * - tin cậy (`trust_required`, mã riêng) → `requires_unmet` (`requires` không thoả hoặc file ràng buộc có major lạ, 02
 *   §3.9b) → `constraints_invalid` (file ràng buộc nhóm `project` / `policy` / `guards` sai schema, kèm `problems`; major
 *   lạ là `requires_unmet`, không phải lý do này; review #219);
 * - `project_required` (workflow `workspace: worktree` không có project; không có project thì không qua các bước trên) →
 *   `identity_missing` (thiếu danh tính git cho workflow có bước ghi file, F10 R4) → tham số (`fieldErrors`) → budget →
 *   resolve agent → `team_rules_unreadable` (có bước dùng `CLAUDE.md` hoặc skill của repo mà không đọc được ở branch base, F06 R2b, F07 R1d).
 */
export const SESSION_CREATE_BLOCK_REASONS = [
  'base_unavailable',
  'namespace_missing',
  'namespace_taken',
  'lfs_missing',
  'requires_unmet',
  'constraints_invalid',
  'project_required',
  'identity_missing',
  'team_rules_unreadable',
] as const;
export const SessionCreateBlockReasonSchema = z.enum(SESSION_CREATE_BLOCK_REASONS);
export type SessionCreateBlockReason = z.infer<typeof SessionCreateBlockReasonSchema>;

/** Bản workflow người dùng đã xem (`workflow.preview`, `workflow.get`): `hash` = mã nội dung của workflow đã parse. */
export const ExpectedWorkflowSchema = z.strictObject({ source: WorkflowSourceSchema, hash: z.string().regex(/^[0-9a-f]{64}$/) });
export type ExpectedWorkflow = z.infer<typeof ExpectedWorkflowSchema>;

/**
 * `reason` của lỗi `conflict` khi nội dung workflow khác bản người dùng đã xem (02 §13, AC-05-18): `session.create` có bản ở
 * base đã chốt khác `expectedWorkflow` (hoặc không còn), `workflow.trust` có file khác danh sách đã hiện. Không tạo, không ghi gì.
 */
export const WORKFLOW_CHANGED = 'workflow_changed' as const;

/**
 * `session.create` (F02 §6, F04 §6). `params` validate theo workflow bằng `validateSessionInput`:
 * key không khai báo → `invalid_input` (AC-02-07); sai giá trị / thiếu yêu cầu → `validation_failed` + `fieldErrors`.
 */
export const SessionCreateInputSchema = z.strictObject({
  workflowId: WorkflowIdSchema,
  projectId: IdSchema.optional(),
  request: z.string().max(MAX_REQUEST_CHARS).optional(),
  params: ParamsSchema.default({}),
  title: SessionTitleSchema.optional(),
  /** Vắng = `origin/<branch base>` (F10 R1); có `base` mà không có `projectId` → `invalid_input`. */
  base: SessionBaseSchema.optional(),
  /** Budget của session (F02 §6, R6b): engine validate ≤ trần app (từng session, 02 §14.2); vắng = mặc định. */
  budget: BudgetInputSchema.optional(),
  /** Bản đã xem trước; bản ở base đã chốt khác → `conflict` reason `workflow_changed`. Vắng = không so (tin cậy vẫn kiểm). */
  expectedWorkflow: ExpectedWorkflowSchema.optional(),
  /** Bản nháp gắn vào yêu cầu; workflow `chat` thì gắn vào tin đầu (F18 §4.3). Sai → `ATTACHMENT_ERROR_REASONS`, không tạo session. */
  attachments: AttachmentIdsSchema.optional(),
  /** Bắt đầu từ một PR đang mở (F10 R17): code và điểm so do PR quyết định nên không đi cùng `base`. PR đã đổi → `PR_SOURCE_CHANGED`. */
  fromPr: FromPrInputSchema.optional(),
}).refine((i) => i.base === undefined || i.projectId !== undefined, { message: 'base_needs_project', path: ['base'] })
  .refine((i) => i.fromPr === undefined || (i.projectId !== undefined && i.base === undefined), { message: 'from_pr_needs_project', path: ['fromPr'] });
export type SessionCreateInput = z.input<typeof SessionCreateInputSchema>;

/** Tin nhắn chat (F04 R3). */
export const InputSubmitChatSchema = z.strictObject({
  sessionId: IdSchema,
  text: z.string().trim().min(1).max(MAX_REQUEST_CHARS),
  /** Bản nháp gắn vào đúng tin này (F18 R13). Sai → `ATTACHMENT_ERROR_REASONS`, không gửi tin. */
  attachments: AttachmentIdsSchema.optional(),
});
/** `input.submit` (Q-F09-2): dạng chat `{sessionId, text}` hoặc dạng approval `{approvalId, values}` (F09 R3), hai dạng `.strict()`. */
export const InputSubmitSchema = z.union([InputSubmitChatSchema, InputSubmitApprovalSchema]);

/**
 * Resume (02 §2.5). `budget` chỉ tăng, không vượt trần — cũng là câu trả lời "Tăng budget và tiếp tục" khi chat
 * chạm trần (F04 R9: session `failed: budget_exceeded`, engine ghi `budget_changed {reason: 'ask'}`; "Kết thúc" không gọi lệnh).
 */
export const SessionResumeInputSchema = z.strictObject({
  sessionId: IdSchema,
  fromStepId: StepIdSchema.optional(),
  note: z.string().max(4000).optional(),
  budget: BudgetInputSchema.optional(),
  /** "Mở PR mới" sau khi bước `git.pr` không đẩy tiếp được vào PR cũ (F10 R8b): bỏ `continues`, đẩy lên branch riêng của session. */
  newPr: z.literal(true).optional(),
});

/** Bộ lọc cây (F01 R7). */
export const TreeFilterSchema = z.enum(['all', 'needs_me', 'running', 'failed', 'archived']);
export type TreeFilter = z.infer<typeof TreeFilterSchema>;

/** Số session gốc tối đa mỗi thư mục mỗi trang (F01 R11, AC-01-05). */
export const TREE_PAGE_ROOTS = 50;

/**
 * `session.tree` (F01 §6). Không có `projectId` → trang đầu của mọi thư mục. Có `projectId` (hoặc `null` = nhóm
 * session không thuộc project) + `cursor` → trang tiếp của đúng thư mục đó ("Xem thêm"); `projects` chỉ có thư mục đó.
 */
export const SessionTreeInputSchema = z.strictObject({
  filter: TreeFilterSchema.default('all'),
  query: z.string().max(200).optional(),
  projectId: IdSchema.nullable().optional(),
  cursor: CursorSchema.optional(),
});
const roots = z.array(SessionNodeSchema).max(TREE_PAGE_ROOTS);
export const SessionTreeOutputSchema = z.strictObject({
  /** Số chat (mục Chats, F01 R2). */
  chats: z.number().int().nonnegative(),
  loose: z.strictObject({ roots, nextCursor: CursorSchema.nullable() }),
  projects: z.array(z.strictObject({ project: ProjectBriefSchema, health: ProjectHealthSchema, roots, nextCursor: CursorSchema.nullable() })).max(500),
});
export type SessionTree = z.infer<typeof SessionTreeOutputSchema>;

/** Trang transcript tối đa 200 mục (F03 §6, AC-03-03). */
export const TRANSCRIPT_PAGE_MAX = 200;

/**
 * `session.transcript`: không có `cursor` → trang MỚI NHẤT; `nextCursor` trỏ tới trang CŨ HƠN (cuộn lên tải thêm, F03 R4).
 * Mục mới tới qua topic `session:<id>`. `items` theo thứ tự thời gian tăng dần.
 */
export const SessionTranscriptInputSchema = z.strictObject({
  sessionId: IdSchema,
  stepRunId: IdSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(TRANSCRIPT_PAGE_MAX, 100),
});

/**
 * Trang transcript. Trang mới nhất (không `cursor`) có thêm `live` (F03 R4d, 02 §11): khối chữ đang viết và tin chat chưa
 * chạy, đọc cùng lúc với `items` nên không trùng với mục đã có trong trang; lọc theo `stepRunId` như `items`. Trang cũ hơn
 * không có `live`. Client subscribe `session:<id>` TRƯỚC khi gọi, để không lỡ bản vá nào sau bản hiện tại.
 */
export const SessionTranscriptOutputSchema = pageSchema(TranscriptEntrySchema, TRANSCRIPT_PAGE_MAX).extend({
  live: SessionLiveSchema.optional(),
});
export type SessionTranscriptPage = z.infer<typeof SessionTranscriptOutputSchema>;

/** Thứ tự đọc `session.events`. */
export const EVENTS_ORDERS = ['asc', 'desc'] as const;

/**
 * `session.events`: event miền của session theo id.
 * - `order: 'asc'` (mặc định): không có `cursor` → trang ĐẦU (event cũ nhất); trang sau lấy event có id lớn hơn `cursor`.
 * - `order: 'desc'` (tab Sự kiện, mới nhất trên cùng, Owner chốt 2026-12-17): không có `cursor` → trang MỚI NHẤT; trang sau
 *   lấy event có id nhỏ hơn `cursor` (cũ hơn).
 * `items` xếp theo đúng `order`; `nextCursor` = id của event cuối trang (chuỗi số), `null` khi hết.
 * Event mới tới qua topic `session:<id>`.
 */
export const SessionEventsInputSchema = z.strictObject({
  sessionId: IdSchema,
  cursor: CursorSchema.optional(),
  order: z.enum(EVENTS_ORDERS).default('asc'),
  limit: limitSchema(500, 100),
});

/**
 * Fork (F10 R8, F03): session mới cùng hoặc khác workflow, base = `pushedSha` của nguồn (đã PR) hoặc commit cuối engine
 * ghi nhận; nguồn phải ở trạng thái cuối, `parentId` = nguồn (02 §2.4).
 * Các trường tuỳ chọn (F17 R23) có nghĩa và cách kiểm như ở `session.create`; vắng = lấy như trước: yêu cầu của nguồn, tham số và
 * tiêu đề của nguồn khi cùng workflow (khác thì theo mặc định của workflow mới), budget mặc định, không so bản workflow.
 */
export const SessionForkInputSchema = z.strictObject({
  sessionId: IdSchema,
  workflowId: WorkflowIdSchema.optional(),
  request: z.string().max(MAX_REQUEST_CHARS).optional(),
  /** Thay trọn bộ tham số của nguồn, không gộp từng khoá. */
  params: ParamsSchema.optional(),
  title: SessionTitleSchema.optional(),
  budget: BudgetInputSchema.optional(),
  /** So với bản ở commit fork (commit cấu hình của session mới, 02 §3.9). */
  expectedWorkflow: ExpectedWorkflowSchema.optional(),
});

export const sessionCommands = {
  'session.create': endpoint(SessionCreateInputSchema, SessionOutputSchema),
  'session.cancel': endpoint(SessionRefSchema, SessionOutputSchema),
  'session.cancelTurn': endpoint(SessionRefSchema, SessionOutputSchema),
  'session.resume': endpoint(SessionResumeInputSchema, SessionOutputSchema),
  'session.rename': endpoint(z.strictObject({ sessionId: IdSchema, title: SessionTitleSchema }), SessionOutputSchema),
  'session.pin': endpoint(z.strictObject({ sessionId: IdSchema, pinned: z.boolean() }), SessionOutputSchema),
  'session.archive': endpoint(z.strictObject({ sessionId: IdSchema, archived: z.boolean() }), SessionOutputSchema),
  'session.fork': endpoint(SessionForkInputSchema, SessionOutputSchema),
  'input.submit': endpoint(InputSubmitSchema, SessionOutputSchema),
} as const;

export const sessionQueries = {
  'session.get': endpoint(SessionRefSchema, SessionDetailSchema),
  'session.tree': endpoint(SessionTreeInputSchema, SessionTreeOutputSchema),
  'session.transcript': endpoint(SessionTranscriptInputSchema, SessionTranscriptOutputSchema),
  'session.events': endpoint(SessionEventsInputSchema, pageSchema(DomainEventViewSchema)),
  /** F10 R6d: nội dung PR ở bước `git.pr` gần nhất; null = kết quả không phải `compare`, hoặc dữ liệu cũ. */
  'session.prContent': endpoint(SessionRefSchema, PrContentViewSchema.nullable()),
} as const;

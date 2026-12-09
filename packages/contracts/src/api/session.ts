// Command / query phía session (02 §11; F01 §6, F02 §6, F03 §6, F04 §6). Tên = khoá của object.
import { z } from 'zod';
import { CursorSchema, IdSchema, limitSchema, pageSchema } from '../common.ts';
import { MAX_REQUEST_CHARS, ParamsSchema, StepIdSchema, WorkflowIdSchema } from '../workflow.ts';
import { SessionRefSchema, endpoint } from './endpoint.ts';
import {
  BudgetSchema,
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

/** Base khi tạo session có workspace (F02 R7, F10 R1). Phase 1 (chat) không dùng. */
export const SessionBaseSchema = z.strictObject({ kind: z.enum(['remote', 'local']), branch: z.string().min(1).max(255) });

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
  base: SessionBaseSchema.optional(),
});
export type SessionCreateInput = z.input<typeof SessionCreateInputSchema>;

/** Tin nhắn chat / câu trả lời input (F04 R3). */
export const InputSubmitSchema = z.strictObject({ sessionId: IdSchema, text: z.string().trim().min(1).max(MAX_REQUEST_CHARS) });

/** Resume (02 §2.5): `budget` chỉ tăng; `fromStepId` là bước đang dở hoặc bước đứng trước. */
export const SessionResumeInputSchema = z.strictObject({
  sessionId: IdSchema,
  fromStepId: StepIdSchema.optional(),
  note: z.string().max(4000).optional(),
  budget: BudgetSchema.partial().optional(),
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

export const SessionEventsInputSchema = z.strictObject({ sessionId: IdSchema, cursor: CursorSchema.optional(), limit: limitSchema(500, 100) });

export const sessionCommands = {
  'session.create': endpoint(SessionCreateInputSchema, SessionOutputSchema),
  'session.cancel': endpoint(SessionRefSchema, SessionOutputSchema),
  'session.cancelTurn': endpoint(SessionRefSchema, SessionOutputSchema),
  'session.resume': endpoint(SessionResumeInputSchema, SessionOutputSchema),
  'session.rename': endpoint(z.strictObject({ sessionId: IdSchema, title: SessionTitleSchema }), SessionOutputSchema),
  'session.pin': endpoint(z.strictObject({ sessionId: IdSchema, pinned: z.boolean() }), SessionOutputSchema),
  'session.archive': endpoint(z.strictObject({ sessionId: IdSchema, archived: z.boolean() }), SessionOutputSchema),
  'input.submit': endpoint(InputSubmitSchema, SessionOutputSchema),
} as const;

export const sessionQueries = {
  'session.get': endpoint(SessionRefSchema, SessionDetailSchema),
  'session.tree': endpoint(SessionTreeInputSchema, SessionTreeOutputSchema),
  'session.transcript': endpoint(SessionTranscriptInputSchema, pageSchema(TranscriptEntrySchema, TRANSCRIPT_PAGE_MAX)),
  'session.events': endpoint(SessionEventsInputSchema, pageSchema(DomainEventViewSchema)),
} as const;

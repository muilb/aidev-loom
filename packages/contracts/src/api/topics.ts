// Event của từng topic push (02 §11, 01 §4). Mọi event là dữ liệu ĐÃ commit (INV-03); engine gộp ≤ 10 lần/s (NFR-03).
// Ngoại lệ duy nhất: chữ dở `text_partial` / `text_partial_end` của `session:<id>` — chỉ để hiển thị, không ghi ở đâu
// (engine chỉ giữ trong bộ nhớ phần đã đẩy của khối đang viết, trả kèm `session.transcript`: `session-live.ts`).
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { PARTIAL_TEXT_END_REASONS, PARTIAL_TEXT_LIMITS } from '../partial-text.ts';
import { type AuditJobEvent, AuditJobEventSchema } from './audit.ts';
import { type BoardTopicEvent, BoardTopicEventSchema } from './board.ts';
import { ProviderIdSchema } from './endpoint.ts';
import { PartialTextHeadSchema, PartialTextSeqSchema } from './session-live.ts';
import { type PrTopicEvent, PrTopicEventSchema } from './pr-feedback.ts';
import { DomainEventViewSchema, SessionDetailSchema, SessionNodeSchema, TranscriptEntrySchema } from './session-views.ts';
import type { Topic } from './envelope.ts';
import { type WorkflowsTopicEvent, WorkflowsTopicEventSchema } from './workflow-edit.ts';

const count = z.number().int().nonnegative();

/** `sessions`: một session thêm mới / đổi (trạng thái, tiêu đề, ghim, lưu trữ) — cây sidebar cập nhật không poll (F01 R12). */
export const SessionsTopicEventSchema = z.strictObject({
  type: z.literal('session_upsert'),
  /** Thư mục của session trong cây; `null` = không thuộc project. */
  projectId: IdSchema.nullable(),
  parentId: IdSchema.nullable(),
  node: SessionNodeSchema,
});

/** `session:<id>`: tiến độ của một session (F03 §6). */
export const SessionTopicEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('session'), session: SessionDetailSchema }),
  z.strictObject({ type: z.literal('transcript'), entries: z.array(TranscriptEntrySchema).min(1).max(1000) }),
  z.strictObject({ type: z.literal('event'), event: DomainEventViewSchema }),
  /**
   * Chữ dở của khối chữ đang viết (02 §11, F03 R4c): bản vá `{from, text}` (`applyPartialTextPatch`) của phần đã che
   * và đã ổn định. Không ghi transcript / `events` / DB. `block` tăng dần trong lượt; `seq` đánh số bản vá trong khối
   * (1, 2, 3…) để client mở lại session ghép tiếp bản hiện tại (`session.transcript` → `live.partial`, F03 R4d).
   */
  PartialTextHeadSchema.extend({
    type: z.literal('text_partial'),
    seq: PartialTextSeqSchema,
    from: count.max(PARTIAL_TEXT_LIMITS.maxChars),
    text: z.string().max(PARTIAL_TEXT_LIMITS.maxChars),
  }),
  /** Đóng chữ dở của một khối (`PARTIAL_TEXT_END_REASONS`); engine đẩy trước mục transcript thay thế nó. */
  PartialTextHeadSchema.extend({ type: z.literal('text_partial_end'), reason: z.enum(PARTIAL_TEXT_END_REASONS) }),
]);

/** `slots`: thanh trạng thái Slot + lý do chờ (F16 R7, AC-01-11). */
export const SlotsTopicEventSchema = z.strictObject({
  type: z.literal('slots'),
  running: count,
  maxParallel: z.number().int().min(1).max(8),
  queued: count,
  providers: z
    .array(z.strictObject({ provider: ProviderIdSchema, running: count, waiting: count, max: count, rateLimitedUntil: TimestampSchema.nullable() }))
    .max(50),
});

/** `approvals`: số việc "Cần bạn" đang chờ (F16 R6). Phase 1 luôn 0. */
export const ApprovalsTopicEventSchema = z.strictObject({ type: z.literal('approvals'), pending: count });

export const TOPIC_EVENT_SCHEMAS = {
  sessions: SessionsTopicEventSchema,
  session: SessionTopicEventSchema,
  slots: SlotsTopicEventSchema,
  approvals: ApprovalsTopicEventSchema,
  /** `audit`: tiến độ và kết quả job nền của F13 (verify, xuất, dọn); phải đăng ký, không có push ban đầu. */
  audit: AuditJobEventSchema,
  /** `board`: bảng việc và trạng thái nối trạm (F17); phải đăng ký, không có push ban đầu. */
  board: BoardTopicEventSchema,
  /** `workflows`: thư mục workflow của người dùng vừa đổi (F05 R10); phải đăng ký, không có push ban đầu. */
  workflows: WorkflowsTopicEventSchema,
  pr: PrTopicEventSchema,
} as const;

export type SessionsTopicEvent = z.infer<typeof SessionsTopicEventSchema>;
export type SessionTopicEvent = z.infer<typeof SessionTopicEventSchema>;
export type SlotsTopicEvent = z.infer<typeof SlotsTopicEventSchema>;
export type ApprovalsTopicEvent = z.infer<typeof ApprovalsTopicEventSchema>;

/** Kiểu event theo topic: `session:<id>` dùng chung schema `session`. */
export type TopicEvent<T extends Topic> = T extends 'sessions'
  ? SessionsTopicEvent
  : T extends 'slots'
    ? SlotsTopicEvent
    : T extends 'approvals'
      ? ApprovalsTopicEvent
      : T extends 'audit'
        ? AuditJobEvent
        : T extends 'board'
          ? BoardTopicEvent
          : T extends 'workflows'
            ? WorkflowsTopicEvent
            : T extends 'pr'
              ? PrTopicEvent
              : SessionTopicEvent;

/** Schema event của một topic cụ thể (router validate trước khi đẩy, client validate khi nhận). */
export function topicEventSchema(topic: Topic): z.ZodType {
  return topic.startsWith('session:') ? TOPIC_EVENT_SCHEMAS.session : TOPIC_EVENT_SCHEMAS[topic as Exclude<Topic, `session:${string}`>];
}

// Event của từng topic push (02 §11, 01 §4). Mọi event là dữ liệu ĐÃ commit (INV-03); engine gộp ≤ 10 lần/s (NFR-03).
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { type AuditJobEvent, AuditJobEventSchema } from './audit.ts';
import { ProviderIdSchema } from './endpoint.ts';
import { DomainEventViewSchema, SessionDetailSchema, SessionNodeSchema, TranscriptEntrySchema } from './session-views.ts';
import type { Topic } from './envelope.ts';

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
        : SessionTopicEvent;

/** Schema event của một topic cụ thể (router validate trước khi đẩy, client validate khi nhận). */
export function topicEventSchema(topic: Topic): z.ZodType {
  if (topic === 'sessions' || topic === 'slots' || topic === 'approvals' || topic === 'audit') return TOPIC_EVENT_SCHEMAS[topic];
  return TOPIC_EVENT_SCHEMAS.session;
}

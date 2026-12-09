// Command / query riêng của chat (F04 §6, 02 §11). Tạo chat = `session.create({workflowId: 'chat', …})`,
// gửi tin = `input.submit`, Dừng lượt = `session.cancelTurn` (api/session.ts).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import { SessionStateSchema, WaitingForSchema } from '../session.ts';
import { ModelIdSchema, ProviderIdSchema, endpoint } from './endpoint.ts';
import { SessionOutputSchema } from './session.ts';
import { SessionTitleSchema } from './session-views.ts';

/** Đổi provider + model của chat, hiệu lực từ lượt sau (F04 R6). */
export const ChatSetAgentInputSchema = z.strictObject({ sessionId: IdSchema, provider: ProviderIdSchema, model: ModelIdSchema });

/** Trang danh sách chat tối đa 100 mục. */
export const CHAT_LIST_MAX = 100;

/** `chat.list` (F04 R8): tìm theo tiêu đề / tin nhắn đầu (engine lọc). */
export const ChatListInputSchema = z.strictObject({
  query: z.string().max(200).optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(CHAT_LIST_MAX, 50),
});

export const ChatListItemSchema = z.strictObject({
  id: IdSchema,
  title: SessionTitleSchema,
  projectId: IdSchema.nullable(),
  projectName: z.string().max(200).nullable(),
  state: SessionStateSchema,
  waitingFor: WaitingForSchema.nullable(),
  /** Đoạn đầu tin nhắn đầu (≤ 200 ký tự) để hiển thị kết quả tìm. */
  firstMessage: z.string().max(200),
  archived: z.boolean(),
  updatedAt: TimestampSchema,
});
export type ChatListItem = z.infer<typeof ChatListItemSchema>;

export const chatCommands = {
  'chat.setAgent': endpoint(ChatSetAgentInputSchema, SessionOutputSchema),
} as const;

export const chatQueries = {
  'chat.list': endpoint(ChatListInputSchema, pageSchema(ChatListItemSchema, CHAT_LIST_MAX)),
} as const;

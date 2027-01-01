// Payload event miền của F06 Phase 2 (F13 R1, 02 §7.3, F06 R15). Kernel ghi đúng các shape này; UI / audit đọc lại.
import { z } from 'zod';
import { IdSchema } from './common.ts';

/**
 * `omitted` của event có danh sách dài tuỳ theo repo (F13 R2: payload ≤ 8 KB; T-12-77): số mục không ghi vào event. Vắng = danh
 * sách đủ. Ngoại lệ: `base_conflict` ghi trước T-12-77 có thể đã bị cắt mà không có trường này.
 */
export const EventOmittedSchema = z.number().int().positive();

/** Tên guard (02 §7.3, `security.guards[].name` và `.aidev/guards.yaml`). */
export const GuardNameSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'guard name');

/**
 * `tool_blocked` (F06 R9, 02 §7.3): một lần gọi tool bị chặn. `rule` = tầng chặn (`profile`, `sensitive`, `read_scope`,
 * `parse`, `permission` của provider, `guard`…); `guard` = tên guard script khi `rule: 'guard'` (bước 4), vắng với tầng khác.
 */
export const ToolBlockedPayloadSchema = z.strictObject({
  stepRunId: IdSchema,
  tool: z.string().min(1).max(128),
  rule: z.string().min(1).max(64),
  reason: z.string().max(2000),
  guard: GuardNameSchema.optional(),
});
export type ToolBlockedPayload = z.infer<typeof ToolBlockedPayloadSchema>;

/** Lý do mở phiên SDK mới cho bước `continue_session` (F06 R15, AC-06-25, AC-06-37). */
export const HANDOFF_REASONS = ['context_full', 'session_not_found'] as const;
export const HandoffReasonSchema = z.enum(HANDOFF_REASONS);
export type HandoffReason = z.infer<typeof HandoffReasonSchema>;

/** `agent_handoff`: bước mở phiên SDK mới kèm gói bàn giao thay vì tiếp phiên `fromSdkSession`. */
export const AgentHandoffPayloadSchema = z.strictObject({
  stepRunId: IdSchema,
  fromSdkSession: z.string().min(1).max(256),
  reason: HandoffReasonSchema,
});
export type AgentHandoffPayload = z.infer<typeof AgentHandoffPayloadSchema>;

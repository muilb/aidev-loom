// `workflow.suggest` (F02 R10, F14 R12; T-02-17): hỏi Jev xem yêu cầu đang gõ hợp với workflow nào, trước khi có session. Là command vì
// có gửi dữ liệu ra ngoài và có ghi bản ghi. Jev lỗi không phải lỗi của lời gọi: `suggestion` là null.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { MAX_REQUEST_CHARS, WorkflowIdSchema } from '../workflow.ts';
import { endpoint } from './endpoint.ts';

/** Trần của một lần hỏi (F02 R10–R10d); hộp thoại và engine dùng chung. */
export const WORKFLOW_SUGGEST_LIMITS = {
  /** Số ký tự ít nhất của yêu cầu, không tính khoảng trắng. */
  minRequest: 10,
  /** Phần yêu cầu được gửi, sau khi che khoá. */
  request: 4_000,
  /** Phần mô tả của mỗi workflow được gửi, sau khi che khoá. */
  description: 300,
  minWorkflows: 2,
  maxWorkflows: 50,
  /** Cả máy, mỗi ngày (giờ máy); đã gửi là tính. */
  perDay: 200,
  /** Mỗi lần mở hộp thoại; hộp thoại đếm theo `sent`. */
  perDialog: 5,
  /** Jev trả lời sau mốc này thì bỏ. */
  waitMs: 3_000,
} as const;

/** Vì sao không gửi gì (F02 R10b–R10d). `disabled`: Jev của project tắt, gợi ý tắt, hoặc nhóm cấm. */
export const WORKFLOW_SUGGEST_SKIPS = ['disabled', 'shadow', 'chat', 'too_short', 'too_few', 'too_many', 'day_limit', 'no_key'] as const;
export type WorkflowSuggestSkip = (typeof WORKFLOW_SUGGEST_SKIPS)[number];

export const WorkflowSuggestInputSchema = z.strictObject({
  projectId: IdSchema,
  /** Workflow đang chọn trong hộp thoại. */
  workflowId: WorkflowIdSchema,
  request: z.string().max(MAX_REQUEST_CHARS),
  /** Một chuỗi bất kỳ cho mỗi lần mở hộp thoại: lần gọi mới huỷ lần đang chờ cùng chuỗi. Vắng = chung cho mọi lời gọi không có chuỗi. */
  dialog: z.string().min(1).max(64).optional(),
});

export const WorkflowSuggestOutputSchema = z
  .strictObject({
    suggestion: z.strictObject({ workflowId: WorkflowIdSchema, probability: z.number().min(0).max(1) }).nullable(),
    /** Đã gửi tới Jev hay chưa, kể cả khi lần hỏi bị huỷ, quá hạn hay lỗi. */
    sent: z.boolean(),
    /** Chỉ khi không gửi. Vắng mà `sent` là false: bị lần gọi mới thay trước khi gửi, hoặc engine không đọc được cấu hình / không ghi được bản ghi. */
    skipped: z.enum(WORKFLOW_SUGGEST_SKIPS).optional(),
  })
  .refine((o) => o.sent || o.suggestion === null, { message: 'suggestion_without_send', path: ['suggestion'] })
  .refine((o) => !o.sent || o.skipped === undefined, { message: 'skipped_but_sent', path: ['skipped'] });
export type WorkflowSuggestOutput = z.infer<typeof WorkflowSuggestOutputSchema>;

export const workflowSuggestCommands = {
  'workflow.suggest': endpoint(WorkflowSuggestInputSchema, WorkflowSuggestOutputSchema),
} as const;

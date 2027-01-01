// Trạng thái của kit đi qua AI (F05 R14, AC-05-32; T-05-55): app nhớ danh sách trong một câu trả lời của chat và việc đã làm tới đâu với từng mục,
// kèm mã băm của các file kit trong repo để biết file nào đã đổi. Chỉ gọi từ giao diện; không lưu hay xoá workflow nào.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { WorkflowIdSchema } from '../workflow.ts';
import { WORKFLOW_KIT_LIST_LIMITS } from '../workflow-kit-list.ts';
import { endpoint } from './endpoint.ts';

const path = z.string().min(1).max(1024);
const unique = (list: readonly string[]): boolean => new Set(list).size === list.length;

/** Danh sách nào: câu trả lời mang nó trong chat. */
export const WorkflowKitRefSchema = z.strictObject({ sessionId: IdSchema, stepRunId: IdSchema, turn: z.number().int().nonnegative() });
export type WorkflowKitRef = z.infer<typeof WorkflowKitRefSchema>;

/** `todo`: chưa soạn; `draft`: đã có bản nháp trong chat; `saved`: đã lưu thành workflow, không về ba trạng thái kia nữa; `skipped`: người dùng bỏ qua. */
export const WORKFLOW_KIT_ITEM_STATES = ['todo', 'draft', 'saved', 'skipped'] as const;

export const WorkflowKitProgressSchema = z
  .strictObject({
    id: WorkflowIdSchema,
    state: z.enum(WORKFLOW_KIT_ITEM_STATES),
    /** Tên workflow lúc lưu; người dùng có thể đã đổi tên trong editor. Có khi và chỉ khi `saved`. */
    savedAs: WorkflowIdSchema.optional(),
  })
  .refine((i) => (i.state === 'saved') === (i.savedAs !== undefined), { message: 'saved_as' });
export type WorkflowKitProgress = z.infer<typeof WorkflowKitProgressSchema>;

export const WorkflowKitStateSchema = z.strictObject({
  ref: WorkflowKitRefSchema,
  /** Đúng thứ tự của danh sách. */
  items: z.array(WorkflowKitProgressSchema).max(WORKFLOW_KIT_LIST_LIMITS.items),
  /** File của kit khác lúc bắt đầu, ở commit cấu hình hiện tại. `null` = không đọc được repo nên chưa biết. Kit đính kèm thì luôn rỗng. */
  changed: z.array(z.strictObject({ path, now: z.enum(['changed', 'missing']) })).max(WORKFLOW_KIT_LIST_LIMITS.files).nullable(),
});
export type WorkflowKitState = z.infer<typeof WorkflowKitStateSchema>;

const oneKit = z.strictObject({ kit: WorkflowKitStateSchema });

export const workflowKitStateQueries = {
  /** Mọi danh sách đã nhớ của một chat, cũ trước. */
  'workflow.kitStates': endpoint(z.strictObject({ sessionId: IdSchema }), z.strictObject({ kits: z.array(WorkflowKitStateSchema) })),
} as const;

export const workflowKitStateCommands = {
  /**
   * Nhớ một danh sách, mọi mục `todo`. `files`: file trong repo mà danh sách dựa vào; file đính kèm thì không ghi. Đã nhớ rồi thì trả đúng bản đang
   * có. File không còn ở commit cấu hình → `conflict` / `kit_changed`, không nhớ gì.
   */
  'workflow.kitStart': endpoint(
    WorkflowKitRefSchema.extend({
      files: z.array(path).max(WORKFLOW_KIT_LIST_LIMITS.files).refine(unique, { message: 'duplicate_path' }),
      items: z.array(WorkflowIdSchema).min(1).max(WORKFLOW_KIT_LIST_LIMITS.items).refine(unique, { message: 'duplicate_id' }),
    }),
    oneKit,
  ),
  /** Đổi trạng thái một mục. Mục đã `saved` chỉ nhận một lần lưu khác (`savedAs` mới); bản trả về là trạng thái đang có. */
  'workflow.kitMark': endpoint(WorkflowKitRefSchema.extend({ item: WorkflowKitProgressSchema }), oneKit),
  /** Người dùng chọn làm tiếp dù kit đã đổi: từ đây so với bản hiện tại của các file. */
  'workflow.kitContinue': endpoint(WorkflowKitRefSchema, oneKit),
} as const;

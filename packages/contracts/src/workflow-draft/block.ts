// Khối "workflow nháp" trong câu trả lời của agent ở lượt "Soạn workflow" (F05 R12, F04 R12; T-05-43). Ở đây chỉ kiểm khuôn của khối;
// YAML đúng hay sai do engine kiểm bằng `workflow.validate` với `author: 'ai'`.
import { z } from 'zod';
import { WorkflowPromptDraftSchema } from '../api/workflow-edit.ts';
import { type BlockProblem, readJsonBlock } from '../board/block.ts';
import { StepIdSchema, WORKFLOW_LIMITS } from '../workflow.ts';

/** Tên khối mã. */
export const WORKFLOW_FENCE = 'aidev-workflow';

/** `attachment`: trần phần kèm (F04 R12). `note`: một lý do hay ghi chú. `map`: số bước của quy trình cũ. */
export const WORKFLOW_DRAFT_LIMITS = { attachment: 16_000, note: 1_000, map: 200, missing: 50 } as const;

const note = z.string().trim().min(1).max(WORKFLOW_DRAFT_LIMITS.note);

export const WorkflowDraftBlockSchema = z.strictObject({
  yaml: z.string().trim().min(1).max(WORKFLOW_LIMITS.maxFileBytes),
  prompts: z.array(WorkflowPromptDraftSchema).max(WORKFLOW_LIMITS.maxSteps),
  /** Vì sao có từng bước. Chỉ để đọc. */
  why: z.array(z.strictObject({ step: StepIdSchema, reason: note })).max(WORKFLOW_LIMITS.maxSteps),
  /** Quy trình cũ → bước mới (R13); `to` rỗng = không bước nào làm việc đó. Người dùng không đưa quy trình cũ → rỗng. */
  map: z.array(z.strictObject({ from: note, to: z.array(StepIdSchema).max(WORKFLOW_LIMITS.maxSteps), note: z.string().max(WORKFLOW_DRAFT_LIMITS.note) })).max(WORKFLOW_DRAFT_LIMITS.map),
  /** Điều người dùng cần mà app chưa làm được. */
  missing: z.array(note).max(WORKFLOW_DRAFT_LIMITS.missing),
});
export type WorkflowDraftBlock = z.infer<typeof WorkflowDraftBlockSchema>;

/** `field`: chỗ sai trong khối, ví dụ `prompts.2.path` là đường dẫn của file thứ hai; rỗng = cả khối. */
export type WorkflowBlockProblem = BlockProblem | { reason: 'field'; field: string };
export type WorkflowBlockRead = { state: 'none' } | { state: 'broken'; problems: WorkflowBlockProblem[] } | { state: 'ready'; draft: WorkflowDraftBlock };

const fieldOf = (path: readonly PropertyKey[]): string => path.map((p) => (typeof p === 'number' ? p + 1 : String(p))).join('.');

/** Chỉ gọi với câu trả lời của agent ở lượt "Soạn workflow", không gọi với tin của người dùng. Khối sai khuôn thì hỏng cả khối. */
export function readWorkflowBlock(reply: string): WorkflowBlockRead {
  const json = readJsonBlock(reply, WORKFLOW_FENCE);
  if (json.state !== 'json') return json;
  const r = WorkflowDraftBlockSchema.safeParse(json.value);
  if (r.success) return { state: 'ready', draft: r.data };
  const fields = r.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys.map((k) => fieldOf([...i.path, k])) : [fieldOf(i.path)]));
  return { state: 'broken', problems: [...new Set(fields)].map((field) => ({ reason: 'field', field })) };
}

// Khối "workflow nháp" trong câu trả lời của agent ở lượt "Soạn workflow" (F05 R12, F04 R12; T-05-43). Ở đây chỉ kiểm khuôn của khối;
// YAML đúng hay sai do engine kiểm bằng `workflow.validate` với `author: 'ai'`.
import { z } from 'zod';
import { WorkflowPromptDraftSchema } from '../api/workflow-edit.ts';
import { REPO_OUTLINE_LIMITS } from '../api/repo-outline.ts';
import { fromDataLine } from '../board/attached.ts';
import { type BlockProblem, readJsonBlock } from '../board/block.ts';
import { StepIdSchema, WORKFLOW_LIMITS } from '../workflow.ts';

/** Tên khối mã. */
export const WORKFLOW_FENCE = 'aidev-workflow';

/** `attachment`: trần phần kèm (F04 R12). `note`: một lý do hay ghi chú. `map`: số bước của quy trình cũ. */
export const WORKFLOW_DRAFT_LIMITS = { attachment: 16_000, note: 1_000, map: 200, missing: 50 } as const;

const note = z.string().trim().min(1).max(WORKFLOW_DRAFT_LIMITS.note);

const WorkflowMapRowSchema = z.strictObject({
  /** Bước cũ, theo chữ của AI. */
  from: note,
  /** Chỗ của bước cũ trong repo: file, và tiêu đề đúng như trong file. Quy trình dán vào chat thì vắng. */
  source: z.strictObject({ path: z.string().min(1).max(1024).transform(fromDataLine), heading: z.string().max(REPO_OUTLINE_LIMITS.text).optional() }).optional(),
  to: z.array(StepIdSchema).max(WORKFLOW_LIMITS.maxSteps),
  /** App chưa làm được, người dùng tự làm ở bước `input` hay ngoài app. */
  manual: z.boolean().optional(),
  note: z.string().max(WORKFLOW_DRAFT_LIMITS.note),
});
export type WorkflowMapRow = z.infer<typeof WorkflowMapRowSchema>;
const rows = z.array(WorkflowMapRowSchema).max(WORKFLOW_DRAFT_LIMITS.map);

export const WorkflowDraftBlockSchema = z.strictObject({
  yaml: z.string().trim().min(1).max(WORKFLOW_LIMITS.maxFileBytes),
  prompts: z.array(WorkflowPromptDraftSchema).max(WORKFLOW_LIMITS.maxSteps),
  /** Vì sao có từng bước. Chỉ để đọc. */
  why: z.array(z.strictObject({ step: StepIdSchema, reason: note })).max(WORKFLOW_LIMITS.maxSteps),
  /** Quy trình cũ → bước mới (R13); `to` rỗng = không bước nào làm việc đó. Người dùng không đưa quy trình cũ → rỗng. */
  map: rows,
  /** Có quy trình cũ: bước mới không ứng với bước cũ nào. */
  added: z.array(StepIdSchema).max(WORKFLOW_LIMITS.maxSteps).optional(),
  /** Có quy trình cũ: `full` = app làm được mọi bước; `partial` = còn bước người dùng phải tự làm. App kiểm lại (`mappingProblems`). */
  fit: z.enum(['full', 'partial']).optional(),
  /** Điều người dùng cần mà app chưa làm được. */
  missing: z.array(note).max(WORKFLOW_DRAFT_LIMITS.missing),
});
/** Quy trình không hợp để làm thành workflow (R13): chỉ có lý do, không có bản nháp. */
export const WorkflowUnfitBlockSchema = z.strictObject({ fit: z.literal('none'), reason: note });
export type WorkflowUnfitBlock = z.infer<typeof WorkflowUnfitBlockSchema>;

export type WorkflowDraftBlock = z.infer<typeof WorkflowDraftBlockSchema>;

/** `field`: chỗ sai trong khối, ví dụ `prompts.2.path` là đường dẫn của file thứ hai; rỗng = cả khối. */
export type WorkflowBlockProblem = BlockProblem | { reason: 'field'; field: string };
export type WorkflowBlockRead = { state: 'none' } | { state: 'broken'; problems: WorkflowBlockProblem[] } | { state: 'ready'; draft: WorkflowDraftBlock } | { state: 'unfit'; reason: string };

const fieldOf = (path: readonly PropertyKey[]): string => path.map((p) => (typeof p === 'number' ? p + 1 : String(p))).join('.');

/** Chỉ gọi với câu trả lời của agent ở lượt "Soạn workflow", không gọi với tin của người dùng. Khối sai khuôn thì hỏng cả khối. */
export function readWorkflowBlock(reply: string): WorkflowBlockRead {
  const json = readJsonBlock(reply, WORKFLOW_FENCE);
  if (json.state !== 'json') return json;
  // Kết luận "không hợp" xét theo khuôn riêng: kèm theo bản nháp là sai khuôn.
  if ((json.value as { fit?: unknown } | null)?.fit === 'none') {
    const none = WorkflowUnfitBlockSchema.safeParse(json.value);
    return none.success ? { state: 'unfit', reason: none.data.reason } : broken(none.error);
  }
  const r = WorkflowDraftBlockSchema.safeParse(json.value);
  return r.success ? { state: 'ready', draft: r.data } : broken(r.error);
}

/** Mỗi chỗ sai khuôn một lần. */
export function blockFields(error: z.ZodError): WorkflowBlockProblem[] {
  const fields = error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys.map((k) => fieldOf([...i.path, k])) : [fieldOf(i.path)]));
  return [...new Set(fields)].map((field) => ({ reason: 'field', field }));
}

const broken = (error: z.ZodError): WorkflowBlockRead => ({ state: 'broken', problems: blockFields(error) });

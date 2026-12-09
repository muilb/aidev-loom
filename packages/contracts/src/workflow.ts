// Workflow DSL — tập con Phase 1 (02 §3, F04 plan §1): đủ cho workflow built-in `chat` và form tham số (F02 R4).
// Phase sau mở rộng `uses` / trường bước bằng PR contracts riêng. Trường lạ → lỗi (`.strict()`, 02 §3.9b).
import { z } from 'zod';
import { AgentRefSchema, EffortSchema, ToolProfileSchema } from './agent.ts';

export const WORKFLOW_SCHEMA = 'aidev/workflow@1';

/** 02 §3.2: `[a-z0-9-]{2,40}`. */
export const WorkflowIdSchema = z.string().regex(/^[a-z0-9-]{2,40}$/);
export type WorkflowId = z.infer<typeof WorkflowIdSchema>;

/** Nguồn nạp (02 §3.9): built-in < user < project. */
export const WORKFLOW_SOURCES = ['built-in', 'user', 'project'] as const;
export const WorkflowSourceSchema = z.enum(WORKFLOW_SOURCES);
export type WorkflowSource = z.infer<typeof WorkflowSourceSchema>;

/** Giới hạn 02 §3.8 quy tắc 7. */
export const WORKFLOW_LIMITS = { maxSteps: 30, maxParams: 20, maxFileBytes: 64 * 1024 } as const;
/** `session.request` ≤ 20 000 ký tự (02 §2.1). */
export const MAX_REQUEST_CHARS = 20_000;

/** Tên tham số (khoá trong `params`). */
export const ParamNameSchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/);

/** Giá trị tham số đã validate (02 §3.4): string, integer, boolean, enum (string), list (string[]). */
export const ParamValueSchema = z.union([z.string().max(MAX_REQUEST_CHARS), z.number().int(), z.boolean(), z.array(z.string().max(1000)).max(200)]);
export type ParamValue = z.infer<typeof ParamValueSchema>;
export const ParamsSchema = z.record(ParamNameSchema, ParamValueSchema);
export type Params = z.infer<typeof ParamsSchema>;

const label = z.string().min(1).max(200);
const help = z.string().min(1).max(2000);
const common = { required: z.boolean().optional(), label: label.optional(), help: help.optional() };

/** Khai báo tham số (02 §3.4). */
export const ParamDeclSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('string'), ...common, default: z.string().optional(), pattern: z.string().min(1).max(500).optional() }),
  z.strictObject({ type: z.literal('integer'), ...common, default: z.number().int().optional() }),
  z.strictObject({ type: z.literal('boolean'), ...common, default: z.boolean().optional() }),
  z.strictObject({ type: z.literal('enum'), ...common, values: z.array(z.string().min(1).max(200)).min(1).max(100), default: z.string().optional() }),
  z.strictObject({ type: z.literal('list'), ...common, items: z.literal('string').optional(), default: z.array(z.string()).optional() }),
]);
export type ParamDecl = z.infer<typeof ParamDeclSchema>;

/** `input.request` (02 §3.2): mặc định `optional`. */
export const RequestModeSchema = z.enum(['required', 'optional', 'none']);
export type RequestMode = z.infer<typeof RequestModeSchema>;
export const WorkflowInputSchema = z.strictObject({ request: RequestModeSchema.optional(), label: label.optional(), help: help.optional() });

/** Budget khai báo ở workflow (02 §3.2, §14.2): chỉ đặt thấp hơn hoặc bằng trần app. */
export const WorkflowBudgetSchema = z.strictObject({
  tokens: z.number().int().positive().optional(),
  turns: z.number().int().positive().optional(),
  minutes: z.number().int().positive().optional(),
});

const AgentSpecSchema = z.union([
  z.string().regex(/^[a-z][a-z0-9-]{1,30}\/[^\s/]+$/),
  AgentRefSchema,
  z.array(z.union([z.string().regex(/^[a-z][a-z0-9-]{1,30}\/[^\s/]+$/), AgentRefSchema])).min(1).max(10),
]);

/** `with` của bước `agent` — tập con Phase 1 của F06 §4.1. Đúng một trong `prompt` / `prompt_file`. */
export const AgentStepWithSchema = z
  .strictObject({
    role: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
    profile: ToolProfileSchema,
    prompt: z.string().min(1).max(WORKFLOW_LIMITS.maxFileBytes).optional(),
    prompt_file: z.string().min(1).max(260).optional(),
    agent: AgentSpecSchema.optional(),
    effort: EffortSchema.optional(),
    max_turns: z.number().int().positive().max(1000).optional(),
  })
  .refine((w) => (w.prompt === undefined) !== (w.prompt_file === undefined), { message: 'prompt_xor_prompt_file' });

export const StepIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);

/** Bước Phase 1: chỉ `uses: agent`. `loop: input` = bước tương tác nhiều lượt của chat (F04 R2, plan §1). */
export const AgentStepSchema = z.strictObject({
  id: StepIdSchema,
  uses: z.literal('agent'),
  with: AgentStepWithSchema,
  loop: z.literal('input').optional(),
  when: z.string().min(1).max(200).optional(),
  timeout: z.number().int().positive().max(24 * 60).optional(),
});
export type AgentStep = z.infer<typeof AgentStepSchema>;

export const WorkflowSchema = z
  .strictObject({
    schema: z.literal(WORKFLOW_SCHEMA),
    id: WorkflowIdSchema,
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    input: WorkflowInputSchema.optional(),
    params: z.record(ParamNameSchema, ParamDeclSchema).optional(),
    workspace: z.enum(['worktree', 'none']).optional(),
    budget: WorkflowBudgetSchema.optional(),
    steps: z.array(AgentStepSchema).min(1).max(WORKFLOW_LIMITS.maxSteps),
  })
  .refine((w) => Object.keys(w.params ?? {}).length <= WORKFLOW_LIMITS.maxParams, { message: 'too_many_params', path: ['params'] })
  .refine((w) => new Set(w.steps.map((s) => s.id)).size === w.steps.length, { message: 'duplicate_step_id', path: ['steps'] });
export type Workflow = z.infer<typeof WorkflowSchema>;

/** `input.request` thực tế (mặc định `optional`). */
export function requestMode(w: Pick<Workflow, 'input'>): RequestMode {
  return w.input?.request ?? 'optional';
}

// Workflow DSL Phase 2 (02 §3.2–3.6): phong bì bước chung — `uses` là step type bất kỳ đã đăng ký, `with` validate theo
// `configSchema` của step type (khung validate ở `workflow-validate.ts`); `with` của `agent` khai ở đây (F06 §4.1).
// Trường lạ → lỗi (`.strict()`, 02 §3.9b).
import { z } from 'zod';
import { AgentRefSchema, EffortSchema, ToolProfileSchema } from './agent.ts';
import { parseWhen } from './workflow-expr.ts';
import { workflowFault } from './workflow-fault.ts';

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

/** `memory` của bước (F15 R14, R46): `off` hoặc mức. Vắng → mặc định theo project. */
export const MEMORY_LEVELS = ['lean', 'standard', 'deep'] as const;
export const StepMemorySchema = z.union([z.literal('off'), z.strictObject({ level: z.enum(MEMORY_LEVELS) })]);
export type StepMemory = z.infer<typeof StepMemorySchema>;

/** `skills` (F06 R2b): `off` (mặc định) | `all` | danh sách tên skill trong plugin snapshot. */
export const SkillsSchema = z.union([
  z.enum(['off', 'all']),
  z.array(z.string().regex(/^[\w.:-]{1,100}$/)).min(1).max(50),
]);
export type Skills = z.infer<typeof SkillsSchema>;

/** Phần code đã commit mà app đưa vào prompt (F06 R19): cả session, từ lần chạy trước của chính bước này, hoặc cả hai. */
export const StepChangesSchema = z.enum(['off', 'session', 'round', 'both']);

/** Tóm tắt session mà app dựng từ dữ liệu có sẵn rồi đưa vào prompt (F06 R21). */
export const StepSummarySchema = z.enum(['off', 'session']);

/**
 * `with` của bước `agent` (F06 §4.1). Đúng một trong `prompt` / `prompt_file`. `output_schema` là JSON Schema; kiểm
 * tập con strict (02 §3.8 quy tắc 9) ở T-06-15. `task_budget` chưa có (Q7-F06-7, đề xuất chưa thêm).
 */
export const AgentStepWithSchema = z
  .strictObject({
    role: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
    profile: ToolProfileSchema,
    prompt: z.string().min(1).max(WORKFLOW_LIMITS.maxFileBytes).optional(),
    prompt_file: z.string().min(1).max(260).optional(),
    agent: AgentSpecSchema.optional(),
    effort: EffortSchema.optional(),
    max_turns: z.number().int().positive().max(1000).optional(),
    memory: StepMemorySchema.optional(),
    continue_session: z.boolean().optional(),
    output_schema: z.record(z.string(), z.unknown()).optional(),
    /** Thêm khoá `notes` vào `output_schema` (F15 R34, `stepOutputSchema`). Khuôn tự viết có `notes` đúng dạng thì không cần. */
    notes: z.boolean().optional(),
    skills: SkillsSchema.optional(),
    project_instructions: z.boolean().optional(),
    changes: StepChangesSchema.optional(),
    summary: StepSummarySchema.optional(),
  })
  .refine((w) => (w.prompt === undefined) !== (w.prompt_file === undefined), { message: 'prompt_xor_prompt_file' });

export const StepIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
/** Tên step type: `agent`, `check`, `git.commit`… (02 §4). */
export const StepUsesSchema = z.string().max(40).regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/);

/** Điều kiện `when` (02 §3.6) — chuỗi phải parse được; tham chiếu kiểm ở khung validate (quy tắc 4). */
export const WhenSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((s) => parseWhen(s) !== null, { message: 'when_syntax' });

/**
 * `on_fail` (02 §3.3, §3.7): `stop` (mặc định) | `continue` | `ignore` (bước phụ: hỏng vì lý do nào của chính bước cũng đi tiếp) | nhảy lùi
 * kèm số lần tối đa và feedback.
 */
export const OnFailSchema = z.union([
  z.enum(['stop', 'continue', 'ignore']),
  z.strictObject({ goto: StepIdSchema, max_attempts: z.number().int().positive().max(20), feedback: z.enum(['findings', 'none']) }),
]);
export type OnFail = z.infer<typeof OnFailSchema>;

/** Gốc duy nhất của `fail_when`: output có khuôn của chính lần chạy này. */
export const STRUCTURED_ROOT = 'output.structured.';
/** `fail_when` (02 §3.6b): ngữ pháp như `when`; đối chiếu với `output_schema` ở `failWhenProblem`. */
export const FailWhenSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((s) => parseWhen(s)?.path.startsWith(STRUCTURED_ROOT) === true, { message: 'fail_when_syntax' });

const envelope = {
  id: StepIdSchema,
  when: WhenSchema.optional(),
  on_fail: OnFailSchema.optional(),
  /** Chỉ bước `agent` có `output_schema`, không `loop` (02 §3.8 quy tắc 10). */
  fail_when: FailWhenSchema.optional(),
  /** Phút; vắng → mặc định của step type. */
  timeout: z.number().int().positive().max(24 * 60).optional(),
  /** `loop: input` = bước tương tác nhiều lượt của chat (F04 R2); chỉ cho `agent`. */
  loop: z.literal('input').optional(),
};

/** Quy tắc 12 (02 §3.8), phần thấy được ở chính bước; phần bước sau lấy output ở `validateWorkflow`. */
function ignoreProblem(s: { uses: string; loop?: unknown; fail_when?: unknown; with?: Record<string, unknown> | undefined }): string | null {
  if (s.uses !== 'agent' || s.loop !== undefined) return 'ignore_agent_only';
  if (s.with?.['profile'] === 'workspace-write') return 'ignore_no_writes';
  return s.fail_when === undefined ? null : 'ignore_no_fail_when';
}

/** Bước `agent` với `with` đã có kiểu (F06 §4.1). */
export const AgentStepSchema = z.strictObject({ ...envelope, uses: z.literal('agent'), with: AgentStepWithSchema });
export type AgentStep = z.infer<typeof AgentStepSchema>;

/**
 * Phong bì bước chung (02 §3.3). `with` của `agent` kiểm ngay ở đây; step type khác kiểm theo `configSchema` đã đăng ký
 * (`validateWorkflow`, quy tắc 2).
 */
export const WorkflowStepSchema = z
  .strictObject({ ...envelope, uses: StepUsesSchema, with: z.record(z.string(), z.unknown()).optional() })
  .superRefine((s, ctx) => {
    if (s.uses === 'agent') {
      const r = AgentStepWithSchema.safeParse(s.with);
      for (const i of r.success ? [] : r.error.issues) ctx.addIssue({ code: 'custom', message: i.message, path: ['with', ...i.path], params: { fault: workflowFault(i, s.with ?? {}) } });
      // Quy tắc 11; phần `workspace` kiểm ở `workflowAgentIssues`.
      if (s.loop !== undefined && r.success && (r.data.changes ?? 'off') !== 'off') ctx.addIssue({ code: 'custom', message: 'changes_no_loop', path: ['with', 'changes'] });
      if (s.loop !== undefined && r.success && r.data.notes === true) ctx.addIssue({ code: 'custom', message: 'notes_no_loop', path: ['with', 'notes'] });
      if (s.loop !== undefined && r.success && (r.data.summary ?? 'off') !== 'off') ctx.addIssue({ code: 'custom', message: 'summary_no_loop', path: ['with', 'summary'] });
    } else if (s.loop !== undefined) ctx.addIssue({ code: 'custom', message: 'loop_agent_only', path: ['loop'] });
    const ignored = s.on_fail === 'ignore' ? ignoreProblem(s) : null;
    if (ignored) ctx.addIssue({ code: 'custom', message: ignored, path: ['on_fail'] });
    if (s.fail_when === undefined) return;
    const rule = s.uses !== 'agent' || s.loop !== undefined ? 'fail_when_agent_only' : s.with?.['output_schema'] === undefined ? 'fail_when_needs_schema' : null;
    if (rule) ctx.addIssue({ code: 'custom', message: rule, path: ['fail_when'] });
  });
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

/** Bước `agent` (đã qua `WorkflowStepSchema` nên `with` đúng `AgentStepWithSchema`). */
export function isAgentStep(s: WorkflowStep): s is AgentStep {
  return s.uses === 'agent';
}
export function agentSteps(w: { steps: readonly WorkflowStep[] }): AgentStep[] {
  return w.steps.filter(isAgentStep);
}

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
    /** Tên policy bổ sung — chỉ thêm quy tắc (02 §3.2, §8). */
    policy: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).optional(),
    steps: z.array(WorkflowStepSchema).min(1).max(WORKFLOW_LIMITS.maxSteps),
  })
  .refine((w) => Object.keys(w.params ?? {}).length <= WORKFLOW_LIMITS.maxParams, { message: 'too_many_params', path: ['params'] })
  .refine((w) => new Set(w.steps.map((s) => s.id)).size === w.steps.length, { message: 'duplicate_step_id', path: ['steps'] });
export type Workflow = z.infer<typeof WorkflowSchema>;

/** `input.request` thực tế (mặc định `optional`). */
export function requestMode(w: Pick<Workflow, 'input'>): RequestMode {
  return w.input?.request ?? 'optional';
}

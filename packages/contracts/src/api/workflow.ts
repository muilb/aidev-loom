// Query workflow (F02 §6, F05; Q8: Phase 1 chỉ danh sách built-in qua `workflow.list`).
import { z } from 'zod';
import { IsolationLevelSchema } from '../agent.ts';
import { IdSchema, TimestampSchema } from '../common.ts';
import {
  ParamDeclSchema,
  ParamNameSchema,
  ParamsSchema,
  RequestModeSchema,
  StepIdSchema,
  WorkflowIdSchema,
  WorkflowSchema,
  WorkflowSourceSchema,
} from '../workflow.ts';
import { endpoint } from './endpoint.ts';
import { AgentResolutionSchema } from './agents.ts';
import { BudgetSchema } from './session-views.ts';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Một dòng danh sách workflow của hộp thoại Session mới (F02 R3). */
export const WorkflowSummarySchema = z.strictObject({
  id: WorkflowIdSchema,
  title: z.string().min(1).max(200),
  description: z.string().max(2000).nullable(),
  source: WorkflowSourceSchema,
  stepCount: z.number().int().min(1).max(30),
  input: z.strictObject({ request: RequestModeSchema, label: z.string().max(200).optional(), help: z.string().max(2000).optional() }),
  params: z.record(ParamNameSchema, ParamDeclSchema),
  workspace: z.enum(['worktree', 'none']),
  /** Workflow nguồn sau ghi đè workflow cùng id (02 §3.9). */
  overridden: z.boolean(),
});
export type WorkflowSummary = z.infer<typeof WorkflowSummarySchema>;

const WorkflowRefInputSchema = z.strictObject({ id: WorkflowIdSchema, projectId: IdSchema.optional() });

/** Xem trước (F02 R6): bước, agent đã resolve, budget, mức cô lập, Jev, base. */
export const WorkflowPreviewSchema = z.strictObject({
  steps: z.array(z.strictObject({ id: StepIdSchema, uses: z.string().min(1).max(40), skipped: z.boolean(), auto: z.boolean() })).max(31),
  agents: z.array(AgentResolutionSchema).max(100),
  budget: BudgetSchema,
  budgetCap: BudgetSchema,
  isolationLevel: IsolationLevelSchema,
  /** Phase 1 luôn `off` (Jev từ Phase 3). */
  decisions: z.enum(['off', 'on', 'shadow']),
  /** null = workflow không có workspace. */
  base: z.strictObject({ ref: z.string().max(300), sha: z.string().regex(/^[0-9a-f]{40,64}$/), fetchedAt: TimestampSchema.nullable() }).nullable(),
});
export type WorkflowPreview = z.infer<typeof WorkflowPreviewSchema>;

export const workflowQueries = {
  'workflow.list': endpoint(z.strictObject({ projectId: IdSchema.optional() }), z.strictObject({ items: z.array(WorkflowSummarySchema).max(500) })),
  'workflow.get': endpoint(WorkflowRefInputSchema, z.strictObject({ workflow: WorkflowSchema, source: WorkflowSourceSchema, hash: sha256 })),
  'workflow.preview': endpoint(WorkflowRefInputSchema.extend({ params: ParamsSchema.default({}) }), WorkflowPreviewSchema),
} as const;

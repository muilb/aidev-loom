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
import { TeamRestrictSchema } from '../team.ts';
import { endpoint } from './endpoint.ts';
import { AgentResolutionSchema } from './agents.ts';
import { SessionBaseSchema } from './session.ts';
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

/**
 * Base của Xem trước (F02 R6, R7; F10 R1): `remote` = `origin/<branch>` (bản nhóm), `local` = branch local Owner chọn.
 * `stale`: lần fetch gần nhất lỗi → "base có thể cũ" (F10 R1c), chỉ có với `remote`. `configDiffersFromTeam`: `.aidev/`
 * ở commit cấu hình của base local khác bản nhóm (02 §3.9) → nhãn "cấu hình khác bản nhóm", ràng buộc nhóm vẫn áp;
 * base `remote` là bản nhóm nên luôn `false`. `fetchedAt` chỉ có với `remote` (base local không fetch).
 */
export const PreviewBaseSchema = z
  .strictObject({
    kind: z.enum(['remote', 'local']),
    ref: z.string().min(1).max(300),
    sha: z.string().regex(/^[0-9a-f]{40,64}$/),
    fetchedAt: TimestampSchema.nullable(),
    stale: z.boolean(),
    configDiffersFromTeam: z.boolean(),
  })
  .refine((b) => b.kind === 'local' || !b.configDiffersFromTeam, { message: 'remote_is_team_config', path: ['configDiffersFromTeam'] })
  .refine((b) => b.kind === 'remote' || (!b.stale && b.fetchedAt === null), { message: 'local_not_fetched', path: ['stale'] });
export type PreviewBase = z.infer<typeof PreviewBaseSchema>;

/** Cảnh báo không chặn của Xem trước (F02 R7): `.aidev/` ở working tree chưa commit / chưa push (02 §3.9). */
export const PREVIEW_WARNINGS = ['aidev_uncommitted'] as const;
export const PreviewWarningSchema = z.enum(PREVIEW_WARNINGS);
export type PreviewWarning = z.infer<typeof PreviewWarningSchema>;

/** Xem trước (F02 R6, R7): bước, agent đã resolve, budget, mức cô lập, Jev, base, cảnh báo, ràng buộc nhóm. */
export const WorkflowPreviewSchema = z.strictObject({
  steps: z.array(z.strictObject({ id: StepIdSchema, uses: z.string().min(1).max(40), skipped: z.boolean(), auto: z.boolean() })).max(31),
  agents: z.array(AgentResolutionSchema).max(100),
  budget: BudgetSchema,
  budgetCap: BudgetSchema,
  isolationLevel: IsolationLevelSchema,
  /** Phase 1 luôn `off` (Jev từ Phase 3). */
  decisions: z.enum(['off', 'on', 'shadow']),
  /** null = workflow không có workspace (hoặc không có project). */
  base: PreviewBaseSchema.nullable(),
  /** Không chặn; mỗi mã tối đa một lần. */
  warnings: z
    .array(PreviewWarningSchema)
    .max(PREVIEW_WARNINGS.length)
    .refine((w) => new Set(w).size === w.length, { message: 'duplicate_warning' }),
  /** Ràng buộc nhóm đang áp (02 §12.1, cùng kiểu với `project.config`); null = không có project. */
  teamRestrictions: TeamRestrictSchema.nullable(),
});
export type WorkflowPreview = z.infer<typeof WorkflowPreviewSchema>;

export const workflowQueries = {
  'workflow.list': endpoint(z.strictObject({ projectId: IdSchema.optional() }), z.strictObject({ items: z.array(WorkflowSummarySchema).max(500) })),
  'workflow.get': endpoint(WorkflowRefInputSchema, z.strictObject({ workflow: WorkflowSchema, source: WorkflowSourceSchema, hash: sha256 })),
  /** `base` vắng = mặc định `origin/<branch base>` (F10 R1); có `base` mà không có `projectId` → `invalid_input`. */
  'workflow.preview': endpoint(
    WorkflowRefInputSchema.extend({ params: ParamsSchema.default({}), base: SessionBaseSchema.optional() }).refine(
      (i) => i.base === undefined || i.projectId !== undefined,
      { message: 'base_needs_project', path: ['base'] },
    ),
    WorkflowPreviewSchema,
  ),
} as const;

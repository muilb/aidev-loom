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
  WhenSchema,
  WORKFLOW_LIMITS,
  WorkflowIdSchema,
  WorkflowSchema,
  WorkflowSourceSchema,
  type OnFail,
} from '../workflow.ts';
import { PrWorkflowRuleSchema } from '../pr-source.ts';
import { TeamRestrictSchema } from '../team.ts';
import { endpoint, ProviderIdSchema } from './endpoint.ts';
import { AgentResolutionSchema } from './agents.ts';
import { ExpectedWorkflowSchema, SessionBaseSchema } from './session.ts';
import { BudgetSchema } from './session-views.ts';
import { CommitShaSchema, WorkflowTrustStateSchema } from './trust.ts';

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
  /** Dùng được với session bắt đầu từ PR không (F10 R20); vắng = engine chưa điền. */
  fromPr: PrWorkflowRuleSchema.optional(),
  /**
   * Có dòng cùng `id` ở nguồn khác (02 §3.9, F05 R1): đúng cho **cả hai** dòng — dòng che và dòng bị che (AC-05-08).
   */
  overridden: z.boolean(),
  /** `false` = bị nguồn nạp sau che (built-in < user < project); chỉ thấy khi `workflow.list({includeShadowed: true})`. */
  effective: z.boolean(),
}).refine((w) => w.effective || w.overridden, { message: 'shadowed_must_be_overridden', path: ['effective'] });
export type WorkflowSummary = z.infer<typeof WorkflowSummarySchema>;

/**
 * File workflow của người dùng hoặc project bị bỏ qua khi nạp (F05 R1, 02 §3.9b): `invalid` = YAML hoặc schema sai, `unsupported_major` =
 * major app chưa hỗ trợ, `duplicate_id` = trùng `id` với file khác cùng nguồn, `too_large` = quá 02 §3.8 quy tắc 7,
 * `yml_extension` = file `.yml` của project có file `.yaml` cùng tên, app dùng file `.yaml` (F05 R3), `over_limit` = nằm ngoài `WORKFLOW_LIST_MAX` workflow đầu.
 * `major`: major file khai, chỉ có (và luôn có) với `unsupported_major`, để UI tự dựng câu "cần aidev hỗ trợ
 * workflow@<major>" theo ngôn ngữ của app. `message`: câu lý do ngắn của engine, một ngôn ngữ, dùng làm chi tiết. `file` và
 * `message` có chữ của repo: UI hiện như dữ liệu, không như markup.
 */
export const WORKFLOW_SKIP_REASONS = ['invalid', 'unsupported_major', 'duplicate_id', 'too_large', 'yml_extension', 'over_limit'] as const;
/** Số workflow nhiều nhất của một nguồn, và của một lần `workflow.list`. */
export const WORKFLOW_LIST_MAX = 500;
/** `source`: file của người dùng (T-05-19); vắng = file của project. */
const skippedBase = { file: z.string().min(1).max(1024), message: z.string().max(1000), source: z.literal('user').optional() };
export const WorkflowSkippedSchema = z.discriminatedUnion('reason', [
  z.strictObject({ ...skippedBase, reason: z.enum(WORKFLOW_SKIP_REASONS).exclude(['unsupported_major']) }),
  z.strictObject({ ...skippedBase, reason: z.literal('unsupported_major'), major: z.number().int().min(0).max(9999) }),
]);
export type WorkflowSkipped = z.infer<typeof WorkflowSkippedSchema>;

/** `source` vắng = dòng có hiệu lực; có `source` = xem đúng dòng của nguồn đó, kể cả dòng bị che (F05 R1, R5). */
const WorkflowRefInputSchema = z.strictObject({ id: WorkflowIdSchema, projectId: IdSchema.optional(), source: WorkflowSourceSchema.optional() });

/**
 * `on_fail` ở Xem trước (F05 R5), camelCase như các API khác: vắng trong YAML → `stop` (02 §3.3). Mũi tên `✕→ <goto>`
 * vẽ từ dạng object.
 */
export const PreviewOnFailSchema = z.union([
  z.enum(['stop', 'continue', 'ignore']),
  z.strictObject({ goto: StepIdSchema, maxAttempts: z.number().int().positive().max(20), feedback: z.enum(['findings', 'none']) }),
]);
export type PreviewOnFail = z.infer<typeof PreviewOnFailSchema>;

/** Đổi `on_fail` của YAML sang dạng Xem trước (dùng chung catalog và engine giả). */
export function previewOnFail(onFail: OnFail | undefined): PreviewOnFail {
  if (onFail === undefined) return 'stop';
  if (typeof onFail === 'string') return onFail;
  return { goto: onFail.goto, maxAttempts: onFail.max_attempts, feedback: onFail.feedback };
}

/**
 * Một bước ở Xem trước. `when`: chuỗi điều kiện như trong YAML (02 §3.6), null = không có. `skipped`: `when` sai với
 * tham số đang nhập (F02 R6). `auto`: bước tự chèn (02 §3.8 quy tắc 6), cùng hàm chèn với runner (INV-08).
 */
export const PreviewStepSchema = z.strictObject({
  id: StepIdSchema,
  uses: z.string().min(1).max(40),
  skipped: z.boolean(),
  auto: z.boolean(),
  when: WhenSchema.nullable(),
  onFail: PreviewOnFailSchema,
});
export type PreviewStep = z.infer<typeof PreviewStepSchema>;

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

/** `total` là số thật, `files` bị cắt ở `files` mục. */
export const PREVIEW_NOTICE_LIMITS = { notices: 100, files: 20, filePath: 1000 } as const;

/**
 * Lưu ý kèm chi tiết của Xem trước, không chặn (T-06-33). `warnings` chỉ có mã nên không nói được bước / file nào.
 * Tên file và nhãn là chữ của repo: UI hiện như dữ liệu, không như markup.
 */
export const PreviewNoticeSchema = z.discriminatedUnion('code', [
  /** Bước khai `max_turns` mà provider được chọn không áp được (AC-06-34). */
  z.strictObject({ code: z.literal('max_turns_unsupported'), stepId: StepIdSchema, provider: ProviderIdSchema }),
  /** File trong `.claude/` bị làm sạch hoặc bỏ khi tạo plugin snapshot (F06 R2b). */
  z
    .strictObject({
      code: z.literal('plugin_files_sanitized'),
      files: z.array(z.string().min(1).max(PREVIEW_NOTICE_LIMITS.filePath)).min(1).max(PREVIEW_NOTICE_LIMITS.files),
      total: z.number().int().positive(),
    })
    .refine((n) => n.total >= n.files.length, { message: 'total_below_files', path: ['total'] }),
  /** `when` so với nhãn mà bước `decide` không khai (F14 R17, `decideLabelWarnings`). */
  z.strictObject({ code: z.literal('unknown_decide_label'), stepId: StepIdSchema, decideStepId: StepIdSchema, label: z.string().max(200) }),
  /** Bước `git.pr` mà không chắc có bước `approval` chạy trước: PR có thể được tạo khi chưa có người duyệt (F12 R2d). */
  z.strictObject({ code: z.literal('pr_without_approval'), stepId: StepIdSchema }),
  /** Bước có `fail_when` mà khoá `findings` của khuôn không đọc được thành từng vấn đề (F06 R18). */
  z.strictObject({ code: z.literal('findings_not_used'), stepId: StepIdSchema }),
  /** Khoá `notes` của khuôn tự viết không đọc được thành ghi nhớ nên app không lưu (F15 R34). */
  z.strictObject({ code: z.literal('notes_not_used'), stepId: StepIdSchema }),
  /** Bước `on_fail: ignore` mà vai trò chưa có agent: session vẫn tạo được và sẽ bỏ qua bước này (02 §7.2). */
  z.strictObject({ code: z.literal('step_without_agent'), stepId: StepIdSchema, role: AgentResolutionSchema.shape.role }),
  /** Bước có `changes` đứng sau bước ghi file `after` mà giữa hai bước không có `git.commit`: phần vừa sửa có thể không nằm trong diff (F06 R19). */
  z.strictObject({ code: z.literal('changes_not_committed'), stepId: StepIdSchema, after: StepIdSchema }),
]);
export type PreviewNotice = z.infer<typeof PreviewNoticeSchema>;

/**
 * Bản workflow mà Xem trước đã đọc; `source` + `hash` gửi lại ở `session.create.expectedWorkflow`. `configSha`: commit đã tra
 * (base đã chọn, hoặc commit cấu hình mặc định); null = không có project. Workflow của project luôn có commit.
 */
export const PreviewWorkflowSchema = ExpectedWorkflowSchema.extend({ configSha: CommitShaSchema.nullable() }).refine(
  (w) => w.source !== 'project' || w.configSha !== null,
  { message: 'project_needs_commit', path: ['configSha'] },
);
export type PreviewWorkflow = z.infer<typeof PreviewWorkflowSchema>;

/** Xem trước (F02 R6, R7): bước, agent đã resolve, budget, mức cô lập, Jev, base, cảnh báo, ràng buộc nhóm. */
export const WorkflowPreviewSchema = z.strictObject({
  /** ≤ 30 bước khai báo + một `policy` kernel chèn trước mỗi `git.pr` (02 §3.8 quy tắc 6, 7). */
  steps: z.array(PreviewStepSchema).max(2 * WORKFLOW_LIMITS.maxSteps),
  agents: z.array(AgentResolutionSchema).max(100),
  /** Chỉ khi hỏi với `quick`: danh sách model còn đang đọc nên `agents` rỗng; hỏi lại không kèm `quick` để có phần này (T-12-74). */
  agentsPending: z.literal(true).optional(),
  /** Vai trò (`agents[].role`) của các bước nhận yêu cầu, nên nhận cả đính kèm (F18 R3, R12); vắng = engine chưa điền. */
  requestRoles: z.array(AgentResolutionSchema.shape.role).max(100).optional(),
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
  /** Lưu ý kèm chi tiết (T-06-33), không chặn; vắng = engine chưa điền. */
  notices: z.array(PreviewNoticeSchema).max(PREVIEW_NOTICE_LIMITS.notices).optional(),
  /** Ràng buộc nhóm đang áp (02 §12.1, cùng kiểu với `project.config`); null = không có project. */
  teamRestrictions: TeamRestrictSchema.nullable(),
  /** `workflow` và `trust` luôn đi cùng nhau; vắng cả hai = engine chưa điền (T-05-09). */
  workflow: PreviewWorkflowSchema.optional(),
  /** Tin cậy của đúng bản ở `workflow` (F12 R2d); `untrusted` → `session.create` sẽ trả `trust_required`. */
  trust: WorkflowTrustStateSchema.optional(),
})
  .refine((p) => p.agentsPending === undefined || p.agents.length === 0, { message: 'pending_without_agents', path: ['agents'] })
  .refine((p) => (p.workflow === undefined) === (p.trust === undefined), { message: 'workflow_with_trust', path: ['trust'] })
  .refine((p) => p.workflow === undefined || (p.workflow.source !== 'built-in') === (p.trust !== 'not_required'), {
    message: 'trust_not_for_built_in',
    path: ['trust'],
  });
export type WorkflowPreview = z.infer<typeof WorkflowPreviewSchema>;

export const workflowQueries = {
  /**
   * `includeShadowed` vắng / false: chỉ dòng có hiệu lực (hộp thoại F02); true: cả dòng bị che (màn Workflows, F05 R1).
   * `base` (F02 R7): đọc workflow của project ở base này, vắng = commit cấu hình mặc định; cần `projectId`.
   */
  'workflow.list': endpoint(
    z
      .strictObject({ projectId: IdSchema.optional(), includeShadowed: z.boolean().optional(), base: SessionBaseSchema.optional() })
      .refine((i) => i.base === undefined || i.projectId !== undefined, { message: 'base_needs_project', path: ['base'] }),
    z.strictObject({
      items: z.array(WorkflowSummarySchema).max(WORKFLOW_LIST_MAX),
      /** File workflow của người dùng và của project bị bỏ qua, để màn Workflows cảnh báo; `[]` = không có, vắng = engine chưa điền. */
      skipped: z.array(WorkflowSkippedSchema).max(500).optional(),
    }),
  ),
  'workflow.get': endpoint(WorkflowRefInputSchema, z.strictObject({ workflow: WorkflowSchema, source: WorkflowSourceSchema, hash: sha256 })),
  /**
   * `base` vắng = mặc định `origin/<branch base>` (F10 R1); có `base` mà không có `projectId` → `invalid_input`. `quick`: phần agent phải
   * chờ danh sách model thì trả ngay phần còn lại, kèm `agentsPending`.
   */
  'workflow.preview': endpoint(
    WorkflowRefInputSchema.extend({ params: ParamsSchema.default({}), base: SessionBaseSchema.optional(), quick: z.literal(true).optional(), /** Session sẽ bắt đầu từ một PR: chọn agent theo F10 R20. */ fromPr: z.literal(true).optional() }).refine(
      (i) => i.base === undefined || i.projectId !== undefined,
      { message: 'base_needs_project', path: ['base'] },
    ),
    WorkflowPreviewSchema,
  ),
} as const;

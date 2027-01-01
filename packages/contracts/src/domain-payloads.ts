// Payload theo loại event miền (F13 R1, plan F13 §1, §6 mục 3). Chỉ khai các loại R1 nêu trường; loại khác chưa có
// kiểu riêng (`DomainEventPayloads[T] = Record<string, unknown>`). T-13-02 gõ `EventInput` theo map này để emitter sai
// trường lỗi lúc biên dịch; T-13-12 kiểm payload của event đã ghi bằng `DOMAIN_EVENT_PAYLOAD_SCHEMAS`.
// Loại Phase 1 đã ghi (budget_changed, key_*, trust_*, chat_*, agent_compacted, agent_rate_limited, project_updated)
// khai đúng trường mà code hiện ghi.
// Loại có schema của feature chủ (check_result, policy_result, decision_*, tool_blocked, agent_handoff, base_conflict,
// settings_changed) thì import, không khai lại;
// `finding_dismissed` (F07) thêm vào map khi PR contract của F07 vào `main`.
import { z } from 'zod';
import { AuditFilterSchema, CLEANUP_KINDS } from './api/audit.ts';
import { ChecksDraftTestedPayloadSchema } from './api/checks-draft.ts';
import { AgentChoiceSchema, ProviderIdSchema } from './api/endpoint.ts';
import { BudgetSchema, type DomainEventType } from './api/session-views.ts';
import { CommitShaSchema, TrustRequiredPayloadSchema, UserWorkflowPathSchema, WorkflowTrustPathSchema } from './api/trust.ts';
import { AttachmentsSentPayloadSchema } from './attachment.ts';
import { AuditKeyIdSchema } from './audit.ts';
import { BOARD_EVENT_PAYLOAD_SCHEMAS } from './board/events.ts';
import { CheckResultPayloadSchema, PolicyResultPayloadSchema } from './checks.ts';
import { IdSchema, TimestampSchema } from './common.ts';
import { DecisionEscalatedPayloadSchema, DecisionMadePayloadSchema } from './decide.ts';
import { AgentHandoffPayloadSchema, ToolBlockedPayloadSchema } from './event-payloads.ts';
import { REVIEWER_KEY } from './finding.ts';
import { MEMORY_NOTE_ORIGINS } from './memory-notes.ts';
import { PrReviewPostedPayloadSchema } from './pr-review-post.ts';
import { ROLES_YAML_MAX } from './roles.ts';
import { SettingsChangedPayloadSchema } from './settings.ts';
import { StepIdSchema, WORKFLOW_LIMITS, WorkflowIdSchema } from './workflow.ts';
import { BaseConflictPayloadSchema, PrFeedbackGivenPayloadSchema, PrUpdatedPayloadSchema } from './workspace.ts';

const count = z.number().int().nonnegative();
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const shortText = z.string().min(1).max(500);
/** Vai trò của chuỗi agent: vai trò gốc hoặc vai trò tuỳ chỉnh (01 §3.3). */
const role = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);

export const DOMAIN_EVENT_PAYLOAD_SCHEMAS = {
  agent_fallback: z.strictObject({
    role, from: AgentChoiceSchema, to: AgentChoiceSchema, reason: shortText,
    /** Reviewer của bước `review`, khoá `<bước>#<thứ tự>` (`reviewerKey`): chỉ reviewer đó đổi agent. Vắng = đổi cho cả vai trò. */
    reviewer: z.string().regex(REVIEWER_KEY).optional(),
    /** Mục trong chuỗi bị bỏ qua vì lượt có ảnh mà model không nhận ảnh (F18 R11). Vắng = không có. */
    skipped: z.array(z.strictObject({ agent: AgentChoiceSchema, reason: z.literal('no_image') })).min(1).optional(),
  }),
  loop_iteration: z.strictObject({
    iteration: count, cause: z.string().min(1).max(64), fromStep: StepIdSchema, toStep: StepIdSchema, count, max: count,
  }),
  check_result: CheckResultPayloadSchema,
  policy_result: PolicyResultPayloadSchema,
  checks_draft_tested: ChecksDraftTestedPayloadSchema,
  decision_made: DecisionMadePayloadSchema,
  decision_escalated: DecisionEscalatedPayloadSchema,
  tool_blocked: ToolBlockedPayloadSchema,
  agent_handoff: AgentHandoffPayloadSchema,
  base_conflict: BaseConflictPayloadSchema,
  settings_changed: SettingsChangedPayloadSchema,
  /** `retryAt` = mốc hết chờ (code Phase 1 ghi; `service-agents` đọc để tính `rateLimitedUntil`). */
  agent_rate_limited: z.strictObject({
    provider: ProviderIdSchema, model: z.string().min(1).max(200), waitMs: count, retryAt: TimestampSchema,
  }),
  repo_lock_wait: z.strictObject({ projectId: IdSchema, waitedMs: count, holder: z.string().min(1).max(200) }),
  /** Ba event ghi nhớ chỉ có mã và số đếm, không có chữ của ghi nhớ (ADR-043). `batchId`: lần tạo PR bài học (`memory_batches`). */
  /** `extra`: số ghi nhớ bị bỏ vì session đã đủ (F15 R34), lúc đó `count` có thể là 0. `stepRunId` vắng = không do bước nào. */
  memory_noted: z.strictObject({ count, by: z.enum(MEMORY_NOTE_ORIGINS), extra: count.positive().optional(), sawLessons: z.literal(true).optional(), stepRunId: IdSchema.optional() }),
  memory_lessons_chosen: z.strictObject({ batchId: IdSchema.optional(), chosen: count, dropped: count }),
  memory_committed: z.strictObject({ sha: CommitShaSchema, entryIds: z.array(z.string().min(1).max(200)).max(500), batchId: IdSchema.optional() }),
  memory_consolidate_skipped: z.strictObject({ reason: z.string().min(1).max(64), stepRunId: IdSchema.optional() }),
  trust_required: TrustRequiredPayloadSchema,
  /**
   * `project.trust` ghi `commandsHash`; `workflow.trust` ghi `workflow` (T-05-09). Mỗi event đúng một phần, để tin cậy một
   * workflow không bị đọc thành đã tin cậy lệnh. Danh sách prompt có thể quá 8 KB (R2) nên chỉ ghi số file và `filesHash`
   * (`workflowFilesHashInput`); nội dung xem lại được ở `configSha`. Workflow của người dùng chỉ ghi ở đây khi có file của repo
   * được tin cậy cùng lúc (`file` dưới `workflows/`), luôn kèm `workflow_saved`. `commands`, `roles`: số file lệnh, số file
   * hướng dẫn của vai trò; vắng = không có (T-05-14, T-12-66).
   */
  trust_granted: z.union([
    z.strictObject({ projectId: IdSchema, commandsHash: hex64, configSha: CommitShaSchema.nullable() }),
    z.strictObject({
      projectId: IdSchema,
      configSha: CommitShaSchema,
      workflow: z.strictObject({
        id: WorkflowIdSchema, file: z.union([WorkflowTrustPathSchema, UserWorkflowPathSchema]), hash: hex64, prompts: count.max(WORKFLOW_LIMITS.maxSteps),
        commands: count.max(WORKFLOW_LIMITS.maxSteps).optional(), roles: count.max(ROLES_YAML_MAX).optional(), filesHash: hex64,
      }),
    }),
  ]),
  chat_context_reset: z.strictObject({
    stepRunId: IdSchema, reason: z.enum(['sdk_session_lost', 'provider_changed', 'no_sdk_session']),
  }),
  chat_agent_changed: z.strictObject({ from: AgentChoiceSchema, to: AgentChoiceSchema }),
  /** Code Phase 1 ghi thêm `stepRunId`; SDK có thể không báo `postTokens` / `durationMs` → `null`. */
  agent_compacted: z.strictObject({
    stepRunId: IdSchema, trigger: z.enum(['auto', 'manual']), preTokens: count, postTokens: count.nullable(), durationMs: count.nullable(),
  }),
  attachments_sent: AttachmentsSentPayloadSchema,
  data_cleanup: z.strictObject({ kind: z.enum(CLEANUP_KINDS), items: count, bytes: count }),
  key_rotated: z.strictObject({ fromKeyId: AuditKeyIdSchema, toKeyId: AuditKeyIdSchema, proof: hex64 }),
  key_reset: z.strictObject({ lostKeyId: AuditKeyIdSchema, toKeyId: AuditKeyIdSchema, reason: z.string().min(1).max(500) }),
  budget_changed: z.strictObject({ from: BudgetSchema, to: BudgetSchema, reason: z.enum(['ask', 'resume']) }),
  /** R1 ghi `{fields}`; code Phase 1 ghi tên trường kèm giá trị trước / sau (khoá của `changes` là các trường đổi). */
  project_updated: z.strictObject({
    projectId: IdSchema,
    changes: z.record(z.string().min(1).max(64), z.strictObject({ before: z.string().nullable(), after: z.string() })),
  }),
  /** `hash` băm chữ gốc và các prompt (`workflowDraftHashInput`). `confirmed` = người dùng xác nhận bản sửa ngoài app (T-05-25). */
  workflow_saved: z.strictObject({ id: WorkflowIdSchema, hash: hex64, cause: z.enum(['editor', 'confirmed']) }),
  workflow_deleted: z.strictObject({ id: WorkflowIdSchema, hash: hex64 }),
  audit_exported: z.strictObject({ filter: AuditFilterSchema, count, includeTranscripts: z.boolean() }),
  pr_updated: PrUpdatedPayloadSchema,
  pr_feedback_given: PrFeedbackGivenPayloadSchema,
  pr_review_posted: PrReviewPostedPayloadSchema,
  ...BOARD_EVENT_PAYLOAD_SCHEMAS,
} as const satisfies Partial<Record<DomainEventType, z.ZodType>>;

type Declared = typeof DOMAIN_EVENT_PAYLOAD_SCHEMAS;
/** Kiểu payload theo loại event; loại chưa khai = object tuỳ ý (vẫn ≤ 8 KB, R2). */
export type DomainEventPayloads = {
  [T in DomainEventType]: T extends keyof Declared ? z.infer<Declared[T]> : Record<string, unknown>;
};

/** Schema payload của một loại event, `undefined` khi loại đó chưa khai. */
export function domainEventPayloadSchema(type: DomainEventType): z.ZodType | undefined {
  return (DOMAIN_EVENT_PAYLOAD_SCHEMAS as Partial<Record<DomainEventType, z.ZodType>>)[type];
}

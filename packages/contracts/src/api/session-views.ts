// Dữ liệu session trả qua Engine API (02 §2.1, F01 §6, F03 §6, F04 §6). Chỉ đọc: UI hiển thị nguyên văn, không tự tính lại.
import { z } from 'zod';
import { AgentEventSchema, IsolationLevelSchema } from '../agent.ts';
import { ATTACHMENT_LIMITS, AttachmentRefSchema, ATTACHMENTS_PER_INPUT } from '../attachment.ts';
import { IdSchema, TimestampSchema } from '../common.ts';
import { DecisionBudgetSchema, DecisionUsageTotalsSchema } from '../decide.ts';
import { MemoryUsageTotalsSchema } from '../memory.ts';
import { SessionFailReasonSchema, SessionStateSchema, WaitingForSchema } from '../session.ts';
import { ParamsSchema, StepIdSchema, WorkflowIdSchema, WorkflowSourceSchema } from '../workflow.ts';
import { PrStartSchema } from '../session-base-pin.ts';
import { AidevBranchSchema, BaseBranchSchema } from '../workspace.ts';
import { CommitShaSchema } from './trust.ts';
import { AgentChoiceSchema, ProviderIdSchema } from './endpoint.ts';

const count = z.number().int().nonnegative();

/**
 * Ngân sách của session (02 §14.2). `minutes: null` = không giới hạn phút (chat). `decisions` = ngân sách quyết định
 * riêng (F14 R19); vắng = mặc định `DEFAULT_DECISION_BUDGET`.
 */
export const BudgetSchema = z.strictObject({ tokens: count, turns: count, minutes: count.nullable(), decisions: DecisionBudgetSchema.optional() });
export type Budget = z.infer<typeof BudgetSchema>;

/**
 * Usage cộng dồn của session (gồm con, INV-09). `tokens` = token tính budget (`budgetTokens`, 02 §14.2);
 * bốn loại token để hiển thị riêng (F06 R4). `costUsd` vắng = provider không báo (UI hiện "—").
 */
export const SessionUsageSchema = z.strictObject({
  tokens: count,
  turns: count,
  minutes: z.number().nonnegative(),
  inputTokens: count,
  outputTokens: count,
  cacheReadTokens: count,
  cacheWriteTokens: count,
  costUsd: z.number().nonnegative().optional(),
  /** Token Jev tính riêng, không cộng vào `tokens` (F14 R19, 02 §14.2). */
  decision: DecisionUsageTotalsSchema.optional(),
  /** Chi phí memory tách riêng (F15 R47); `*Est` là ước lượng, không cộng vào `tokens`. */
  memory: MemoryUsageTotalsSchema.optional(),
});
export type SessionUsage = z.infer<typeof SessionUsageSchema>;

/**
 * Lý do một session đang `queued`, hoặc đang `running` mà bước phải chờ: lượt agent (`provider` / `rate_limited`, T-12-24)
 * hoặc khoá của check (`exclusive_check`, T-08-17) (F01 R6, F03 R1b, F08 R2b; 02 §5, §6.1, §11, §14.1).
 */
export const QueueReasonSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('slots'), running: count, max: count }),
  z.strictObject({ kind: z.literal('project_slots'), running: count, max: count }),
  z.strictObject({ kind: z.literal('fanout'), running: count, max: count }),
  z.strictObject({ kind: z.literal('provider'), provider: ProviderIdSchema, running: count, max: count }),
  /**
   * `check`, `sessionSeq` = check và số session đang giữ khoá `exclusive` (`CheckRunRequest.onWait`), không phải của session
   * này. `sessionSeq: null` = Self-test của project (F08 R7) đang giữ khoá.
   */
  z.strictObject({ kind: z.literal('exclusive_check'), check: z.string().min(1).max(100), sessionSeq: z.number().int().positive().nullable() }),
  z.strictObject({ kind: z.literal('rate_limited'), provider: ProviderIdSchema, retryAt: TimestampSchema }),
]);
export type QueueReason = z.infer<typeof QueueReasonSchema>;

export const WorkflowRefSchema = z.strictObject({
  id: WorkflowIdSchema,
  title: z.string().min(1).max(200),
  source: WorkflowSourceSchema,
  /** SHA-256 hex của snapshot (02 §3.10). */
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

export const SessionTitleSchema = z.string().trim().min(1).max(200);

/** `app_quit` = "Dừng ở ranh giới bước rồi thoát" (F16 R18). Cột `sessions.pause_reason` (migration 003). */
export const PAUSE_REASONS = ['user', 'app_quit'] as const;
export const PauseReasonSchema = z.enum(PAUSE_REASONS);
export type PauseReason = z.infer<typeof PauseReasonSchema>;

/** Số file xung đột trả kèm ở header (đủ cho tooltip); danh sách đầy đủ ở `session.diff` / F10. */
export const SESSION_GIT_CONFLICTS_SHOWN = 5;

/**
 * Khối git ở header session (F03 R1c, F10 §6): branch `aidev/…`, base đã chốt lúc tạo, "base có thể cũ" (`stale`),
 * base đã tiến / xung đột (R5b) và PR / lần đẩy gần nhất. Engine dựng từ `sessions.workspace_json`; UI hiển thị nguyên văn.
 */
export const SessionGitViewSchema = z.strictObject({
  branch: AidevBranchSchema,
  baseBranch: BaseBranchSchema,
  baseRef: z.string().min(1).max(263),
  baseSha: CommitShaSchema,
  /** Lần fetch base thành công gần nhất; null khi base local. */
  fetchedAt: TimestampSchema.nullable(),
  stale: z.boolean(),
  baseStatus: z
    .strictObject({
      aheadBy: z.number().int().positive(),
      conflicts: z.array(z.string().min(1).max(1000)).max(SESSION_GIT_CONFLICTS_SHOWN),
      moreConflicts: count,
    })
    .nullable(),
  /**
   * Chỉ `https://` (để UI mở được bằng trình duyệt). URL PR / compare khác scheme (ví dụ remote `http://` nội bộ, F10)
   * → engine (T-03-08) trả `null` thay vì làm hỏng cả `session.get`; UI khi đó hiện text từ event `pr_created`.
   */
  prUrl: z.url({ protocol: /^https$/ }).max(2000).nullable(),
  pushedSha: CommitShaSchema.nullable(),
});
export type SessionGitView = z.infer<typeof SessionGitViewSchema>;

/** `session.get` (F03 §6) — một session đầy đủ cho header + điều khiển. */
export const SessionDetailSchema = z.strictObject({
  id: IdSchema,
  seq: z.number().int().positive(),
  title: SessionTitleSchema,
  projectId: IdSchema.nullable(),
  parentId: IdSchema.nullable(),
  workflow: WorkflowRefSchema,
  request: z.string().nullable(),
  params: ParamsSchema,
  state: SessionStateSchema,
  stateReason: SessionFailReasonSchema.nullable(),
  waitingFor: WaitingForSchema.nullable(),
  queueReason: QueueReasonSchema.nullable(),
  resumable: z.boolean(),
  currentStepId: StepIdSchema.nullable(),
  iteration: z.number().int().positive(),
  budget: BudgetSchema,
  usage: SessionUsageSchema,
  /** Agent hiện tại của bước đang chạy / của chat (F04 R6); null khi chưa resolve. */
  agent: AgentChoiceSchema.nullable(),
  /**
   * `agent` chạy không bị giới hạn đọc nhờ `allowUnscopedProviders` (cùng nghĩa `AgentResolution.unscoped`, AC-06-18) →
   * header session hiện nhãn cảnh báo. Vắng = không cần nhãn (hoặc engine chưa điền). Chỉ có khi `agent` khác null.
   */
  agentUnscoped: z.literal(true).optional(),
  isolationLevel: IsolationLevelSchema,
  pinned: z.boolean(),
  archived: z.boolean(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  endedAt: TimestampSchema.nullable(),
  /**
   * Phase 2 (T-03-05): lý do `paused` (null khi không `paused`) và khối git (null khi session không có workspace).
   * Tuỳ chọn để engine Phase 1 và fake chưa điền vẫn hợp lệ; vắng = chưa biết, UI ẩn phần đó.
   */
  pauseReason: PauseReasonSchema.nullable().optional(),
  git: SessionGitViewSchema.nullable().optional(),
  /** `session.pause` đã nhận, chờ hết bước đang chạy (F03 R1): chỉ `true` khi `running`. Vắng = chưa biết. */
  pausePending: z.boolean().optional(),
  /** Approval `pending` mà session đang chờ (F03 R3), đọc bằng `approval.get`; null = không có. Vắng = chưa biết. */
  pendingApprovalId: IdSchema.nullable().optional(),
  /** Đính kèm của yêu cầu; với chat là của mọi tin, mới nhất trước (F18 §6, R20). Vắng = không có. */
  attachments: z.array(AttachmentRefSchema).min(1).max(ATTACHMENT_LIMITS.listed).optional(),
  /** Session bắt đầu từ PR (F10 R17): "Chạy lại" mở lại màn chọn với PR đó, và màn session biết PR đã có commit mới chưa. Vắng = không phải. */
  fromPr: PrStartSchema.pick({ prUrl: true, number: true, headSha: true, cardId: true }).optional(),
}).refine((s) => s.agentUnscoped === undefined || s.agent !== null, { message: 'unscoped_needs_agent', path: ['agentUnscoped'] });
export type SessionDetail = z.infer<typeof SessionDetailSchema>;

/** Một dòng trong cây sidebar (F01 §6). Con chỉ sâu một mức (fanout độ sâu 1, 02 §14.1). */
const sessionNodeShape = {
  id: IdSchema,
  seq: z.number().int().positive(),
  title: SessionTitleSchema,
  workflowId: WorkflowIdSchema,
  workflowTitle: z.string().min(1).max(200),
  state: SessionStateSchema,
  waitingFor: WaitingForSchema.nullable(),
  queueReason: QueueReasonSchema.nullable(),
  /**
   * F01 §6 (Owner duyệt 2026-12-10): `stateReason?`, `resumable`. Cùng tên và kiểu với `SessionDetail`: lý do của
   * `failed` (02 §13) và cờ chạy tiếp, để banner "session bị gián đoạn" (F16 R20) đọc từ cây mà không gọi `session.get`.
   * Engine luôn điền `resumable` (`failInfo(row)` ở `session.get`, topic `sessions`, `session.tree`; #117).
   */
  stateReason: SessionFailReasonSchema.nullable().optional(),
  resumable: z.boolean(),
  childCount: count,
  /** Có con cháu đang cần người (chấm cam ở cha, F01 R6). */
  needsYouDescendant: z.boolean(),
  pinned: z.boolean(),
  archived: z.boolean(),
  updatedAt: TimestampSchema,
  branch: z.string().max(255).nullable(),
  prUrl: z.url({ protocol: /^https$/ }).nullable(),
  /**
   * Cùng giá trị với `SessionDetail.pauseReason` (T-16-32): banner R20 đếm session dừng vì thoát app từ cây, không gọi
   * `session.get` từng session. Tuỳ chọn như ở `SessionDetail` (vắng = engine chưa điền).
   */
  pauseReason: PauseReasonSchema.nullable().optional(),
};
export const SessionNodeChildSchema = z.strictObject(sessionNodeShape);
export const SessionNodeSchema = z.strictObject({ ...sessionNodeShape, children: z.array(SessionNodeChildSchema).max(500).optional() });
export type SessionNode = z.infer<typeof SessionNodeSchema>;

/**
 * Badge sức khoẻ project (F12 R22, F01 R3b). Phase 1 chỉ `identityMissing` có thể `true`. `teamConfigDiffers` là badge ⓘ
 * (thông tin, "cấu hình local khác bản nhóm"), không phải ⚠: UI không tính vào số cảnh báo.
 */
export const ProjectHealthSchema = z.strictObject({
  trustRequired: z.boolean(),
  requiresUpdate: z.boolean(),
  fetchStale: z.boolean(),
  identityMissing: z.boolean(),
  teamConfigDiffers: z.boolean(),
});
/** Khoá badge ⓘ (không phải cảnh báo). */
export const PROJECT_HEALTH_INFO_KEYS = ['teamConfigDiffers'] as const;
export type ProjectHealth = z.infer<typeof ProjectHealthSchema>;

/** Phần dữ liệu tối thiểu của project trong cây session. */
export const ProjectBriefSchema = z.strictObject({ id: IdSchema, name: z.string().min(1).max(200), path: z.string().min(1).max(4096) });
export type ProjectBrief = z.infer<typeof ProjectBriefSchema>;

export const TURN_NOTES = { count: 20, chars: 1200 } as const;
/**
 * Một mục transcript (F03 R4). `agent` = event provider đã che secret (INV-12); `user` = tin nhắn người dùng; `turn` = mở lượt
 * (thẻ lượt, F06 §5). `turn.unscoped`: lượt này chạy không bị giới hạn đọc nhờ `allowUnscopedProviders` (cùng nghĩa
 * `AgentResolution.unscoped`, AC-06-18), tính lúc mở lượt; vắng = không cần nhãn (transcript cũ không có trường này).
 * `turn.notes`: điều app cần báo cho người xem về đầu vào của lượt, như file nhạy cảm bị bỏ khỏi `context` của bước `review` (F07 R1b);
 * không phải lời của agent. Vắng = không có gì.
 */
export const TranscriptItemSchema = z.union([
  z.strictObject({ type: z.literal('user'), text: z.string(), attachments: z.array(AttachmentRefSchema).min(1).max(ATTACHMENTS_PER_INPUT).optional() }),
  z.strictObject({
    type: z.literal('turn'), agent: AgentChoiceSchema, unscoped: z.literal(true).optional(),
    notes: z.array(z.string().min(1).max(TURN_NOTES.chars)).min(1).max(TURN_NOTES.count).optional(),
    /** Đính kèm của các tin trước mà phiên mới của hãng chưa thấy (F18 R16), để báo và cho đính kèm lại. */
    unseen: z.array(AttachmentRefSchema).min(1).max(ATTACHMENT_LIMITS.listed).optional(),
  }),
  AgentEventSchema,
]);
export const TranscriptEntrySchema = z.strictObject({
  /** Vị trí ổn định trong transcript của session (dùng làm key, so thứ tự). */
  id: z.string().min(1).max(128),
  stepRunId: IdSchema,
  turn: z.number().int().positive(),
  ts: TimestampSchema,
  item: TranscriptItemSchema,
});
export type TranscriptEntry = z.infer<typeof TranscriptEntrySchema>;

/** Event miền — danh sách đóng của F13 R1 (mở rộng qua ADR + PR contracts). Kernel chỉ ghi các tên này. */
export const DOMAIN_EVENT_TYPES = [
  'session_created', 'session_state', 'step_started', 'step_finished', 'agent_turn', 'tool_blocked', 'check_result',
  'policy_result', 'approval_requested', 'approval_decided', 'policy_override', 'budget_exceeded', 'workspace_created',
  'pushed', 'pr_created', 'settings_changed', 'project_registered', 'workflow_saved', 'agent_fallback', 'loop_iteration',
  'finding_dismissed', 'finding_reopened', 'decision_made', 'decision_escalated', 'agent_rate_limited', 'repo_lock_wait',
  'base_conflict', 'memory_noted', 'memory_lessons_chosen', 'memory_committed', 'memory_consolidate_skipped',
  'trust_required', 'trust_granted', 'chat_context_reset', 'chat_agent_changed', 'agent_compacted', 'agent_handoff', 'data_cleanup', 'key_rotated',
  'key_reset', 'budget_changed', 'project_updated', 'project_removed', 'workflow_deleted', 'audit_exported',
  'checks_draft_tested',
  'board_card_accepted', 'board_card_claimed', 'board_card_released', 'board_station_changed', 'board_drafts_sent', 'board_draft_created', 'board_notes_sent', 'board_lessons_chosen', 'pr_updated', 'pr_feedback_given', 'pr_review_posted', 'attachments_sent',
] as const;
export type DomainEventType = (typeof DOMAIN_EVENT_TYPES)[number];

/** Actor của event miền (F13 R2): `user | agent:<role> | system | check`. */
export const EVENT_ACTOR_PATTERN = /^(user|system|check|agent:[a-z][a-z0-9_-]{0,63})$/;
export type EventActor = 'user' | 'system' | 'check' | `agent:${string}`;
export const EventActorSchema = z.custom<EventActor>(
  (v) => typeof v === 'string' && EVENT_ACTOR_PATTERN.test(v),
  { message: 'actor phải là user | agent:<role> | system | check' },
);

/** Event miền đã commit (02 §10.1 `events`), không gồm hash/mac. `id` = `events.id` (số nguyên tăng dần). */
export const DomainEventViewSchema = z.strictObject({
  id: z.number().int().positive(),
  ts: TimestampSchema,
  sessionId: IdSchema.nullable(),
  type: z.enum(DOMAIN_EVENT_TYPES),
  actor: EventActorSchema,
  payload: z.unknown(),
});
export type DomainEventView = z.infer<typeof DomainEventViewSchema>;

// Đọc bảng `sessions` (02 §10.1) thành dữ liệu của Engine API (`SessionDetail`, `SessionNode`) và đẩy topic.
import {
  ApiFailure, apiError, DEFAULT_DECISION_BUDGET, type AgentChoice, type Budget, type Db, type DecisionUsageTotals, type MemoryUsageTotals, type QueueReason, type SessionDetail,
  type PauseReason, type SessionFailReason, type SessionNode, type SessionState, type SessionUsage, type WaitingFor, type WorkflowSource, type WorkspacePin,
} from '@aidev/contracts';
import type { KernelRouter } from '../services.ts';
import { nodeLinks, PR_OUTPUT_SQL, sessionGit } from './git-view.ts';
import { runsUnscoped } from './read-scope.ts';

export interface SessionRow {
  id: string;
  seq: number;
  projectId: string | null;
  parentId: string | null;
  snapshot: string;
  title: string;
  request: string | null;
  paramsJson: string;
  state: SessionState;
  stateReason: SessionFailReason | null;
  waitingFor: WaitingFor | null;
  resumable: number;
  currentStepId: string | null;
  iteration: number;
  budgetJson: string | null;
  usageJson: string | null;
  pinned: number;
  archived: number;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
  /** Lý do đang `paused` (cột `pause_reason`, migration 003); `null` khi không `paused`. */
  pauseReason: PauseReason | null;
  /** Worktree đã tạo (`WorkspaceInfoSchema`, F10 §6); null = chưa có worktree. */
  workspaceJson: string | null;
  /** Base chốt lúc tạo session (`WorkspacePinSchema`, migration 004); null = session không có worktree. */
  workspacePinJson: string | null;
  /** Output bước `git.pr` mới nhất (`GitPrOutputSchema`); null = chưa có. Đọc qua `git-view.ts`. */
  prOutputJson: string | null;
}

/** Phần snapshot (02 §3.10) cần để hiển thị: tiêu đề workflow, nguồn, agent đã resolve theo vai trò. */
export interface SnapshotBrief {
  workflowId: string;
  workflowTitle: string;
  source: WorkflowSource;
  agents: Record<string, AgentChoice>;
  firstRole: string | null;
  /** Phạm vi đọc ghi lúc tạo (`policy_json`); null = snapshot cũ / chưa nối nguồn. */
  readScope: Parameters<typeof runsUnscoped>[0] | null;
}

const SESSION_COLS = `id, seq, project_id AS projectId, parent_id AS parentId, workflow_snapshot AS snapshot, title, request,
  params_json AS paramsJson, state, state_reason AS stateReason, waiting_for AS waitingFor, resumable,
  current_step_id AS currentStepId, iteration, budget_json AS budgetJson, usage_json AS usageJson, pinned, archived,
  created_at AS createdAt, updated_at AS updatedAt, ended_at AS endedAt, pause_reason AS pauseReason,
  workspace_json AS workspaceJson, workspace_pin_json AS workspacePinJson, ${PR_OUTPUT_SQL} AS prOutputJson`;

export const ZERO_SESSION_USAGE: SessionUsage = {
  tokens: 0, turns: 0, minutes: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
};

export const ZERO_DECISION_USAGE: DecisionUsageTotals = { calls: 0, inputTokens: 0, outputTokens: 0 };

export function readSessionRow(db: Db, id: string): SessionRow | undefined {
  return db.prepare(`SELECT ${SESSION_COLS} FROM sessions WHERE id = ?`).get<SessionRow>(id);
}

export function requireSessionRow(db: Db, id: string): SessionRow {
  const row = readSessionRow(db, id);
  if (!row) throw new ApiFailure(apiError('not_found', `Không có session ${id}`));
  return row;
}

interface SnapshotRow {
  workflowJson: string;
  agentsJson: string | null;
  policyJson: string | null;
}

export function readSnapshotBrief(db: Db, hash: string): SnapshotBrief {
  const row = db
    .prepare('SELECT workflow_json AS workflowJson, agents_json AS agentsJson, policy_json AS policyJson FROM workflow_snapshots WHERE hash = ?')
    .get<SnapshotRow>(hash);
  if (!row) throw new Error(`kernel: thiếu snapshot ${hash}`);
  const wf = JSON.parse(row.workflowJson) as { workflow: { id: string; title: string; steps: { uses: string; with?: { role?: string } }[] }; source: WorkflowSource };
  const agents = row.agentsJson ? (JSON.parse(row.agentsJson) as Record<string, { ref: AgentChoice }>) : {};
  return {
    workflowId: wf.workflow.id,
    workflowTitle: wf.workflow.title,
    source: wf.source,
    agents: Object.fromEntries(Object.entries(agents).map(([role, a]) => [role, { provider: a.ref.provider, model: a.ref.model }])),
    // Vai trò của bước agent đầu tiên (bước khác `agent` không có `with.role`).
    firstRole: wf.workflow.steps.find((s) => s.uses === 'agent')?.with?.role ?? null,
    readScope: (row.policyJson ? (JSON.parse(row.policyJson) as { readScope?: SnapshotBrief['readScope'] }).readScope : undefined) ?? null,
  };
}

export interface DetailExtras {
  queueReason?: QueueReason | null;
  /** Agent hiện tại (chat đổi bằng `chat.setAgent`); vắng = agent của vai trò bước đầu trong snapshot. */
  agent?: AgentChoice | null;
  /** `session.pause` đang chờ ranh giới bước (F03 R1; runner chỉ giữ khi `running`); vắng = không biết. */
  pausePending?: boolean;
  /** Approval đang chờ (F03 R3); vắng = không biết. */
  pendingApprovalId?: string | null;
  /** `usage.memory` (F15 R47); vắng = engine không nối memory. */
  memory?: MemoryUsageTotals;
  /** Đính kèm đã gửi (F18 §6); vắng = không có. */
  attachments?: SessionDetail['attachments'];
  /** Manifest provider, để báo `agentUnscoped` (AC-06-18) theo phạm vi đọc lúc tạo (session chỉ bị siết); vắng = không báo. */
  manifest?: (provider: string) => Parameters<typeof runsUnscoped>[1] | undefined;
}

/**
 * `stateReason` + `resumable` của một session (F01 §6, 02 §13) — MỘT cách suy ra cho `SessionDetail`, node của topic
 * `sessions` và node của `session.tree`. Lý do chỉ có nghĩa khi `failed`; `resumable` theo cột đã ghi lúc chuyển trạng
 * thái (`transitionIn`: `failed` theo lần chạy, `paused` luôn chạy tiếp được, còn lại false).
 */
export function failInfo(row: { state: SessionState; stateReason: SessionFailReason | null; resumable: number }): {
  stateReason: SessionFailReason | null;
  resumable: boolean;
} {
  return { stateReason: row.state === 'failed' ? row.stateReason : null, resumable: row.resumable === 1 };
}

/**
 * Lý do chờ hiển thị (02 §11, F01 R6): `queued` → mọi loại; `running` → chờ lượt agent (`provider`, `rate_limited`, Owner chọn
 * 2026-12-18) hoặc chờ khoá của check (`exclusive_check`, 02 §6.1); trạng thái khác → null.
 */
export function visibleQueueReason(state: SessionState, r: QueueReason | null): QueueReason | null {
  if (state === 'queued') return r;
  if (state === 'running' && (r?.kind === 'provider' || r?.kind === 'rate_limited' || r?.kind === 'exclusive_check')) return r;
  return null;
}

/** PR mà session bắt đầu từ đó (F10 R17), đọc từ pin. */
function startPr(row: Pick<SessionRow, 'workspacePinJson'>): Pick<SessionDetail, 'fromPr'> {
  const pr = row.workspacePinJson === null ? undefined : (JSON.parse(row.workspacePinJson) as WorkspacePin).fromPr;
  return pr ? { fromPr: { prUrl: pr.prUrl, number: pr.number, headSha: pr.headSha, ...(pr.cardId !== undefined && { cardId: pr.cardId }) } } : {};
}

export function toDetail(row: SessionRow, snap: SnapshotBrief, extras: DetailExtras = {}): SessionDetail {
  const fallbackAgent = snap.firstRole ? (snap.agents[snap.firstRole] ?? null) : null;
  const agent = extras.agent === undefined ? fallbackAgent : extras.agent;
  const m = agent && snap.readScope ? extras.manifest?.(agent.provider) : undefined;
  return {
    id: row.id,
    seq: row.seq,
    title: row.title,
    projectId: row.projectId,
    parentId: row.parentId,
    workflow: { id: snap.workflowId, title: snap.workflowTitle, source: snap.source, hash: row.snapshot },
    request: row.request,
    params: JSON.parse(row.paramsJson) as SessionDetail['params'],
    state: row.state,
    ...failInfo(row),
    waitingFor: row.waitingFor,
    queueReason: visibleQueueReason(row.state, extras.queueReason ?? null),
    currentStepId: row.currentStepId,
    iteration: row.iteration,
    budget: { decisions: { ...DEFAULT_DECISION_BUDGET }, ...((row.budgetJson ? JSON.parse(row.budgetJson) : { tokens: 0, turns: 0, minutes: null }) as Budget) },
    usage: { decision: ZERO_DECISION_USAGE, ...((row.usageJson ? JSON.parse(row.usageJson) : ZERO_SESSION_USAGE) as SessionUsage), ...(extras.memory ? { memory: extras.memory } : {}) },
    agent,
    ...(m && snap.readScope && runsUnscoped(snap.readScope, m) ? { agentUnscoped: true as const } : {}),
    isolationLevel: 'A',
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    endedAt: row.endedAt,
    pauseReason: row.pauseReason,
    git: sessionGit(row),
    ...startPr(row),
    ...(extras.attachments ? { attachments: extras.attachments } : {}),
    ...(extras.pausePending === undefined ? {} : { pausePending: extras.pausePending }),
    ...(extras.pendingApprovalId === undefined ? {} : { pendingApprovalId: extras.pendingApprovalId }),
  };
}

export function toNode(row: SessionRow, snap: SnapshotBrief, queueReason: QueueReason | null = null): SessionNode {
  return {
    id: row.id,
    seq: row.seq,
    title: row.title,
    workflowId: snap.workflowId,
    workflowTitle: snap.workflowTitle,
    state: row.state,
    ...failInfo(row),
    waitingFor: row.waitingFor,
    queueReason: visibleQueueReason(row.state, queueReason),
    childCount: 0,
    needsYouDescendant: false,
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    updatedAt: row.updatedAt,
    ...nodeLinks(row),
  };
}

/** Đẩy trạng thái đã commit của một session: `sessions` (cây) + `session:<id>` (màn session). */
export function publishSession(publish: Publish, row: SessionRow, snap: SnapshotBrief, extras: DetailExtras = {}): SessionDetail {
  const detail = toDetail(row, snap, extras);
  publish('sessions', [{ type: 'session_upsert', projectId: row.projectId, parentId: row.parentId, node: toNode(row, snap, extras.queueReason ?? null) }]);
  publish(`session:${row.id}`, [{ type: 'session', session: detail }]);
  return detail;
}

export type Publish = KernelRouter['publish'];

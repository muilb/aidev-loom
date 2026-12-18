// `session.create` (02 §2, §3.10; F02 §6, F04 §6): resolve workflow, `validateSessionInput`, resolve agent,
// snapshot `workflow_snapshots` (INV-04), session `queued` + event `session_created` trong CÙNG transaction (INV-03).
// Workflow có worktree (F10 R1, T-10-08): cổng project chốt base lúc tạo, lõi lưu ở `workspace_pin_json` cùng transaction.
import {
  APP_BUDGET_CAP, ApiFailure, CHAT_WORKFLOW_ID, DEFAULT_CHAT_BUDGET, agentSteps, apiError, assertTransition, defaultSessionTitle,
  WorkspacePinSchema, validateSessionInput, type ApiError, type ApiParsedInput, type Budget, type BudgetInput, type SessionDetail,
  type Workflow, type WorkspacePin,
} from '@aidev/contracts';
import { usesWorktree } from '../scheduler/index.ts';
import { buildSnapshot, insertSnapshot } from '../runner/snapshot.ts';
import { policyIssues } from '../runner/policy-gate.ts';
import type { KernelServices } from '../services.ts';
import { newId } from './ids.ts';
import { type Publish, ZERO_SESSION_USAGE, publishSession, readSessionRow, readSnapshotBrief } from './repo.ts';
import type { AgentResolution, KernelRuntime, ResolveSkip } from './runtime.ts';

type CreateInput = ApiParsedInput<'session.create'>;

function fail(code: ApiError['code'], message: string, extra: Omit<ApiError, 'code' | 'message'> = {}): never {
  throw new ApiFailure(apiError(code, message, extra));
}

/**
 * Budget của session (02 §14.2): chat = mặc định chat; workflow khác = budget workflow, thiếu trường thì trần app.
 * `budget` người đặt thay từng trường, không được vượt trần app (F02 R6b) → `validation_failed`.
 */
export function sessionBudget(workflow: Workflow, input: BudgetInput | undefined): Budget {
  const base: Budget = workflow.id === CHAT_WORKFLOW_ID
    ? { ...DEFAULT_CHAT_BUDGET }
    : {
        tokens: workflow.budget?.tokens ?? APP_BUDGET_CAP.tokens,
        turns: workflow.budget?.turns ?? APP_BUDGET_CAP.turns,
        minutes: workflow.budget?.minutes ?? APP_BUDGET_CAP.minutes,
      };
  if (!input) return base;
  const fieldErrors: Record<string, string> = {};
  for (const k of ['tokens', 'turns', 'minutes'] as const) {
    const v = input[k];
    if (v !== undefined && v > APP_BUDGET_CAP[k]) fieldErrors[`budget.${k}`] = 'over_cap';
  }
  if (Object.keys(fieldErrors).length) fail('validation_failed', 'Budget vượt trần app (02 §14.2)', { fieldErrors });
  return { tokens: input.tokens ?? base.tokens, turns: input.turns ?? base.turns, minutes: input.minutes ?? base.minutes };
}

/** Resolve agent cho mọi vai trò của workflow (02 §7.2); không mục nào dùng được → `validation_failed` + `agentErrors`. */
async function resolveAgents(rt: KernelRuntime, workflow: Workflow, projectId: string | null): Promise<Record<string, AgentResolution & { ok: true }>> {
  const out: Record<string, AgentResolution & { ok: true }> = {};
  const errors: Record<string, ResolveSkip[]> = {};
  for (const step of agentSteps(workflow)) {
    const role = step.with.role;
    if (out[role] || errors[role]) continue;
    const r = await rt.agents.resolve(role, { projectId, ...(step.with.agent !== undefined ? { spec: step.with.agent } : {}) });
    if (r.ok) out[role] = r;
    else errors[role] = r.skipped;
  }
  if (Object.keys(errors).length) fail('validation_failed', 'Không có agent dùng được cho vai trò', { reason: 'agent_unavailable', agentErrors: errors });
  return out;
}

/** Session tạo bằng fork (F10 R8, T-10-12): `parent_id` = nguồn, base = `forkSha`. */
export interface SessionFork {
  parentId: string;
  forkSha: string;
}

export async function createSession(
  services: KernelServices, rt: KernelRuntime, publish: Publish, input: CreateInput, fork?: SessionFork,
): Promise<SessionDetail> {
  const projectId = input.projectId ?? null;
  const project = projectId === null ? null : rt.projects.get(projectId);
  if (projectId !== null && !project) fail('not_found', `Không có project ${projectId}`);
  const entry = rt.workflows.get(input.workflowId, projectId);
  if (!entry) fail('not_found', `Không có workflow ${input.workflowId}`);
  const { workflow } = entry;
  // 02 §3.8 quy tắc 6 (INV-08): không khai `policy` tay, `git.pr` cần `check` / `review` đứng trước.
  const policyErrors = policyIssues(workflow);
  if (Object.keys(policyErrors).length > 0) fail('validation_failed', 'Workflow vi phạm quy tắc 6 (policy trước git.pr)', { reason: 'workflow_invalid', fieldErrors: policyErrors });
  if (workflow.workspace === 'worktree' && project === null) fail('validation_failed', 'Workflow cần project', { reason: 'project_required' });
  let pin: WorkspacePin | null = null;
  if (projectId !== null && rt.projectGate) {
    // Bước ghi file (commit) cần danh tính git (F02 R7): theo `defaults.writes` của step type đã đăng ký.
    const writes = workflow.steps.some((s) => rt.steps.get(s.uses)?.defaults.writes === true);
    const gate = rt.projectGate;
    if (gate.prepare && usesWorktree(workflow)) {
      const r = await gate.prepare({ projectId, workflow, writes, base: input.base, ...(fork ? { forkSha: fork.forkSha } : {}) });
      if (r.blocked) throw r.blocked;
      pin = r.pin === null ? null : WorkspacePinSchema.parse(r.pin);
    } else {
      const blocked = await gate.check({ projectId, workflow, writes });
      if (blocked) throw blocked;
    }
  }
  // Fork chỉ có nghĩa khi session mới có worktree trên đúng commit nguồn (F10 R8).
  if (fork && pin === null) fail('validation_failed', 'Fork cần workflow có worktree', { reason: 'fork_needs_worktree' });
  if (fork && pin?.baseSha !== fork.forkSha) throw new Error(`kernel: cổng project chốt base ${pin?.baseSha ?? '-'}, không phải commit fork ${fork.forkSha}`);

  const checked = validateSessionInput(workflow, { request: input.request ?? null, params: input.params });
  if (!checked.ok) fail(checked.code, 'Yêu cầu / tham số không hợp lệ', { fieldErrors: checked.fieldErrors });
  const budget = sessionBudget(workflow, input.budget);
  const agents = await resolveAgents(rt, workflow, projectId);

  const built = await buildSnapshot({
    // Base đã chốt cũng là commit cấu hình (02 §3.9): snapshot đọc ràng buộc / policy ở đúng commit mà cổng đã kiểm.
    scope: { projectId, entry, ...(pin !== null ? { configAt: pin.baseSha } : {}) },
    agents,
    ...(rt.snapshotSources ? { sources: rt.snapshotSources } : {}),
    ...(rt.snapshotSlots ? { slots: rt.snapshotSlots } : {}),
  });
  if (!built.ok) fail('validation_failed', 'Không đọc được prompt_file của workflow', { fieldErrors: built.fieldErrors });
  const { hash } = built.record;
  const now = services.now();
  const id = newId(now);
  const { request, params } = checked.value;
  const title = input.title ?? defaultSessionTitle(workflow, request, params);

  services.events.transact((emit) => {
    assertTransition(null, 'queued');
    insertSnapshot(services.db, built.record, now);
    const seq = services.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM sessions').get<{ n: number }>()?.n ?? 1;
    services.db
      .prepare(
        `INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, state, resumable,
           iteration, budget_json, usage_json, pinned, archived, created_at, updated_at, workspace_pin_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 1, ?, ?, 0, 0, ?, ?, ?)`,
      )
      .run(
        id, seq, projectId, fork?.parentId ?? null, hash, title, request, JSON.stringify(params), JSON.stringify(budget), JSON.stringify(ZERO_SESSION_USAGE), now, now,
        pin === null ? null : JSON.stringify(pin),
      );
    emit({
      type: 'session_created', actor: 'user', sessionId: id,
      payload: { seq, workflowId: workflow.id, workflowHash: hash, projectId, state: 'queued', budget },
    });
  });
  const row = readSessionRow(services.db, id);
  if (!row) throw new Error('kernel: session vừa tạo không đọc lại được');
  return publishSession(publish, row, readSnapshotBrief(services.db, hash));
}

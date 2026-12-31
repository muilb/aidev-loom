// `session.create` (02 §2, §3.10; F02 §6, F04 §6): chọn workflow ở commit base (`workflow.ts`), `validateSessionInput`, resolve agent,
// snapshot `workflow_snapshots` (INV-04), session `queued` + event `session_created` trong CÙNG transaction (INV-03).
// Workflow có worktree (F10 R1, T-10-08): cổng project chốt base lúc tạo, lõi lưu ở `workspace_pin_json` cùng transaction.
import {
  ApiFailure, CHAT_WORKFLOW_ID, DEFAULT_DECISION_BUDGET, apiError, assertTransition, defaultSessionTitle, isOwnBranch,
  validateSessionInput, type ApiError, type ApiParsedInput, type Budget, type BudgetInput, type BudgetSettings, type FromPrInput, type PrContinues,
  type SessionDetail,
  type Workflow,
} from '@aidev/contracts';
import { budgetInvalid, budgetSettings, overCap } from '../budget/index.ts';
import type { Emit } from '../events/index.ts';
import { usesWorktree } from '../scheduler/index.ts';
import { withAttachments } from '../runner/attachments.ts';
import { buildSnapshot, insertSnapshot } from '../runner/snapshot.ts';
import { policyIssues } from '../runner/policy-gate.ts';
import type { KernelServices } from '../services.ts';
import { newId } from './ids.ts';
import { currentReadScope } from './read-scope.ts';
import { type Publish, ZERO_SESSION_USAGE, publishSession, readSessionRow, readSnapshotBrief } from './repo.ts';
import { resolveAgents } from './agents.ts';
import type { KernelRuntime, PrTarget } from './runtime.ts';
import { resolveWorkflow } from './workflow.ts';

type CreateInput = ApiParsedInput<'session.create'>;

function fail(code: ApiError['code'], message: string, extra: Omit<ApiError, 'code' | 'message'> = {}): never {
  throw new ApiFailure(apiError(code, message, extra));
}

/**
 * Budget của session (02 §14.2): người đặt > budget workflow > mặc định (chat: mặc định chat; khác: trần session). Mặc
 * định và trần theo Settings lúc gọi (F12 R9). Giá trị dùng vượt trần → `validation_failed` (AC-12-07, F02 R6b).
 */
export function sessionBudget(workflow: Workflow, input: BudgetInput | undefined, settings: Pick<BudgetSettings, 'chat' | 'session'>): Budget {
  const cap = settings.session;
  const base: Budget = workflow.id === CHAT_WORKFLOW_ID ? settings.chat : cap;
  const budget: Budget = {
    tokens: input?.tokens ?? workflow.budget?.tokens ?? base.tokens,
    turns: input?.turns ?? workflow.budget?.turns ?? base.turns,
    minutes: input?.minutes ?? workflow.budget?.minutes ?? base.minutes,
  };
  const over = (['tokens', 'turns', 'minutes'] as const).filter((k) => overCap(budget[k], cap[k]));
  if (over.length > 0) budgetInvalid(Object.fromEntries(over.map((k) => [`budget.${k}`, 'over_cap'])));
  return budget;
}

/** Session tạo bằng fork (F10 R8, T-10-12): `parent_id` = nguồn, base = `forkSha`. */
export interface SessionFork {
  parentId: string;
  forkSha: string;
  /** Đẩy tiếp vào PR đang review thay cho branch riêng (R8b), lưu trong `workspace_pin_json`. */
  continues?: PrContinues;
  /** Chạy trong transaction ghi session: ném lỗi thì không có session nào được tạo. */
  onCreated?: (sessionId: string, emit: Emit) => void;
}

/** R8b: chỉ đẩy tiếp vào branch của chính dev, từ đúng commit mà session tách ra. */
function assertContinues({ continues, forkSha }: SessionFork, user: string): void {
  if (!continues) return;
  if (!isOwnBranch(continues.branch, user)) fail('conflict', `Branch ${continues.branch} của PR không thuộc aidev/${user}/`, { reason: 'pr_not_own_branch' });
  if (continues.sha !== forkSha) throw new Error(`kernel: continues.sha ${continues.sha} khác commit tách ${forkSha}`);
}

async function openPr({ prSource }: KernelRuntime, projectId: string | null, fromPr: FromPrInput): Promise<PrTarget> {
  if (!prSource || projectId === null) fail('unsupported', 'Chưa bắt đầu được session từ một PR', { reason: 'not_implemented' });
  return prSource.open({ projectId, fromPr });
}

/** Phần đọc và kiểm của một lần tạo: chốt workflow, base, agent, dựng snapshot. Chưa ghi session. */
async function prepareSession(rt: KernelRuntime, input: CreateInput, fork: SessionFork | undefined) {
  const projectId = input.projectId ?? null;
  const project = projectId === null ? null : rt.projects.get(projectId);
  if (projectId !== null && !project) fail('not_found', `Không có project ${projectId}`);
  const pr = input.fromPr && (await openPr(rt, projectId, input.fromPr));
  const { entry, base, pin, configAt } = await resolveWorkflow(rt, input, projectId, { forkSha: fork?.forkSha, fromPr: pr });
  const { workflow } = entry;
  const at = configAt === undefined ? {} : { configAt };
  // 02 §3.8 quy tắc 6 (INV-08): không khai `policy` tay, `git.pr` cần `check` / `review` đứng trước.
  const policyErrors = policyIssues(workflow);
  if (Object.keys(policyErrors).length > 0) fail('validation_failed', 'Workflow vi phạm quy tắc 6 (policy trước git.pr)', { reason: 'workflow_invalid', fieldErrors: policyErrors });
  // Kể cả worktree mặc định khi có bước ghi file (02 §3.2), như Xem trước và UI (F02 R5).
  if (usesWorktree(workflow) && project === null) fail('validation_failed', 'Workflow cần project', { reason: 'project_required' });
  // Không có worktree thì agent đọc thư mục của dev mà người dùng tưởng là code của PR.
  if (pr && pin?.fromPr?.headSha !== pr.headSha) fail('validation_failed', 'Bắt đầu từ PR cần workflow có worktree', { reason: 'from_pr_needs_worktree' });
  // Fork chỉ có nghĩa khi session mới có worktree trên đúng commit nguồn (F10 R8).
  if (fork && pin === null) fail('validation_failed', 'Fork cần workflow có worktree', { reason: 'fork_needs_worktree' });
  if (fork && pin?.baseSha !== fork.forkSha) throw new Error(`kernel: cổng project chốt base ${pin?.baseSha ?? '-'}, không phải commit fork ${fork.forkSha}`);
  if (fork && pin) assertContinues(fork, pin.user);
  if (projectId !== null && rt.projectGate) {
    // Bước ghi file (commit) cần danh tính git (F02 R7): theo `defaults.writes` của step type đã đăng ký.
    const writes = workflow.steps.some((s) => rt.steps.get(s.uses)?.defaults.writes === true);
    const blocked = await rt.projectGate.check({ projectId, entry, writes, pin: base });
    if (blocked) throw blocked;
  }
  if (entry.source === 'user') {
    if (!rt.userWorkflowGate) throw new Error('kernel: chưa nối cổng của workflow người dùng');
    const blocked = await rt.userWorkflowGate({ projectId, entry, ...at });
    if (blocked) throw blocked;
  }

  const checked = validateSessionInput(workflow, { request: input.request ?? null, params: input.params });
  if (!checked.ok) fail(checked.code, 'Yêu cầu / tham số không hợp lệ', { fieldErrors: checked.fieldErrors });
  // Trần quyết định chốt ở đây (F12 R18): đổi Settings sau đó không ảnh hưởng session. `memoryCalls` không được vượt `calls`.
  const calls = rt.settings.decisionCalls?.() ?? DEFAULT_DECISION_BUDGET.calls;
  const decisions = { calls, memoryCalls: Math.min(DEFAULT_DECISION_BUDGET.memoryCalls, calls) };
  const budget: Budget = { ...sessionBudget(workflow, input.budget, budgetSettings(rt.settings)), decisions };
  const agents = await resolveAgents(rt, workflow, { projectId, ...at, fromPr: input.fromPr !== undefined });

  const built = await buildSnapshot({
    // Snapshot đọc prompt, ràng buộc, policy ở đúng commit mà cổng đã kiểm (02 §3.9).
    scope: { projectId, entry, ...at },
    agents,
    ...(rt.readScope ? { readScope: await currentReadScope(rt, projectId) } : {}),
    ...(rt.snapshotSources ? { sources: rt.snapshotSources } : {}),
    ...(rt.snapshotSlots ? { slots: rt.snapshotSlots } : {}),
  });
  if (!built.ok) fail('validation_failed', 'Không đọc được prompt_file của workflow', { fieldErrors: built.fieldErrors });
  return { projectId, workflow, pin, budget, record: built.record, ...checked.value };
}

export async function createSession(
  services: KernelServices, rt: KernelRuntime, publish: Publish, input: CreateInput, fork?: SessionFork,
): Promise<SessionDetail> {
  const prepare = () => prepareSession(rt, input, fork);
  const { projectId, workflow, pin, budget, record, request, params } = await (rt.refView ? rt.refView(prepare) : prepare());
  const { hash } = record;
  const now = services.now();
  const id = newId(now);
  const title = input.title ?? defaultSessionTitle(workflow, request, params);

  withAttachments(rt, workflow, input.attachments, id, (insertAttachments) => services.events.transact((emit) => {
    assertTransition(null, 'queued');
    insertSnapshot(services.db, record, now);
    const seq = services.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM sessions').get<{ n: number }>()?.n ?? 1;
    services.db
      .prepare(
        `INSERT INTO sessions (id, seq, project_id, parent_id, workflow_snapshot, title, request, params_json, state, resumable,
           iteration, budget_json, usage_json, pinned, archived, created_at, updated_at, workspace_pin_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, 1, ?, ?, 0, 0, ?, ?, ?)`,
      )
      .run(
        id, seq, projectId, fork?.parentId ?? null, hash, title, request, JSON.stringify(params), JSON.stringify(budget), JSON.stringify(ZERO_SESSION_USAGE), now, now,
        pin === null ? null : JSON.stringify({ ...pin, ...(fork?.continues ? { continues: fork.continues } : {}) }),
      );
    insertAttachments();
    emit({
      type: 'session_created', actor: 'user', sessionId: id,
      payload: { seq, workflowId: workflow.id, workflowHash: hash, projectId, state: 'queued', budget },
    });
    fork?.onCreated?.(id, emit);
  }));
  const row = readSessionRow(services.db, id);
  if (!row) throw new Error('kernel: session vừa tạo không đọc lại được');
  return publishSession(publish, row, readSnapshotBrief(services.db, hash));
}

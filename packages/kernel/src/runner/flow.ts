// Luồng điều khiển của runner Phase 2 (02 §3.5–3.7, T-06-11): gốc template có `steps.<id>`, `when` sai → `skipped`,
// `on_fail` `stop` / `continue` / `goto` lùi; `loop_counters` tăng CÙNG transaction với quyết định goto (INV-18),
// `iteration` tăng khi lùi, step run đích mang `cause` + `cause_step_run_id` (02 §2.3).
import {
  SESSION_FAIL_REASONS, evalWhen, isAgentStep, parseWhen, type Db, type SessionFailReason, type StepRunReason, type WorkflowStep,
} from '@aidev/contracts';
import { emitBudgetExceeded } from '../budget/index.ts';
import type { Emit } from '@aidev/event-log';
import type { KernelServices } from '../services.ts';
import { requireSessionRow, type SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import { runReviewWrite, type FindingScope, type FindingsPort } from './findings.ts';
import { emitStepResult } from './result-events.ts';
import type { Snapshot } from './snapshot.ts';
import { chatState, finishStepRun, isEmptyReview, isJudge, latestStepRun, startStepRun, type StepRunRow } from './step-runs.ts';
import type { StepResult, StepRunCause, StepType } from './step-type.ts';
import { renderDeep, renderTemplate } from './template.ts';
import { redactDeep } from './transcript.ts';

// INV-11: chỉ step run mới nhất của mỗi bước (≤ số bước ≤ 30 dòng); goto / resume có thể tạo > 500 step run.
const LATEST_SQL = `SELECT step_id AS stepId, state, output_json AS o FROM step_runs
  WHERE id IN (SELECT MAX(id) FROM step_runs WHERE session_id = ? GROUP BY step_id)`;

/** Bước `agent` của workflow: output do agent viết (02 §3.5). */
const agentStepIds = (snap: Snapshot): ReadonlySet<string> => new Set(snap.workflow.steps.filter(isAgentStep).map((s) => s.id));

/**
 * `steps.<id>` của gốc template: trạng thái + output của step run mới nhất; bước chưa chạy / bỏ qua không có output. Output của agent qua bộ
 * lọc chữ lúc đọc (INV-12).
 */
function stepsRoot(services: KernelServices, sessionId: string, byAgent: ReadonlySet<string>): Record<string, { status: string; output?: unknown }> {
  const rows = services.db.prepare(LATEST_SQL).all<{ stepId: string; state: string; o: string | null }>(sessionId);
  const out: Record<string, { status: string; output?: unknown }> = {};
  for (const r of rows) {
    const done = r.state === 'passed' || r.state === 'failed';
    const output = done && r.o !== null ? (JSON.parse(r.o) as unknown) : undefined;
    out[r.stepId] = { status: r.state, ...(output === undefined ? {} : { output: byAgent.has(r.stepId) ? redactDeep(output) : output }) };
  }
  return out;
}

/** Gốc template (02 §3.5) của session tại thời điểm chạy bước. */
export function templateRoot(services: KernelServices, rt: KernelRuntime, row: SessionRow, snap: Snapshot): Record<string, unknown> {
  const project = row.projectId ? rt.projects.get(row.projectId) : undefined;
  return {
    params: JSON.parse(row.paramsJson) as unknown,
    steps: stepsRoot(services, row.id, agentStepIds(snap)),
    session: { request: row.request ?? '', title: row.title, seq: row.seq, id: row.id, iteration: row.iteration },
    project: { name: project?.name ?? '' },
    app: { locale: rt.settings.locale() },
  };
}

/** Giá trị nào trong template do agent viết: output của bước agent (02 §3.5). */
function agentWritten(snap: Snapshot): (path: string) => boolean {
  const agentIds = agentStepIds(snap);
  return (path) => {
    const [head, id, field] = path.split('.');
    return head === 'steps' && field === 'output' && id !== undefined && agentIds.has(id);
  };
}

/** `criteria_file` của bước `review` → nội dung trong snapshot, render như `prompt_file` (F07 R1, T-07-09). */
export function renderCriteria(step: WorkflowStep, root: Record<string, unknown>, snap: Snapshot): string | undefined {
  const file = step.uses === 'review' ? step.with?.['criteria_file'] : undefined;
  const text = typeof file === 'string' ? snap.prompts[file] : undefined;
  return text === undefined ? undefined : renderTemplate(text, root, agentWritten(snap));
}

/** Render `with`; `prompt` của bước agent đặt output của bước agent khác trong khung dữ liệu (02 §3.5). */
export function renderConfig(step: WorkflowStep, root: Record<string, unknown>, snap: Snapshot, afterRequest?: string): unknown {
  if (!isAgentStep(step)) return renderDeep(step.with, root);
  const { prompt, prompt_file: file, ...rest } = step.with;
  // `prompt_file` → nội dung file trong snapshot, render như `prompt` (02 §3.10, T-06-18); snapshot thiếu file → giữ `prompt_file`.
  const text = prompt ?? (file === undefined ? undefined : snap.prompts[file]);
  if (text === undefined) return { ...renderDeep(rest, root), ...(file === undefined ? {} : { prompt_file: file }) };
  return { ...renderDeep(rest, root), prompt: renderTemplate(text, root, agentWritten(snap), afterRequest) };
}

/** `when` (02 §3.6); vắng → đúng. Chuỗi không parse được đã bị validate chặn → coi như sai. */
export function whenHolds(step: WorkflowStep, root: Record<string, unknown>): boolean {
  if (step.when === undefined) return true;
  const expr = parseWhen(step.when);
  return expr !== null && evalWhen(expr, root);
}

/** Cause của step run mới: lần đầu / vòng mới → `start`; cùng vòng đã có step run → `resume` (02 §2.3). */
function causeOf(row: SessionRow, prev: StepRunRow | undefined): { cause: StepRunCause; causeStepRunId: string | null } {
  if (!prev || prev.iteration < row.iteration) return { cause: 'start', causeStepRunId: null };
  return { cause: 'resume', causeStepRunId: prev.id };
}

/** Step run đang mở của bước (goto tạo sẵn, crash giữa bước), hoặc step run mới. Chat sau resume giữ hội thoại. */
export function openStepRun(services: KernelServices, row: SessionRow, step: WorkflowStep): StepRunRow {
  const prev = latestStepRun(services.db, row.id, step.id);
  if (prev?.state === 'running') return prev;
  return services.events.transact((emit) => startStepRun(services, emit, {
    sessionId: row.id, stepId: step.id, iteration: row.iteration, ...causeOf(row, prev),
    ...(step.loop === 'input' && prev ? { output: { ...chatState(prev), pendingInput: null } } : {}),
  }));
}

/** Sang bước kế (cập nhật `current_step_id`), hết bước → `succeeded`. Trả `true` nếu còn bước. */
export function advance(services: KernelServices, emit: Emit, row: SessionRow, snap: Snapshot, stepId: string): boolean {
  const steps = snap.workflow.steps;
  const next = steps[steps.findIndex((s) => s.id === stepId) + 1];
  if (next) {
    services.db.prepare('UPDATE sessions SET current_step_id = ? WHERE id = ?').run(next.id, row.id);
    return true;
  }
  transitionIn(services, emit, row.id, 'succeeded', { from: ['running'] });
  return false;
}

/** Bước phụ mà lúc tạo session không có agent cho vai trò của nó (02 §7.2). Không tìm lại agent giữa chừng: session dùng kết quả đã chốt. */
export const lacksAgent = (step: WorkflowStep, snap: Snapshot): boolean => isAgentStep(step) && step.on_fail === 'ignore' && snap.agents[step.with.role] === undefined;

/** `when` sai, bước ghi nhớ không được chạy (`noNotes`: vì sao, F15 R36), hoặc thiếu agent (`reason`): step run `skipped` rồi sang bước kế (một transaction). */
export function skipStep(services: KernelServices, row: SessionRow, snap: Snapshot, step: WorkflowStep, { noNotes, ...why }: { noNotes?: string; reason?: 'no_agent' } = {}): boolean {
  return services.events.transact((emit) => {
    const prev = latestStepRun(services.db, row.id, step.id);
    const sr = prev?.state === 'running'
      ? prev
      : startStepRun(services, emit, { sessionId: row.id, stepId: step.id, iteration: row.iteration, ...causeOf(row, prev) });
    if (noNotes !== undefined) emit({ type: 'memory_consolidate_skipped', actor: 'system', sessionId: row.id, payload: { reason: noNotes, stepRunId: sr.id } });
    finishStepRun(services, emit, sr, 'skipped', why);
    return advance(services, emit, row, snap, step.id);
  });
}

/** Thêm một lượt vào bộ đếm của cặp (bước fail, đích), trong transaction của người gọi (INV-18); trả số lượt đã dùng, `null` = đã hết `max`. */
function countLoop(db: Db, from: StepRunRow, to: string, max: number): number | null {
  const key = [from.sessionId, from.stepId, to] as const;
  const count = db.prepare('SELECT count FROM loop_counters WHERE session_id = ? AND from_step_id = ? AND to_step_id = ?').get<{ count: number }>(...key)?.count ?? 0;
  // `max_attempts` không tính lần chạy đầu (Owner 2026-12-17): `max_attempts: 3` = tối đa 3 lần goto, bước đích chạy 4 lần.
  if (count >= max) return null;
  db.prepare(
    `INSERT INTO loop_counters (session_id, from_step_id, to_step_id, count) VALUES (?, ?, ?, 1)
     ON CONFLICT (session_id, from_step_id, to_step_id) DO UPDATE SET count = count + 1`,
  ).run(...key);
  return count + 1;
}

/**
 * Nhảy lùi tới `to` (02 §3.7): `loop_counters(from, to)` +1, `iteration` +1, step run đích tạo sẵn với `cause` +
 * `cause_step_run_id` — trong transaction của người gọi (INV-18). `max` = số lần tối đa bước đích chạy trong vòng lặp
 * (lần đầu + các lần goto; F03 R12 hiện `code ↺ n/max`). Hết lượt hoặc đích không đứng trước → `false` (xử lý như `stop`).
 * F09 `request_changes` dùng cùng hàm (cause `request_changes`).
 */
export function gotoStep(
  services: KernelServices, emit: Emit, snap: Snapshot,
  g: { from: StepRunRow; to: string; max: number; cause: 'goto' | 'request_changes' },
): boolean {
  const steps = snap.workflow.steps;
  const toIdx = steps.findIndex((s) => s.id === g.to);
  if (toIdx < 0 || toIdx >= steps.findIndex((s) => s.id === g.from.stepId)) return false;
  const db = services.db;
  const count = countLoop(db, g.from, g.to, g.max);
  if (count === null) return false;
  db.prepare('UPDATE sessions SET iteration = iteration + 1, current_step_id = ? WHERE id = ?').run(g.to, g.from.sessionId);
  const iteration = requireSessionRow(db, g.from.sessionId).iteration;
  emit({
    type: 'loop_iteration', actor: 'system', sessionId: g.from.sessionId,
    payload: { iteration, cause: g.cause, fromStep: g.from.stepId, toStep: g.to, count, max: g.max },
  });
  startStepRun(services, emit, { sessionId: g.from.sessionId, stepId: g.to, iteration, cause: g.cause, causeStepRunId: g.from.id });
  return true;
}

/**
 * Bước không có kết quả vì lý do bên ngoài (F07 R3b): chạy lại chính bước đó, không nhảy lùi. Dùng chung lượt với `on_fail.goto` của bước; vẫn
 * cùng vòng. Hết lượt → `false` (xử lý như `stop`).
 */
function rerunStep(services: KernelServices, emit: Emit, from: StepRunRow, to: string, max: number): boolean {
  const count = countLoop(services.db, from, to, max);
  if (count === null) return false;
  const { sessionId, stepId, iteration } = from;
  emit({ type: 'loop_iteration', actor: 'system', sessionId, payload: { iteration, cause: 'retry_transient', fromStep: stepId, toStep: stepId, count, max } });
  startStepRun(services, emit, { sessionId, stepId, iteration, cause: 'retry_transient', causeStepRunId: from.id });
  return true;
}

/**
 * Lỗi môi trường / hệ thống: chạy lại bước trước không sửa được, nên `on_fail` không áp và bộ đếm không tăng
 * (F08 AC-08-04). `review_invalid` cũng vậy: "không tính lượt sửa" (F07 R3).
 */
const HALTING: ReadonlySet<StepRunReason> = new Set<StepRunReason>([
  'budget_exceeded', 'interrupted', 'env_error', 'internal_error', 'config_error', 'template_error', 'workspace_error',
  'provider_auth', 'agent_auth', 'agent_quota', 'agent_model_unavailable', 'review_invalid',
]);

/**
 * Bước không chạy đủ phạm vi → finding không xét `resolved` (02 §10.3: "chỉ xét khi check đã chạy hết, review không
 * lỗi"): mọi lý do dừng ở trên + lượt agent / review không cho ra kết quả dùng được, worktree bẩn trước `check`, không có
 * thay đổi nào để xem (F07 R1e).
 */
const INCOMPLETE: ReadonlySet<StepRunReason> = new Set<StepRunReason>([
  ...HALTING, 'output_invalid', 'output_limit', 'max_turns', 'dirty_tree', 'no_changes',
]);

const SESSION_REASONS: ReadonlySet<string> = new Set(SESSION_FAIL_REASONS);

/** Lý do step run → `stateReason` của session (02 §13): lý do thuộc danh sách của session giữ nguyên, còn lại → `step_failed`. */
export function sessionReason(r: StepRunReason): SessionFailReason {
  if (r === 'provider_auth') return 'agent_auth';
  return SESSION_REASONS.has(r) ? (r as SessionFailReason) : 'step_failed';
}

export interface Settle {
  row: SessionRow;
  snap: Snapshot;
  step: WorkflowStep;
  sr: StepRunRow;
  result: StepResult;
  type: StepType;
  findings: FindingsPort | undefined;
}

function applyFindings(services: KernelServices, emit: Emit, s: Settle, ran: 'full' | 'partial'): void {
  if (!s.findings || s.result.status === 'waiting') return;
  const { coveredSources: covered, unseenFindings: except } = s.result;
  const scope: FindingScope = ran === 'partial' ? ran : covered ? { covered } : except?.length ? { except } : ran;
  runReviewWrite(services.db, emit, s.findings.applyFindings(s.sr, s.result.findings ?? [], scope));
}

/**
 * Bước `review`, hoặc bước có `fail_when` (F06 R18), sắp nhảy lùi mà kẹt (F07 R6) → `stuck`: dừng để người quyết, không sửa thêm vòng nữa. Lý do khác giữ nguyên.
 * Bước `check` không xét: cùng một lỗi lặp lại vẫn dùng hết số lần sửa đã khai.
 */
function failReason(s: Settle, reason: StepRunReason): StepRunReason {
  const loops = (s.step.uses === 'review' || s.step.fail_when !== undefined) && typeof s.step.on_fail === 'object';
  return loops && reason === 'step_failed' && s.findings?.stuck(s.sr) ? 'stuck' : reason;
}

type FailedResult = Extract<StepResult, { status: 'failed' }>;

/** Bước có `fail_when` tự báo chưa đạt luôn kèm finding; lượt lỗi thì không kèm, nên chưa nói gì về finding cũ (F06 R18). */
const selfFailed = (s: Settle, r: FailedResult): boolean => s.step.fail_when !== undefined && r.reason === 'step_failed' && r.findings.length > 0;

/** Người đã bỏ qua hết lỗi mà bước tự báo → đạt, và output ghi rõ vì sao. Finding dự phòng của lần này không lưu. */
function acceptDismissed(s: Settle): Settle {
  const r = s.result;
  if (r.status !== 'failed' || !selfFailed(s, r) || !s.findings?.accepted(s.sr, r.findings)) return s;
  const { unseenFindings } = r;
  return {
    ...s,
    result: { status: 'passed', output: { ...r.output, passedBy: 'dismissed' }, findings: r.findings.filter((f) => !f.fallback), ...(unseenFindings ? { unseenFindings } : {}) },
  };
}

/** Không có gì để review thì chỉ quay lại một lần (F07 R1e): lần ra kết quả gần nhất trước đó của bước cũng vậy → dừng. Lần không có kết quả (bị ngắt, reviewer lỗi) không tính. */
function emptyAgain(db: Db, sr: StepRunRow): boolean {
  const prev = db.prepare(
    `SELECT reason FROM step_runs WHERE session_id = ? AND step_id = ? AND id < ?
        AND (output_json IS NOT NULL OR reason IN ('no_changes', 'dirty_tree')) ORDER BY id DESC LIMIT 1`,
  ).get<{ reason: string | null }>(sr.sessionId, sr.stepId, sr.id);
  return isEmptyReview({ uses: 'review' }, prev?.reason ?? null);
}

/**
 * Lần chạy trượt này có chạy đủ phạm vi không; dùng cả lúc ghi finding lẫn lúc đọc lại từ `step_runs` (F03 R12). Lượt của bước tự chấm lỗi giữa
 * chừng (quá giờ, mất mạng) cũng là `step_failed` nhưng không có output: chưa xem xong nên chưa nói gì về finding cũ (F07 R3).
 */
export const failedInFull = (step: WorkflowStep, reason: string | null, hasOutput: boolean): boolean =>
  !INCOMPLETE.has(reason as StepRunReason) && (!isJudge(step) || hasOutput);

const ranFully = (s: Settle, r: FailedResult): boolean => failedInFull(s.step, r.reason, r.output !== undefined) && (s.step.fail_when === undefined || selfFailed(s, r));

/** Kết quả bước thường (trong transaction của người gọi); trả `true` nếu runner chạy tiếp. */
export function settleStep(services: KernelServices, emit: Emit, settle: Settle): boolean {
  const s = acceptDismissed(settle);
  const { row, step, sr, result } = s;
  if (result.status === 'passed') {
    applyFindings(services, emit, s, 'full');
    emitStepResult(emit, step.uses, sr, 'passed', result.output);
    finishStepRun(services, emit, sr, 'passed', { output: result.output });
    return advance(services, emit, row, s.snap, step.id);
  }
  if (result.status === 'waiting') {
    transitionIn(services, emit, row.id, 'waiting', { waitingFor: result.waitFor, from: ['running'] });
    return false;
  }
  applyFindings(services, emit, s, ranFully(s, result) ? 'full' : 'partial');
  const reason = failReason(s, result.reason);
  // Output của bước trượt vẫn lưu (vd. kết quả `check`): `steps.<id>.output` và `session.checks` đọc từ đó.
  emitStepResult(emit, step.uses, sr, 'failed', result.output);
  finishStepRun(services, emit, sr, 'failed', { reason, ...(result.output !== undefined ? { output: result.output } : {}) });
  // Bước phụ (02 §3.7): lỗi nào của chính bước cũng không dừng session. `interrupted` là người hoặc app dừng, không phải lỗi của bước.
  if (step.on_fail === 'ignore' && reason !== 'interrupted') return advance(services, emit, row, s.snap, step.id);
  let onFail = HALTING.has(reason) || reason === 'stuck' || step.on_fail === 'ignore' ? 'stop' : (step.on_fail ?? 'stop');
  // Tiến trình AI chết là lỗi hệ thống như không khởi động được: chưa ai chấm thì không đi tiếp (F07 R3b).
  if (result.cutOff === 'died' && onFail === 'continue') onFail = 'stop';
  if (onFail === 'continue') return advance(services, emit, row, s.snap, step.id);
  const empty = isEmptyReview(step, reason);
  if (onFail !== 'stop' && result.cutOff) {
    if (rerunStep(services, emit, sr, onFail.goto, onFail.max_attempts)) return true;
  } else if (onFail !== 'stop' && !(empty && emptyAgain(services.db, sr)) && gotoStep(services, emit, s.snap, { from: sr, to: onFail.goto, max: onFail.max_attempts, cause: 'goto' })) {
    const target = onFail.feedback === 'findings' && s.findings ? latestStepRun(services.db, sr.sessionId, onFail.goto) : undefined;
    if (target && s.findings) runReviewWrite(services.db, emit, s.findings.selectFeedback(sr, target.id, empty));
    return true;
  }
  const resumable = s.type.defaults.resumable || reason === 'budget_exceeded';
  transitionIn(services, emit, row.id, 'failed', { reason: sessionReason(reason), resumable, from: ['running'], detail: { stepReason: reason } });
  if (reason === 'budget_exceeded') emitBudgetExceeded(services, emit, row.id, 'fail');
  return false;
}

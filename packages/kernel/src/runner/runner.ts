// Runner (F04 plan §1, Phase 2 T-06-11): chạy các bước theo snapshot (INV-04); luồng điều khiển (`when`, `on_fail`,
// gốc template `steps.*`) ở `flow.ts`. Bước `loop: input` (chat): mỗi lượt xong → session `waiting(input)` (nhả slot,
// F04 R2); `input.submit` → `queued` → scheduler → lượt sau.
import type { DecisionRecord, PauseReason, TrustDiff, WorkflowStep, WorkspaceInfo } from '@aidev/contracts';
import { emitBudgetExceeded } from '../budget/index.ts';
import type { Emit } from '@aidev/event-log';
import { createSessionGuards, type SessionGuards } from '@aidev/guard';
import type { KernelServices } from '../services.ts';
import { type Publish, readSessionRow, requireSessionRow, type SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { transition, transitionIn } from '../session/transition.ts';
import { createAgentGateway, realCwd } from './agent-gateway.ts';
import { stepAttachments } from './attachments.ts';
import { finishCutShort } from './cut-short.ts';
import { createGitConfigGuard, settleGitConfigFailure, type GitConfigFailure, type GitConfigGuard } from './git-config-guard.ts';
import { createGitGateway } from './git-gateway.ts';
import { headRecorder } from './heads.ts';
import { advance, openStepRun, renderConfig, renderCriteria, sessionReason, settleStep, lacksAgent, skipStep, templateRoot, whenHolds } from './flow.ts';
import { ReviewConflict } from './findings.ts';
import { readSnapshot, type Snapshot } from './snapshot.ts';
import { chatState, closeCancelledRuns, finishStepRun, fromEmptyReview, gotoOrigin, latestStepRun, readStepRun, writeChatState, type StepRunRow } from './step-runs.ts';
import type { StepContext, StepResult } from './step-type.ts';
import { TemplateError } from './template.ts';
import { isAgentStep } from '@aidev/contracts';
import { clearResumeNote, readResumeNote } from '../session/resume.ts';
import { createHumanGateway, humanFeedbackOf, resumeHumanWait, settleHumanWait, takeHumanWait } from '../human/gateway.ts';
import { markStepFiles, stepPendingFiles } from './step-files.ts';
import { ensureWorkspace, workspaceHandle } from './workspace.ts';
import { disabledDecisionGateway, openDecisions, writeDecisions } from '../decider/index.ts';

/** Vì sao lượt đang chạy bị dừng: Dừng lượt (F04 R5), huỷ session, tắt engine (recover xử lý sau). */
export type AbortWhy = 'cancel_turn' | 'cancel' | 'shutdown';

/** Hạn chờ bước dừng sau `session.cancel` (NFR-05): quá hạn → step run `cancelled` dù bước chưa trả về. */
export const CANCEL_DEADLINE_MS = 10_000;

export interface RunnerDeps {
  services: KernelServices;
  rt: KernelRuntime;
  publish: Publish;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  onError?(err: unknown): void;
}

export interface Runner {
  /** Bắt đầu chạy session vừa vào `running` (scheduler gọi). */
  start(sessionId: string): void;
  /** Kết thúc session mà app đóng giữa bước phụ, mọi bước chính đã xong (`recover()` gọi; lease đã thuộc engine này). */
  finish(sessionId: string): void;
  /**
   * Đánh dấu tạm dừng (F03 R1, F16 R18): session chuyển `paused` ở ranh giới bước kế tiếp (bước đang chạy không bị
   * huỷ). Gọi lại khi đang chờ → giữ lý do mới nhất. `false` nếu session không chạy ở engine này.
   */
  pause(sessionId: string, reason: PauseReason): boolean;
  /** Đã nhận `session.pause`, đang chờ ranh giới bước ở engine này (`SessionDetail.pausePending`). */
  pausePending(sessionId: string): boolean;
  /** Dừng lượt đang chạy của session; `false` nếu session không có lượt nào đang chạy ở engine này. */
  abort(sessionId: string, why: AbortWhy): boolean;
  /** Dừng mọi lượt đang chạy (tắt engine). */
  abortAll(why: AbortWhy): void;
  /** Chờ mọi lượt đang chạy kết thúc. */
  idle(): Promise<void>;
}

export { sessionReason };

export function realSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

interface Active {
  ac: AbortController;
  why: AbortWhy | null;
  /** Tạm dừng đang chờ ranh giới bước (`session.pause`). */
  pause: PauseReason | null;
  /** Hạn chờ bước dừng sau `session.cancel`. */
  deadline?: NodeJS.Timeout;
  /** Guard script của lần chạy này (T-06-23), dựng ở bước đầu có project; đóng khi session rời `running`. */
  guards: SessionGuards | null;
}

/** Ranh giới bước có lệnh tạm dừng đang chờ: `running → paused` (nhả slot + lease trong `transitionIn`, INV-05). */
function pauseIn(services: KernelServices, emit: Emit, id: string, reason: PauseReason): void {
  transitionIn(services, emit, id, 'paused', { actor: 'user', from: ['running'], pauseReason: reason, detail: { cause: 'pause', pauseReason: reason } });
}

/** `ctx.resumeNote` (T-06-13): ghi chú resume đang chờ, chỉ cho bước agent. */
function resumeNoteOf(services: KernelServices, sessionId: string, step: WorkflowStep): { resumeNote?: string } {
  const note = isAgentStep(step) ? readResumeNote(services.db, sessionId) : null;
  return note === null ? {} : { resumeNote: note };
}

function buildContext(
  d: RunnerDeps, row: SessionRow, snap: Snapshot, step: WorkflowStep, sr: StepRunRow, config: unknown, a: Active, ws: WorkspaceInfo | null,
  guard: GitConfigGuard | null,
): StepContext {
  const { services, rt } = d;
  const chat = step.loop === 'input' ? chatState(sr) : null;
  const project = row.projectId ? (rt.projects.get(row.projectId) ?? null) : null;
  // Session có worktree (F10 R1): agent chạy và guard tính phạm vi trong worktree, không phải thư mục project của dev.
  const agentProject = project && ws ? { ...project, path: ws.path } : project;
  const origin = gotoOrigin(services.db, sr);
  const nothingToReview = fromEmptyReview(services.db, snap.workflow.steps, origin);
  const feedback = origin ? rt.findings?.feedback(origin) : undefined;
  if (project && agentProject) {
    a.guards ??= createSessionGuards({
      sessionId: row.id, projectId: project.id, snapshotHash: snap.hash, guards: snap.guards, appGuards: rt.settings.guards?.bind(rt.settings),
      host: rt.guardScripts, trust: rt.guardTrust, cwd: realCwd(agentProject.path), projectPath: project.path, onError: d.onError,
    });
  }
  const humanFeedback = humanFeedbackOf(services.db, sr);
  const message = chat && chat.pendingInput !== null ? { no: chat.messageNo, text: chat.pendingInput } : null;
  const attached = stepAttachments(rt, snap, step, { sessionId: row.id, message },
    (block) => (renderConfig(step, templateRoot(services, rt, row, snap), snap, block) as { prompt?: string }).prompt);
  const agents = createAgentGateway({
    services, rt, publish: d.publish, snapshot: snap, project: agentProject, sessionId: row.id, stepRun: sr, signal: a.ac.signal, guards: a.guards,
    ...(attached ? { attachments: attached.sent } : {}),
  });
  const gateways = rt.stepGateways({ sessionId: row.id, stepRunId: sr.id, projectId: row.projectId });
  return {
    // Spread trước: khoá của lõi đứng sau nên không bị bản cài gateway đè.
    ...gateways,
    ...(guard ? { checks: guard.wrapChecks(gateways.checks) } : {}),
    // `ctx.decide` (F14, T-14-15): bản cài của `service-decisions`; chưa nối → `escalate_human` cause `disabled`.
    decide: rt.decide?.({ sessionId: row.id, stepRunId: sr.id, projectId: row.projectId }) ?? disabledDecisionGateway(services.now),
    // `ctx.human` của lõi trên port `ReviewPort` (F09, T-09-02); chưa nối port → gateway của engine-host.
    ...(rt.review ? { human: createHumanGateway(services, rt.review, { sessionId: row.id, stepRunId: sr.id }) } : {}),
    ...(humanFeedback ? { humanFeedback } : {}),
    promptText: snap.prompts[(step.with as { prompt_file?: string } | undefined)?.prompt_file ?? ''],
    config, step, project, stepRunId: sr.id, attempt: sr.attempt, iteration: sr.iteration, cause: sr.cause ?? 'start',
    ...(nothingToReview ? { nothingToReview } : {}),
    ...(feedback?.length ? { feedback } : {}),
    ...(attached ? { attachments: attached.step } : {}),
    ...resumeNoteOf(services, row.id, step),
    ...(ws && rt.worktrees ? { workspace: workspaceHandle(rt.worktrees, ws, stepPendingFiles({ services, port: rt.worktrees, ws }, sr)) } : {}),
    // `ctx.git` thật cho session có worktree (T-10-09); đứng sau `stepGateways` nên thay bản `unsupported`.
    ...(ws && rt.worktrees && rt.sessionGit
      ? { git: createGitGateway({ services, worktrees: rt.worktrees, git: rt.sessionGit, row, stepRunId: sr.id, snap, ws, signal: a.ac.signal, onError: d.onError }) }
      : {}),
    session: {
      id: row.id, seq: row.seq, title: row.title, request: row.request, params: JSON.parse(row.paramsJson) as StepContext['session']['params'],
      iteration: row.iteration, projectId: row.projectId,
    },
    turn: { index: (chat?.turns ?? 0) + 1, input: chat?.pendingInput ?? null },
    // Session có worktree: mỗi lượt agent được bọc chụp / so cấu hình git (T-10-08).
    agents: guard ? guard.wrap(agents) : agents,
    signal: a.ac.signal,
    sleep: d.sleep ?? realSleep,
  };
}

/** Bước hội thoại: lượt xong / lỗi / bị dừng đều KHÔNG chạy lại lượt đó (F04 R5, R9); step run vẫn mở. */
function settleLoop(services: KernelServices, emit: Emit, row: SessionRow, sr: StepRunRow, result: StepResult, a: Active): void {
  const why = a.why;
  const cur = chatState(readStepRun(services.db, sr.id));
  const done = result.status === 'passed';
  const stopped = why === 'cancel_turn';
  writeChatState(services.db, sr.id, {
    ...cur,
    turns: cur.turns + (stopped && !done ? 0 : 1),
    pendingInput: null,
    lastFinalText: done ? ((result.output as { finalText?: string }).finalText ?? null) : cur.lastFinalText,
  });
  if (result.status === 'failed' && !stopped) {
    transitionIn(services, emit, row.id, 'failed', { reason: sessionReason(result.reason), resumable: true, from: ['running'], detail: { stepReason: result.reason } });
    if (result.reason === 'budget_exceeded') emitBudgetExceeded(services, emit, row.id, 'ask');
    return;
  }
  // Lượt xong là ranh giới của bước hội thoại: có lệnh tạm dừng → `paused`; Tiếp tục đưa session về `waiting(input)`.
  if (a.pause) return pauseIn(services, emit, row.id, a.pause);
  transitionIn(services, emit, row.id, 'waiting', { waitingFor: 'input', from: ['running'], ...(stopped ? { detail: { cause: 'cancel_turn' } } : {}) });
}

/** Bước dừng vì cấu hình git (T-10-08): kết quả của bước bị bỏ, chỉ giữ output; luôn trả `false` (không chạy bước kế). */
function settleGuard(
  d: RunnerDeps, row: SessionRow, step: WorkflowStep, sr: StepRunRow, output: unknown, failure: GitConfigFailure,
  decisions: readonly DecisionRecord[] = [],
): false {
  d.services.events.transact((emit) => {
    if (requireSessionRow(d.services.db, row.id).state !== 'running') return;
    writeDecisions(d.services, emit, decisions);
    settleGitConfigFailure(d.services, emit, { sessionId: row.id, sr, loop: step.loop === 'input', output, failure });
  });
  return false;
}

/** Guard `.aidev/` chưa tin cậy (02 §7.3, INV-21; T-06-23): bước `failed: config_error`, diff ở `output_json.untrustedCommand`. */
function untrustedGuard(db: KernelServices['db'], step: WorkflowStep, sr: StepRunRow, result: StepResult, diff: TrustDiff): StepResult {
  const extra = { untrustedCommand: diff };
  if (step.loop === 'input') writeChatState(db, sr.id, { ...chatState(readStepRun(db, sr.id)), ...extra });
  const partial = result.status !== 'waiting' && typeof result.output === 'object' ? result.output : {};
  return { status: 'failed', reason: 'config_error', findings: [], output: { ...partial, ...extra } };
}

/** Kết quả bước đã rollback vì dữ liệu finding đổi giữa chừng: bước lỗi hệ thống, chạy tiếp được; luôn trả `false`. */
function settleConflict(services: KernelServices, sr: StepRunRow, decisions: readonly DecisionRecord[]): false {
  services.events.transact((emit) => {
    writeDecisions(services, emit, decisions); // đã rollback ở trên; kết quả thật của bước là lỗi này
    finishStepRun(services, emit, sr, 'failed', { reason: 'internal_error' });
    transitionIn(services, emit, sr.sessionId, 'failed', { reason: 'internal_error', resumable: true, from: ['running'] });
  });
  return false;
}

/** Một bước: trả `true` nếu runner nên chạy tiếp bước kế. */
async function runStep(d: RunnerDeps, row: SessionRow, snap: Snapshot, step: WorkflowStep, a: Active, ws: WorkspaceInfo | null): Promise<boolean> {
  const { services, rt } = d;
  const type = rt.steps.get(step.uses);
  if (!type) {
    transition(services, row.id, 'failed', { reason: 'config_error', from: ['running'], detail: { stepId: step.id } });
    return false;
  }
  const root = templateRoot(services, rt, row, snap);
  if (latestStepRun(services.db, row.id, step.id)?.state !== 'running' && !whenHolds(step, root)) return skipStep(services, row, snap, step);
  const noNotes = rt.notes?.skip({ sessionId: row.id, step }) ?? null;
  if (noNotes !== null) return skipStep(services, row, snap, step, { noNotes });
  if (lacksAgent(step, snap)) return skipStep(services, row, snap, step, { reason: 'no_agent' });
  const sr = openStepRun(services, row, step);
  const chat = step.loop === 'input' ? chatState(sr) : null;
  if (chat && chat.turns > 0 && chat.pendingInput === null) {
    transition(services, row.id, 'waiting', { waitingFor: 'input', from: ['running'] });
    return false;
  }
  // Step run đang chờ người (F09): session chạy lại sau quyết định → lõi áp quyết định, bước không chạy lại.
  const decided = rt.review && step.loop !== 'input' ? resumeHumanWait(services, rt.review, { row, snap, step, sr, type }) : null;
  if (decided !== null) return decided;
  let config: unknown;
  let criteria: string | undefined;
  try {
    config = type.parseConfig(renderConfig(step, root, snap));
    criteria = renderCriteria(step, root, snap);
  } catch (err) {
    return services.events.transact((emit) => {
      finishStepRun(services, emit, sr, 'failed', { reason: err instanceof TemplateError ? 'template_error' : 'config_error' });
      if (step.on_fail === 'ignore') return advance(services, emit, row, snap, step.id);
      transitionIn(services, emit, row.id, 'failed', { reason: 'config_error', from: ['running'] });
      return false;
    });
  }
  const guard = ws && rt.worktrees ? createGitConfigGuard({ services, port: rt.worktrees, sessionId: row.id, ws }) : null;
  // Ảnh chụp của lượt agent trước chưa được so (engine dừng giữa lượt): so trước khi bước chạy lệnh git nào.
  const pending = guard ? await guard.pending() : null;
  if (pending) return settleGuard(d, row, step, sr, undefined, pending);
  // `head_before` / `head_after` của bước đổi HEAD (`git.commit`, 02 §10.1; T-10-10).
  const heads = ws && rt.worktrees && type.defaults.recordHead ? headRecorder(services, rt.worktrees, ws, sr.id, d.onError) : null;
  await heads?.before();
  if (ws && rt.worktrees) await markStepFiles({ services, port: rt.worktrees, ws }, step, sr, d.onError);
  let result: StepResult;
  const closeDecisions = openDecisions(services, sr);
  try {
    result = await type.run({ ...buildContext(d, row, snap, step, sr, config, a, ws, guard), ...(criteria === undefined ? {} : { criteria }) });
  } catch (err) {
    d.onError?.(err);
    result = { status: 'failed', reason: 'internal_error', findings: [] };
  }
  const human = takeHumanWait(services, sr.id);
  const decisions = closeDecisions();
  await heads?.after();
  const notes = result.status === 'waiting' ? null : await rt.notes?.read({ sessionId: row.id, step, stepRunId: sr.id, output: result.output });
  if (a.why === 'cancel' || a.why === 'shutdown') return false; // lệnh huỷ / recover đổi trạng thái
  // Bước agent đã chạy với ghi chú resume (02 §2.5): ghi chú chỉ cho bước agent kế tiếp, không lặp lại ở bước sau.
  if (isAgentStep(step)) clearResumeNote(services.db, row.id);
  const untrusted = a.guards?.untrusted();
  if (untrusted) result = untrustedGuard(services.db, step, sr, result, untrusted);
  const gf = guard?.failure();
  if (gf) return settleGuard(d, row, step, sr, result.status === 'waiting' ? undefined : result.output, gf, decisions);
  try {
    return services.events.transact((emit) => {
      if (requireSessionRow(services.db, row.id).state !== 'running') return false;
      writeDecisions(services, emit, decisions); // INV-16: cùng transaction với kết quả bước
      notes?.(emit);
      if (step.loop !== 'input' && settleHumanWait(services, emit, sr, result, human, rt.findings)) return false;
      // Guard chưa tin cậy thì người phải xem, kể cả ở bước phụ (INV-21).
      const settled = untrusted && step.on_fail === 'ignore' ? { ...step, on_fail: 'stop' as const } : step;
      if (step.loop !== 'input') return settleStep(services, emit, { row, snap, step: settled, sr, result, type, findings: rt.findings });
      settleLoop(services, emit, row, sr, result, a);
      return false;
    });
  } catch (err) {
    if (!(err instanceof ReviewConflict)) throw err;
    // Phần ghi finding đụng dữ liệu đã đổi (02 §10.3): cả kết quả bước rollback → bước lỗi hệ thống, resume được.
    d.onError?.(err);
    return settleConflict(services, sr, decisions);
  }
}

async function runSession(d: RunnerDeps, id: string, a: Active): Promise<void> {
  const first = readSessionRow(d.services.db, id);
  if (first?.state !== 'running' || a.why !== null) return;
  // Lần chạy đầu của session có base đã chốt: tạo worktree trước bước đầu tiên (F10 R1, T-10-08).
  const ws = await ensureWorkspace(d, first, a.ac.signal);
  if (ws === 'stop') return;
  for (;;) {
    const row = readSessionRow(d.services.db, id);
    if (row?.state !== 'running' || a.why !== null) return;
    const snap = readSnapshot(d.services.db, row.snapshot);
    const step = snap.workflow.steps.find((s) => s.id === row.currentStepId) ?? snap.workflow.steps[0];
    if (!step) {
      transition(d.services, id, 'succeeded', { from: ['running'] });
      return;
    }
    const pause = a.pause;
    if (pause) {
      d.services.events.transact((emit) => pauseIn(d.services, emit, id, pause));
      return;
    }
    if (!(await runStep(d, row, snap, step, a, ws))) return;
  }
}

export function createRunner(deps: RunnerDeps): Runner {
  const active = new Map<string, Active>();
  const inflight = new Set<Promise<void>>();
  const onError = deps.onError ?? (() => {});
  const crash = (id: string, a: Active, err: unknown) => {
    onError(err);
    try {
      if (readSessionRow(deps.services.db, id)?.state === 'running' && a.why === null) {
        transition(deps.services, id, 'failed', { reason: 'internal_error', resumable: true, from: ['running'] });
      }
    } catch (e) {
      onError(e);
    }
  };
  const closeCancelled = (id: string, late: boolean) => {
    try {
      if (closeCancelledRuns(deps.services, id) > 0 && late) onError(new Error(`session ${id}: bước không dừng trong ${CANCEL_DEADLINE_MS} ms sau khi huỷ`));
    } catch (e) {
      onError(e);
    }
  };
  const launch = (id: string, work: (a: Active) => Promise<void>) => {
    if (active.has(id)) return;
    const a: Active = { ac: new AbortController(), why: null, pause: null, guards: null };
    active.set(id, a);
    const p = work(a)
      .catch((err: unknown) => crash(id, a, err))
      .finally(() => {
        clearTimeout(a.deadline);
        if (a.deadline) closeCancelled(id, false);
        a.guards?.close();
        active.delete(id);
        inflight.delete(p);
      });
    inflight.add(p);
  };
  return {
    start: (id) => launch(id, (a) => runSession(deps, id, a)),
    finish: (id) => launch(id, (a) => finishCutShort(deps, id, () => a.why !== null)),
    pause(id, reason) {
      const a = active.get(id);
      if (!a) return false;
      if (a.why === null) a.pause = reason; // đang huỷ / tắt engine: lệnh đó quyết định trạng thái
      return true;
    },
    pausePending(id) {
      const a = active.get(id);
      return a !== undefined && a.why === null && a.pause !== null;
    },
    abort(id, why) {
      const a = active.get(id);
      if (!a) return false;
      a.why ??= why;
      if (why === 'cancel') {
        a.deadline ??= setTimeout(() => {
          a.guards?.close(); // bước treo: không để guard giữ worktree
          closeCancelled(id, true);
        }, CANCEL_DEADLINE_MS);
      }
      a.ac.abort(why);
      return true;
    },
    abortAll(why) {
      for (const [, a] of active) {
        clearTimeout(a.deadline);
        delete a.deadline; // engine tắt: recover đóng step run còn mở ở lần khởi động sau
        a.why ??= why;
        a.ac.abort(why);
      }
    },
    async idle() {
      while (inflight.size > 0) await Promise.allSettled([...inflight]);
    },
  };
}

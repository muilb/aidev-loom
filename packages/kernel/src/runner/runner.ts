// Runner tối thiểu (F04 plan §1): chạy tuần tự các bước theo snapshot (INV-04). Bước `loop: input` (chat):
// mỗi lượt xong → session `waiting(input)` (nhả slot, F04 R2); `input.submit` → `queued` → scheduler → lượt sau.
import type { SessionFailReason, StepRunReason, WorkflowStep } from '@aidev/contracts';
import { emitBudgetExceeded } from '../budget/index.ts';
import type { Emit } from '../events/index.ts';
import type { KernelServices } from '../services.ts';
import { type Publish, readSessionRow, requireSessionRow, type SessionRow } from '../session/repo.ts';
import type { KernelRuntime } from '../session/runtime.ts';
import { transition, transitionIn } from '../session/transition.ts';
import { createAgentGateway } from './agent-gateway.ts';
import { readSnapshot, type Snapshot } from './snapshot.ts';
import { chatState, finishStepRun, latestStepRun, readStepRun, startStepRun, writeChatState, type StepRunRow } from './step-runs.ts';
import type { StepContext, StepResult, StepType } from './step-type.ts';
import { renderDeep, TemplateError } from './template.ts';

/** Vì sao lượt đang chạy bị dừng: Dừng lượt (F04 R5), huỷ session, tắt engine (recover xử lý sau). */
export type AbortWhy = 'cancel_turn' | 'cancel' | 'shutdown';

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
  /** Dừng lượt đang chạy của session; `false` nếu session không có lượt nào đang chạy ở engine này. */
  abort(sessionId: string, why: AbortWhy): boolean;
  /** Dừng mọi lượt đang chạy (tắt engine). */
  abortAll(why: AbortWhy): void;
  /** Chờ mọi lượt đang chạy kết thúc. */
  idle(): Promise<void>;
}

/** Lý do step run → `stateReason` của session (02 §13). */
export function sessionReason(r: StepRunReason): SessionFailReason {
  switch (r) {
    case 'provider_auth':
      return 'agent_auth';
    case 'agent_quota':
    case 'agent_model_unavailable':
    case 'budget_exceeded':
    case 'config_error':
    case 'internal_error':
    case 'interrupted':
      return r;
    default:
      return 'step_failed';
  }
}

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
}

function templateRoot(rt: KernelRuntime, row: SessionRow): Record<string, unknown> {
  const project = row.projectId ? rt.projects.get(row.projectId) : undefined;
  return {
    params: JSON.parse(row.paramsJson) as unknown,
    session: { request: row.request ?? '', title: row.title, seq: row.seq, id: row.id, iteration: row.iteration },
    project: { name: project?.name ?? '' },
    app: { locale: rt.settings.locale() },
  };
}

/** Step run đang mở của bước, hoặc step run mới (`start` / `resume`). Chat sau resume giữ hội thoại của step run trước. */
function openStepRun(services: KernelServices, row: SessionRow, step: WorkflowStep): StepRunRow {
  const prev = latestStepRun(services.db, row.id, step.id);
  if (prev?.state === 'running') return prev;
  return services.events.transact((emit) => startStepRun(services, emit, {
    sessionId: row.id, stepId: step.id, iteration: row.iteration, cause: prev ? 'resume' : 'start', causeStepRunId: prev?.id ?? null,
    ...(step.loop === 'input' && prev ? { output: { ...chatState(prev), pendingInput: null } } : {}),
  }));
}

function buildContext(d: RunnerDeps, row: SessionRow, snap: Snapshot, step: WorkflowStep, sr: StepRunRow, config: unknown, a: Active): StepContext {
  const { services, rt } = d;
  const chat = step.loop === 'input' ? chatState(sr) : null;
  const project = row.projectId ? (rt.projects.get(row.projectId) ?? null) : null;
  return {
    // Spread trước: khoá của lõi đứng sau nên không bị bản cài gateway đè.
    ...rt.stepGateways({ sessionId: row.id, stepRunId: sr.id, projectId: row.projectId }),
    config, step, project, stepRunId: sr.id, attempt: sr.attempt, iteration: sr.iteration, cause: sr.cause ?? 'start',
    session: {
      id: row.id, seq: row.seq, title: row.title, request: row.request, params: JSON.parse(row.paramsJson) as StepContext['session']['params'],
      iteration: row.iteration, projectId: row.projectId,
    },
    turn: { index: (chat?.turns ?? 0) + 1, input: chat?.pendingInput ?? null },
    agents: createAgentGateway({ services, rt, publish: d.publish, snapshot: snap, project, sessionId: row.id, stepRun: sr, signal: a.ac.signal }),
    signal: a.ac.signal,
    sleep: d.sleep ?? realSleep,
  };
}

/** Bước hội thoại: lượt xong / lỗi / bị dừng đều KHÔNG chạy lại lượt đó (F04 R5, R9); step run vẫn mở. */
function settleLoop(services: KernelServices, emit: Emit, row: SessionRow, sr: StepRunRow, result: StepResult, why: AbortWhy | null): void {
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
  transitionIn(services, emit, row.id, 'waiting', { waitingFor: 'input', from: ['running'], ...(stopped ? { detail: { cause: 'cancel_turn' } } : {}) });
}

/** Bước thường: trả `true` nếu chạy tiếp bước kế. */
function settleStep(services: KernelServices, emit: Emit, row: SessionRow, step: WorkflowStep, sr: StepRunRow, result: StepResult, type: StepType): boolean {
  if (result.status === 'passed') {
    finishStepRun(services, emit, sr, 'passed', { output: result.output });
    const steps = readSnapshot(services.db, row.snapshot).workflow.steps;
    const next = steps[steps.findIndex((s) => s.id === step.id) + 1];
    if (next) {
      services.db.prepare('UPDATE sessions SET current_step_id = ? WHERE id = ?').run(next.id, row.id);
      return true;
    }
    transitionIn(services, emit, row.id, 'succeeded', { from: ['running'] });
    return false;
  }
  if (result.status === 'waiting') {
    transitionIn(services, emit, row.id, 'waiting', { waitingFor: result.waitFor, from: ['running'] });
    return false;
  }
  finishStepRun(services, emit, sr, 'failed', { reason: result.reason });
  const resumable = type.defaults.resumable || result.reason === 'budget_exceeded';
  transitionIn(services, emit, row.id, 'failed', { reason: sessionReason(result.reason), resumable, from: ['running'], detail: { stepReason: result.reason } });
  if (result.reason === 'budget_exceeded') emitBudgetExceeded(services, emit, row.id, 'fail');
  return false;
}

/** Một bước: trả `true` nếu runner nên chạy tiếp bước kế. */
async function runStep(d: RunnerDeps, row: SessionRow, snap: Snapshot, step: WorkflowStep, a: Active): Promise<boolean> {
  const { services, rt } = d;
  const type = rt.steps.get(step.uses);
  if (!type) {
    transition(services, row.id, 'failed', { reason: 'config_error', from: ['running'], detail: { stepId: step.id } });
    return false;
  }
  const sr = openStepRun(services, row, step);
  const chat = step.loop === 'input' ? chatState(sr) : null;
  if (chat && chat.turns > 0 && chat.pendingInput === null) {
    transition(services, row.id, 'waiting', { waitingFor: 'input', from: ['running'] });
    return false;
  }
  let config: unknown;
  try {
    config = type.parseConfig(renderDeep(step.with, templateRoot(rt, row)));
  } catch (err) {
    services.events.transact((emit) => {
      finishStepRun(services, emit, sr, 'failed', { reason: err instanceof TemplateError ? 'template_error' : 'config_error' });
      transitionIn(services, emit, row.id, 'failed', { reason: 'config_error', from: ['running'] });
    });
    return false;
  }
  let result: StepResult;
  try {
    result = await type.run(buildContext(d, row, snap, step, sr, config, a));
  } catch (err) {
    d.onError?.(err);
    result = { status: 'failed', reason: 'internal_error', findings: [] };
  }
  if (a.why === 'cancel' || a.why === 'shutdown') return false; // lệnh huỷ / recover đổi trạng thái
  return services.events.transact((emit) => {
    if (requireSessionRow(services.db, row.id).state !== 'running') return false;
    if (step.loop !== 'input') return settleStep(services, emit, row, step, sr, result, type);
    settleLoop(services, emit, row, sr, result, a.why);
    return false;
  });
}

async function runSession(d: RunnerDeps, id: string, a: Active): Promise<void> {
  for (;;) {
    const row = readSessionRow(d.services.db, id);
    if (row?.state !== 'running' || a.why !== null) return;
    const snap = readSnapshot(d.services.db, row.snapshot);
    const step = snap.workflow.steps.find((s) => s.id === row.currentStepId) ?? snap.workflow.steps[0];
    if (!step) {
      transition(d.services, id, 'succeeded', { from: ['running'] });
      return;
    }
    if (!(await runStep(d, row, snap, step, a))) return;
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
  return {
    start(id) {
      if (active.has(id)) return;
      const a: Active = { ac: new AbortController(), why: null };
      active.set(id, a);
      const p = runSession(deps, id, a)
        .catch((err: unknown) => crash(id, a, err))
        .finally(() => {
          active.delete(id);
          inflight.delete(p);
        });
      inflight.add(p);
    },
    abort(id, why) {
      const a = active.get(id);
      if (!a) return false;
      a.why ??= why;
      a.ac.abort(why);
      return true;
    },
    abortAll(why) {
      for (const [, a] of active) {
        a.why ??= why;
        a.ac.abort(why);
      }
    },
    async idle() {
      while (inflight.size > 0) await Promise.allSettled([...inflight]);
    },
  };
}

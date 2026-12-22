// T-03-06: `session.pause` (F03 R1, F16 R18, 02 §2.2) — `running` dừng ở ranh giới bước (nhả slot + lease), `queued` →
// `paused` ngay chỉ khi thoát app, `pause_reason` ghi / xoá cùng transaction chuyển state.
import { WorkflowSchema, type SessionDetail, type StepResult, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { StepType } from '../src/runner/index.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { reply } from './helpers/fake-agent.ts';
import { CHAT_WORKFLOW, PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

/** Step type `test.gate`: bước chờ tới khi test gọi `release(stepId, kết quả)`; ghi lại thứ tự bước đã bắt đầu. */
function gate() {
  const started: string[] = [];
  const waiting = new Map<string, (r: StepResult) => void>();
  const type: StepType = {
    id: 'test.gate',
    parseConfig: (raw) => raw ?? {},
    defaults: { timeoutMin: 1, resumable: false, writes: false },
    run(ctx) {
      started.push(ctx.step.id);
      return new Promise<StepResult>((resolve) => waiting.set(ctx.step.id, resolve));
    },
  };
  const release = (stepId: string, r: StepResult = { status: 'passed', output: { ok: true } }) => {
    const done = waiting.get(stepId);
    if (!done) throw new Error(`bước ${stepId} chưa chạy`);
    waiting.delete(stepId);
    done(r);
  };
  return { type, started, release };
}

const FLOW: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [{ id: 'a', uses: 'test.gate' }, { id: 'b', uses: 'test.gate' }],
});

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 2));
  if (!cond()) throw new Error('until: hết giờ');
}

function setup(maxParallel = 2) {
  const g = gate();
  h = chatHarness({ workflows: [FLOW, CHAT_WORKFLOW], extraSteps: [g.type], maxParallel });
  return g;
}

async function create(): Promise<string> {
  const { session } = await call('session.create', { workflowId: 'flow', request: 'việc', projectId: PROJECT_ID });
  return session.id;
}

const call = (name: string, input: Record<string, unknown>) => (h as ChatHarness).call<{ session: SessionDetail }>(name, input);
const pause = (sessionId: string, reason?: 'user' | 'app_quit') => call('session.pause', { sessionId, ...(reason ? { reason } : {}) });
const pauseReason = (id: string) =>
  h?.db.prepare('SELECT pause_reason AS r FROM sessions WHERE id = ?').get<{ r: string | null }>(id)?.r;
const leases = (id: string) => h?.db.prepare('SELECT COUNT(*) AS n FROM leases WHERE session_id = ?').get<{ n: number }>(id)?.n;
const transitions = (id: string) =>
  (h as ChatHarness).committed.filter((e) => e.type === 'session_state' && e.sessionId === id).map((e) => e.payload as Record<string, unknown>);
const stepRunStates = (id: string) =>
  h?.db.prepare('SELECT step_id AS stepId, state FROM step_runs WHERE session_id = ? ORDER BY started_at, id').all<{ stepId: string; state: string }>(id);

describe('kernel/runner — session.pause (T-03-06)', () => {
  it('AC-03-06: running → bước đang chạy không bị huỷ; xong bước → paused (cause pause), nhả lease, bước sau chưa chạy', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    const { session } = await pause(id);
    expect(session.state).toBe('running');
    expect(session.pauseReason).toBeNull();
    expect(leases(id)).toBe(1);
    g.release('a');
    await h?.settle();
    expect(h?.row(id).state).toBe('paused');
    expect(h?.row(id).resumable).toBe(1);
    expect(pauseReason(id)).toBe('user');
    expect(leases(id)).toBe(0);
    expect(g.started).toEqual(['a']);
    expect(stepRunStates(id)).toEqual([{ stepId: 'a', state: 'passed' }]);
    expect(transitions(id).at(-1)).toMatchObject({ from: 'running', to: 'paused', cause: 'pause', pauseReason: 'user' });
    const last = (h as ChatHarness).committed.filter((e) => e.type === 'session_state' && e.sessionId === id).at(-1);
    expect(last?.actor).toBe('user');
    const detail = (await call('session.get', { sessionId: id })) as unknown as SessionDetail;
    expect(detail).toMatchObject({ state: 'paused', pauseReason: 'user', currentStepId: 'b' });
  });

  it('F03 R1: pausePending — true từ lúc nhận lệnh tới ranh giới bước (session.get, kết quả lệnh, topic); paused → false', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    const get = async () => (await call('session.get', { sessionId: id })) as unknown as SessionDetail;
    expect(await get()).toMatchObject({ state: 'running', pausePending: false });
    // Không nối ReviewPort → không biết approval đang chờ: trường vắng.
    expect(await get()).not.toHaveProperty('pendingApprovalId');
    const { session } = await pause(id);
    expect(session).toMatchObject({ state: 'running', pausePending: true });
    expect(await get()).toMatchObject({ state: 'running', pausePending: true });
    // Chờ ranh giới bước không có event: lệnh tự đẩy trạng thái lên topic của session.
    const pushed = (h as ChatHarness).published.filter((p) => p.topic === `session:${id}`).flatMap((p) => (p.events as { session: SessionDetail }[]).map((e) => e.session));
    expect(pushed.at(-1)).toMatchObject({ state: 'running', pausePending: true });
    g.release('a');
    await h?.settle();
    expect(await get()).toMatchObject({ state: 'paused', pausePending: false });
  });

  it('F03 R1: pausePending — huỷ khi đang chờ ranh giới → false', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    await pause(id);
    expect(h?.engine.runner.pausePending(id)).toBe(true);
    await call('session.cancel', { sessionId: id });
    expect(h?.engine.runner.pausePending(id)).toBe(false);
    g.release('a');
    await h?.settle();
  });

  it('F16 R18: running + app_quit → pause_reason app_quit; gọi lại khi đang chờ giữ lý do mới nhất', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    await pause(id, 'user');
    await pause(id, 'app_quit');
    g.release('a');
    await h?.settle();
    expect(h?.row(id).state).toBe('paused');
    expect(pauseReason(id)).toBe('app_quit');
  });

  it('INV-05: nhả slot ở ranh giới → session đang xếp hàng được chạy', async () => {
    const g = setup(1);
    const a = await create();
    await until(() => g.started.length === 1);
    const b = await create();
    expect(h?.row(b).state).toBe('queued');
    await pause(a);
    g.release('a');
    await until(() => g.started.length === 2);
    expect(h?.row(a).state).toBe('paused');
    expect(h?.row(b).state).toBe('running');
    g.release('a');
    await until(() => g.started.length === 3);
    g.release('b');
    await h?.settle();
    expect(h?.row(b).state).toBe('succeeded');
    expect(h?.row(a).state).toBe('paused');
  });

  it('bước trượt ở ranh giới → failed như thường, không paused, pause_reason trống', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    await pause(id);
    g.release('a', { status: 'failed', reason: 'step_failed', findings: [] });
    await h?.settle();
    expect(h?.row(id).state).toBe('failed');
    expect(pauseReason(id)).toBeNull();
  });

  it('bước cuối xong khi đang chờ ranh giới → succeeded (không còn bước để dừng)', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    g.release('a');
    await until(() => g.started.length === 2);
    await pause(id);
    g.release('b');
    await h?.settle();
    expect(h?.row(id).state).toBe('succeeded');
    expect(pauseReason(id)).toBeNull();
  });

  it('Huỷ vẫn dùng được khi đang chờ ranh giới → cancelled, runner không chuyển paused sau đó', async () => {
    const g = setup();
    const id = await create();
    await until(() => g.started.length === 1);
    await pause(id);
    expect((await call('session.cancel', { sessionId: id })).session.state).toBe('cancelled');
    g.release('a');
    await h?.settle();
    expect(h?.row(id).state).toBe('cancelled');
    expect(pauseReason(id)).toBeNull();
    expect(transitions(id).map((t) => t['to'])).not.toContain('paused');
  });

  it('02 §2.2: queued + app_quit → paused ngay, rời hàng đợi; queued + user / không lý do → conflict', async () => {
    const g = setup(1);
    await create();
    await until(() => g.started.length === 1);
    const q = await create();
    expect(h?.row(q).state).toBe('queued');
    await expect(pause(q)).rejects.toMatchObject({ error: { code: 'conflict' } });
    await expect(pause(q, 'user')).rejects.toMatchObject({ error: { code: 'conflict' } });
    expect(h?.row(q).state).toBe('queued');
    expect(pauseReason(q)).toBeNull();
    const { session } = await pause(q, 'app_quit');
    expect(session).toMatchObject({ state: 'paused', pauseReason: 'app_quit', queueReason: null });
    expect(transitions(q).at(-1)).toMatchObject({ from: 'queued', to: 'paused', cause: 'pause', pauseReason: 'app_quit' });
    expect(leases(q)).toBe(0);
  });

  it('rời paused xoá pause_reason; paused / trạng thái cuối → conflict', async () => {
    const g = setup(1);
    await create();
    await until(() => g.started.length === 1);
    const q = await create();
    await pause(q, 'app_quit');
    await expect(pause(q, 'app_quit')).rejects.toMatchObject({ error: { code: 'conflict' } });
    await call('session.cancel', { sessionId: q });
    expect(pauseReason(q)).toBeNull();
    expect((await call('session.get', { sessionId: q }) as unknown as SessionDetail).pauseReason).toBeNull();
    await expect(pause(q, 'app_quit')).rejects.toMatchObject({ error: { code: 'conflict' } });
  });

  it('waiting(input) → conflict; lượt chat đang chạy + pause → hết lượt thì paused thay vì waiting(input)', async () => {
    setup();
    const { session: s } = await call('session.create', { workflowId: 'chat', request: 'xin chào' });
    await h?.settle();
    expect(h?.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    await expect(pause(s.id)).rejects.toMatchObject({ error: { code: 'conflict' } });

    let started = false;
    let finish: () => void = () => {};
    h?.fake.push(async function* () {
      started = true;
      await new Promise<void>((r) => (finish = r));
      yield* reply('xong', { sdk: 'sdk-fake' });
    });
    await call('input.submit', { sessionId: s.id, text: 'tiếp' });
    await until(() => started);
    await pause(s.id);
    finish();
    await h?.settle();
    expect(h?.row(s.id)).toMatchObject({ state: 'paused', waitingFor: null });
    expect(pauseReason(s.id)).toBe('user');
  });

  it('running mà engine này không chạy: lease của executor khác → conflict; không lease khác → paused ngay', async () => {
    setup();
    const { session: s } = await call('session.create', { workflowId: 'chat', request: 'xin chào' });
    await h?.settle();
    // Giả lập session đang chạy ở tiến trình khác (cùng DB), rồi ở engine này nhưng runner đã nhả (ranh giới bước).
    h?.db.prepare("UPDATE sessions SET state = 'running', waiting_for = NULL WHERE id = ?").run(s.id);
    h?.db.prepare("INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, 'exec-khac', 0)").run(s.id);
    await expect(pause(s.id)).rejects.toMatchObject({ error: { code: 'conflict', reason: 'executor' } });
    expect(h?.row(s.id).state).toBe('running');
    h?.db.prepare("UPDATE leases SET executor_id = 'exec-test' WHERE session_id = ?").run(s.id);
    expect((await pause(s.id)).session).toMatchObject({ state: 'paused', pauseReason: 'user' });
    expect(leases(s.id)).toBe(0);
  });
});

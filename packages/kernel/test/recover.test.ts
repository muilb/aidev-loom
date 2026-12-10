// T-04-14: recover sau crash (NFR-06, 02 §14.1) — `running` của executor cũ → `failed: interrupted`, resumable; xoá lease.
import type { SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { recover } from '../src/recover/index.ts';
import { chatState, latestStepRun } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

const leases = () => ch.db.prepare('SELECT session_id AS s, executor_id AS e FROM leases').all<{ s: string; e: string }>();

/** Giả lập crash giữa lượt: session `running`, lease của executor đã chết, (chat) tin người dùng đang xử lý. */
function crashMidTurn(id: string, pendingInput?: string): void {
  ch.db.prepare(`UPDATE sessions SET state = 'running', waiting_for = NULL WHERE id = ?`).run(id);
  ch.db.prepare('INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, 0)').run(id, 'exec-dead');
  if (pendingInput !== undefined) {
    const sr = latestStepRun(ch.db, id, 'chat');
    if (!sr) throw new Error('không có step run');
    ch.db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(JSON.stringify({ ...chatState(sr), pendingInput }), sr.id);
  }
}

describe('kernel/recover (T-04-14)', () => {
  it('NFR-06: session running của executor cũ → failed: interrupted, resumable; lease cũ bị xoá; session đã xong giữ nguyên', async () => {
    ch = chatHarness();
    const a = await ch.create('a');
    const b = await ch.create('b');
    await ch.settle();
    ch.db.prepare(`UPDATE sessions SET state = 'succeeded', waiting_for = NULL, ended_at = 1 WHERE id = ?`).run(b.id);
    crashMidTurn(a.id, 'câu đang hỏi');
    const r = recover(ch.services, 'exec-test');
    expect(r).toEqual({ interrupted: [a.id], leasesCleared: 1 });
    expect(ch.row(a.id)).toMatchObject({ state: 'failed', stateReason: 'interrupted', resumable: 1 });
    expect(ch.row(b.id).state).toBe('succeeded');
    expect(leases()).toEqual([]);
    expect(ch.committed.at(-1)).toMatchObject({ type: 'session_state', payload: { from: 'running', to: 'failed', reason: 'interrupted', cause: 'recover' } });
    // bước hội thoại giữ step run mở
    expect(latestStepRun(ch.db, a.id, 'chat')?.state).toBe('running');
    await ch.settle();
  });

  it('NFR-06: chat bị gián đoạn giữa lượt → session.resume chạy lại tin chưa được trả lời rồi về waiting(input)', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await ch.settle();
    crashMidTurn(s.id, 'câu chưa trả lời');
    recover(ch.services, 'exec-test');
    await ch.call<{ session: SessionDetail }>('session.resume', { sessionId: s.id });
    await ch.settle();
    expect(ch.fake.inputs[1]?.prompt).toBe('câu chưa trả lời');
    expect(ch.row(s.id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
  });

  it('bước thường đang chạy → step run failed: interrupted; resume mở lần chạy mới (cause resume)', async () => {
    ch = chatHarness();
    let release = () => {};
    ch.fake.push(async function* () {
      await new Promise<void>((r) => (release = r));
      yield { type: 'error', code: 'aborted', message: 'x', retryable: false };
    });
    const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'ticket', params: { ticket: 'WEB-1' }, projectId: PROJECT_ID });
    for (let i = 0; i < 200 && !latestStepRun(ch.db, session.id, 'plan'); i++) await new Promise((r) => setTimeout(r, 2));
    // "crash": runner của executor này bỏ lượt (shutdown), lease đổi sang executor đã chết
    ch.engine.runner.abortAll('shutdown');
    release();
    await ch.engine.runner.idle();
    ch.db.prepare('UPDATE leases SET executor_id = ? WHERE session_id = ?').run('exec-dead', session.id);
    recover(ch.services, 'exec-test');
    expect(latestStepRun(ch.db, session.id, 'plan')).toMatchObject({ state: 'failed', reason: 'interrupted' });
    expect(ch.row(session.id)).toMatchObject({ state: 'failed', stateReason: 'interrupted', resumable: 1 });
    await ch.call('session.resume', { sessionId: session.id });
    await ch.settle();
    expect(latestStepRun(ch.db, session.id, 'plan')).toMatchObject({ state: 'passed', cause: 'resume' });
  });

  it('lease của chính executor mới được giữ (chạy lại recover không phá session đang chạy)', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await ch.settle();
    ch.db.prepare(`UPDATE sessions SET state = 'running', waiting_for = NULL WHERE id = ?`).run(s.id);
    ch.db.prepare('INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, 0)').run(s.id, 'exec-test');
    expect(recover(ch.services, 'exec-test')).toEqual({ interrupted: [], leasesCleared: 0 });
    expect(ch.row(s.id).state).toBe('running');
    ch.db.prepare('DELETE FROM leases').run();
    ch.db.prepare(`UPDATE sessions SET state = 'waiting', waiting_for = 'input' WHERE id = ?`).run(s.id);
  });
});

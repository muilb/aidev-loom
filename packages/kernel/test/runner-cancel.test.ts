// T-04-13: `session.cancelTurn` (F04 R5, AC-04-04) và `session.cancel` (02 §2.2, NFR-05).
import type { SessionDetail } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { latestStepRun } from '../src/runner/index.ts';
import { chatHarness, type ChatHarness } from './helpers/chat-harness.ts';
import { hang } from './helpers/fake-agent.ts';

let ch: ChatHarness;
afterEach(() => ch?.dispose());

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 2));
  if (!cond()) throw new Error('until: hết giờ');
}

const cmd = (name: 'session.cancelTurn' | 'session.cancel', sessionId: string) => ch.call<{ session: SessionDetail }>(name, { sessionId });
const leases = () => ch.db.prepare('SELECT COUNT(*) AS n FROM leases').get<{ n: number }>()?.n;

async function runningChat(): Promise<string> {
  let started = false;
  ch.fake.push(hang(() => (started = true)));
  const s = await ch.create('việc dài');
  await until(() => started);
  return s.id;
}

describe('kernel/runner — Dừng lượt / Dừng session (T-04-13)', () => {
  it('AC-04-04: session.cancelTurn → lượt bị huỷ ≤ 5 s, session waiting(input) (cause cancel_turn), gửi tin tiếp được', async () => {
    ch = chatHarness();
    const id = await runningChat();
    const t0 = Date.now();
    const { session } = await cmd('session.cancelTurn', id);
    expect(session.state).toBe('running');
    await ch.settle();
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(ch.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
    const last = ch.committed.filter((e) => e.type === 'session_state').at(-1);
    expect(last?.payload).toMatchObject({ from: 'running', to: 'waiting', cause: 'cancel_turn' });
    expect(latestStepRun(ch.db, id, 'chat')?.state).toBe('running');
    await ch.submit(id, 'tiếp');
    await ch.settle();
    expect(ch.row(id)).toMatchObject({ state: 'waiting', waitingFor: 'input' });
  });

  it('session.cancelTurn khi không có lượt đang chạy → conflict', async () => {
    ch = chatHarness();
    const s = await ch.create('a');
    await ch.settle();
    await expect(cmd('session.cancelTurn', s.id)).rejects.toMatchObject({ error: { code: 'conflict' } });
  });

  it('NFR-05: session.cancel khi đang chạy → cancelled ngay, nhả lease, step run cancelled, provider nhận abort; runner không đổi gì thêm', async () => {
    ch = chatHarness();
    const id = await runningChat();
    expect(leases()).toBe(1);
    const { session } = await cmd('session.cancel', id);
    expect(session.state).toBe('cancelled');
    expect(leases()).toBe(0);
    expect(ch.fake.inputs[0]?.signal.aborted).toBe(true);
    await ch.settle();
    expect(ch.row(id).state).toBe('cancelled');
    expect(latestStepRun(ch.db, id, 'chat')?.state).toBe('cancelled');
    const states = ch.committed.filter((e) => e.type === 'session_state').map((e) => (e.payload as { to: string }).to);
    expect(states.at(-1)).toBe('cancelled');
    expect(ch.committed.filter((e) => e.type === 'step_finished').at(-1)?.payload).toMatchObject({ state: 'cancelled' });
    expect(ch.db.prepare('SELECT error_code AS e FROM agent_turns').all()).toEqual([{ e: 'aborted' }]);
  });

  it('session.cancel từ waiting(input) và queued → cancelled; đã cancelled → conflict', async () => {
    ch = chatHarness({ maxParallel: 1 });
    const a = await ch.create('a');
    await ch.settle();
    expect((await cmd('session.cancel', a.id)).session.state).toBe('cancelled');
    await expect(cmd('session.cancel', a.id)).rejects.toMatchObject({ error: { code: 'conflict' } });
    const busy = await runningChat();
    const q = await ch.create('xếp hàng');
    expect(ch.row(q.id).state).toBe('queued');
    expect((await cmd('session.cancel', q.id)).session.state).toBe('cancelled');
    await cmd('session.cancel', busy);
    await ch.settle();
  });
});

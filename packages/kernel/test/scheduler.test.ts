import { ApiFailure, type SessionDetail, type SlotsTopicEvent } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createScheduler, type Scheduler } from '../src/scheduler/index.ts';
import { attachRuntime, registerSessionHandlers, transition } from '../src/session/index.ts';
import { registerRunnerHandlers } from '../src/runner/index.ts';
import { harness, type Harness } from './helpers/phase1-db.ts';
import { stubRuntime } from './helpers/runtime-stub.ts';

let h: Harness;
let detach: (() => void) | undefined;
afterEach(() => {
  detach?.();
  detach = undefined;
  h?.db.close();
});

function setup(maxParallel = 2): { sched: Scheduler; started: string[]; deferred: (() => void)[] } {
  h = harness();
  attachRuntime(h.services, stubRuntime());
  registerSessionHandlers(h.router);
  const started: string[] = [];
  const deferred: (() => void)[] = [];
  const sched = createScheduler({
    services: h.services, publish: h.router.publish, executorId: 'exec-1', maxParallel: () => maxParallel,
    start: (id) => started.push(id), defer: (fn) => deferred.push(fn),
  });
  return { sched, started, deferred };
}

async function chat(text: string, parentId?: string): Promise<string> {
  const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'chat', request: text });
  if (parentId) h.db.prepare('UPDATE sessions SET parent_id = ? WHERE id = ?').run(parentId, session.id);
  return session.id;
}

const stateOf = (id: string) => h.db.prepare('SELECT state FROM sessions WHERE id = ?').get<{ state: string }>(id)?.state;
const leases = () => h.db.prepare('SELECT session_id AS id, executor_id AS ex FROM leases ORDER BY acquired_at').all<{ id: string; ex: string }>();
const lastSlots = () => h.published.filter((p) => p.topic === 'slots').at(-1)?.events[0] as SlotsTopicEvent | undefined;

describe('kernel/scheduler (T-04-09)', () => {
  it('INV-05 + AC-01-11 (engine): 3 chat, maxParallel 2 → 2 running có lease, 1 queued với lý do "slots"; topic slots', async () => {
    const { sched, started } = setup(2);
    const [a, b, c] = [await chat('a'), await chat('b'), await chat('c')];
    expect(sched.tick()).toEqual([a, b]);
    expect(started).toEqual([a, b]);
    expect([stateOf(a), stateOf(b), stateOf(c)]).toEqual(['running', 'running', 'queued']);
    expect(leases().map((l) => l.id).sort()).toEqual([a, b].sort());
    expect(sched.queueReason(c)).toEqual({ kind: 'slots', running: 2, max: 2 });
    expect(sched.queueReason(a)).toBeNull();
    expect(lastSlots()).toMatchObject({ type: 'slots', running: 2, maxParallel: 2, queued: 1 });
  });

  it('INV-05: waiting(input) không giữ slot — rời running xoá lease cùng transaction, session kế được chạy', async () => {
    const { sched } = setup(1);
    const [a, b] = [await chat('a'), await chat('b')];
    sched.tick();
    expect(stateOf(b)).toBe('queued');
    transition(h.services, a, 'waiting', { waitingFor: 'input' });
    expect(leases()).toEqual([]);
    expect(sched.tick()).toEqual([b]);
    expect(leases()).toEqual([{ id: b, ex: 'exec-1' }]);
  });

  it('INV-02: đã có lease (executor khác) → không cấp lần hai, session giữ queued', async () => {
    const { sched } = setup(2);
    const a = await chat('a');
    h.db.prepare('INSERT INTO leases (session_id, executor_id, acquired_at) VALUES (?, ?, 0)').run(a, 'exec-other');
    expect(sched.tick()).toEqual([]);
    expect(stateOf(a)).toBe('queued');
    expect(leases()).toEqual([{ id: a, ex: 'exec-other' }]);
  });

  it('02 §14.1: chia lượt theo cây — cây có nhiều session không chặn cây tạo sau; trong cây FIFO theo seq', async () => {
    const { sched } = setup(1);
    const root = await chat('root');
    const kids = [await chat('k1', root), await chat('k2', root), await chat('k3', root)];
    const other = await chat('other');
    const order: string[] = [];
    for (let i = 0; i < 5; i++) {
      const [id] = sched.tick();
      if (!id) break;
      order.push(id);
      transition(h.services, id, 'succeeded');
    }
    // root (cây 1) → other (cây 2, chưa được phục vụ) → k1, k2, k3 (cây 1, FIFO)
    expect(order).toEqual([root, other, ...kids]);
  });

  it('attach: session mới / rời running → tick được lên lịch một lần (gộp)', async () => {
    const { sched, started, deferred } = setup(2);
    detach = sched.attach();
    await chat('a');
    await chat('b');
    expect(deferred).toHaveLength(1);
    deferred.shift()?.();
    expect(started).toHaveLength(2);
  });

  it('INV-01: chuyển không hợp lệ qua transition → conflict, không đổi gì', async () => {
    setup();
    const a = await chat('a');
    expect(() => transition(h.services, a, 'succeeded')).toThrow(ApiFailure);
    expect(stateOf(a)).toBe('queued');
  });
});

describe('kernel/runner: engine đóng thì không tick nữa (T-04-10)', () => {
  it('mở rồi đóng ngay: tick lần đầu và tick hoãn sau event đều bị bỏ, không lỗi DB đã đóng', async () => {
    h = harness();
    const rt = stubRuntime();
    attachRuntime(h.services, rt);
    registerSessionHandlers(h.router);
    registerRunnerHandlers(h.router); // begin(): hẹn tick lần đầu
    await chat('a'); // event làm đổi slot → scheduler hoãn thêm một tick
    rt.close();
    h.db.close();
    await new Promise((r) => setImmediate(r));
    expect(h.published.filter((p) => p.topic === 'slots')).toEqual([]);
  });
});

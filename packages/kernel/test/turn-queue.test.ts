// T-12-24: hàng lượt agent theo provider (02 §5, F12 R8): tối đa `maxConcurrent` lượt cùng chạy trên mọi session, phần
// còn lại chờ FIFO; `providers.status.turns.waiting` và topic `slots` đọc số thật; test lặp 20 lần.
import { type AgentEvent, type QueueReason, type SessionDetail, type SlotsTopicEvent, WorkflowSchema } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createTurnQueue, providerTurns, type StepType } from '../src/runner/index.ts';
import { turnQueueOf, turnWaitReason } from '../src/runner/turn-queue.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { reply, TEST_AGENT_STEP, type Turn } from './helpers/fake-agent.ts';
import { PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const flush = () => new Promise<void>((r) => setImmediate(r));

describe('hàng lượt theo provider — đơn vị (T-12-24)', () => {
  it('AC-12-24: giới hạn 2 → lượt thứ 3, 4 chờ FIFO; nhả một → cấp lượt chờ lâu nhất', async () => {
    const q = createTurnQueue(() => 2);
    const ac = new AbortController();
    const order: string[] = [];
    const take = (s: string) => q.acquire('claude', s, ac.signal).then((rel) => (order.push(s), rel));
    const [r1, r2] = await Promise.all([take('a'), take('b')]);
    const p3 = take('c');
    const p4 = take('d');
    await flush();
    expect(q.stats('claude')).toEqual({ running: 2, waiting: 2 });
    expect(q.waiting('d')).toEqual({ sessionId: 'd', provider: 'claude', position: 2 });
    r2();
    r2(); // nhả hai lần không cấp thêm
    const r3 = await p3;
    expect(order).toEqual(['a', 'b', 'c']);
    expect(q.stats('claude')).toEqual({ running: 2, waiting: 1 });
    r1();
    (await p4)();
    r3();
    expect(q.stats('claude')).toEqual({ running: 0, waiting: 0 });
    expect(q.stats('codex')).toEqual({ running: 0, waiting: 0 });
  });

  it('huỷ khi đang chờ → rời hàng, không giữ chỗ; provider khác không chung hàng', async () => {
    const q = createTurnQueue(() => 1);
    const keep = new AbortController();
    const rel = await q.acquire('claude', 'a', keep.signal);
    const ac = new AbortController();
    const waiting = q.acquire('claude', 'b', ac.signal);
    const other = await q.acquire('codex', 'c', keep.signal);
    ac.abort(new Error('huỷ'));
    await expect(waiting).rejects.toThrow('huỷ');
    expect(q.stats('claude')).toEqual({ running: 1, waiting: 0 });
    rel();
    other();
    expect(q.stats('claude')).toEqual({ running: 0, waiting: 0 });
  });

  it('đổi maxConcurrent có hiệu lực ở lần nhả kế tiếp', async () => {
    let max = 1;
    const q = createTurnQueue(() => max);
    const ac = new AbortController();
    const r1 = await q.acquire('claude', 'a', ac.signal);
    const p2 = q.acquire('claude', 'b', ac.signal);
    const p3 = q.acquire('claude', 'c', ac.signal);
    max = 3;
    r1();
    await Promise.all([p2, p3]);
    expect(q.stats('claude')).toEqual({ running: 2, waiting: 0 });
  });

  it('AC-12-24: tăng maxConcurrent khi đang có lượt chờ → lượt mới tới sau không vượt hàng (FIFO ở đường cấp ngay)', async () => {
    let max = 1;
    const q = createTurnQueue(() => max);
    const ac = new AbortController();
    const order: string[] = [];
    const take = (s: string) => q.acquire('claude', s, ac.signal).then((rel) => (order.push(s), rel));
    const r1 = await take('a');
    const p2 = take('b');
    max = 3;
    const p3 = take('c');
    await flush();
    expect(order).toEqual(['a']);
    expect(q.stats('claude')).toEqual({ running: 1, waiting: 2 });
    expect(q.waiting('c')).toEqual({ sessionId: 'c', provider: 'claude', position: 2 });
    r1();
    const rels = await Promise.all([p2, p3]);
    expect(order).toEqual(['a', 'b', 'c']);
    for (const rel of rels) rel();
    expect(q.stats('claude')).toEqual({ running: 0, waiting: 0 });
  });
});

/** Lượt giả giữ tới khi test mở; đếm số lượt đang chạy cùng lúc. */
function gated(log: { active: number; peak: number; started: string[]; open: (() => void)[] }, tag: string): Turn {
  return async function* () {
    log.active++;
    log.peak = Math.max(log.peak, log.active);
    log.started.push(tag);
    await new Promise<void>((r) => log.open.push(r));
    log.active--;
    yield* reply(`xong ${tag}`) as AgentEvent[];
  };
}

describe('hàng lượt theo provider — engine (T-12-24)', () => {
  it('AC-12-24 (engine): maxConcurrent 2, 4 session cùng tới bước agent → không quá 2 lượt; 2 lượt chờ, chạy theo thứ tự tới (20 lần)', async () => {
    for (let round = 0; round < 20; round++) {
      h = chatHarness({ maxParallel: 4, maxConcurrent: 2 });
      const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
      h.fake.push(...['1', '2', '3', '4'].map((t) => gated(log, t)));
      const ids: string[] = [];
      for (const t of ['1', '2', '3', '4']) ids.push((await h.create(`câu ${t}`)).id);
      for (let i = 0; i < 20 && log.started.length < 2; i++) await flush();
      expect(log.started).toHaveLength(2);
      expect(providerTurns(h.services, 'fake')).toEqual({ running: 2, waiting: 2 });
      expect(ids.map((id) => h?.row(id).state)).toEqual(['running', 'running', 'running', 'running']);
      const slots = h.published.filter((p) => p.topic === 'slots').at(-1)?.events[0] as SlotsTopicEvent | undefined;
      expect(slots?.providers).toEqual([{ provider: 'fake', running: 2, waiting: 2, max: 2, rateLimitedUntil: null }]);
      while (log.started.length < 4 || log.open.length) {
        // mở lượt theo thứ tự ngược ở vòng lẻ: lượt chờ vẫn được cấp FIFO
        const gate = round % 2 ? log.open.pop() : log.open.shift();
        gate?.();
        for (let i = 0; i < 10; i++) await flush();
        expect(log.active).toBeLessThanOrEqual(2);
      }
      await h.settle();
      expect(log.peak).toBe(2);
      expect(log.started.slice(2)).toEqual(['3', '4']);
      expect(ids.map((id) => h?.row(id).waitingFor)).toEqual(['input', 'input', 'input', 'input']);
      expect(providerTurns(h.services, 'fake')).toEqual({ running: 0, waiting: 0 });
      h.dispose();
      h = undefined;
    }
    // 20 engine (mỗi vòng một DB migrate) trong một ca: hạn mặc định 5 s quá sát khi chạy cả bộ `kernel` trên máy tải nặng
    // (T-12-49); mỗi vòng ~0,1 s khi chạy riêng.
  }, 60_000);

  it('huỷ session đang chờ lượt → rời hàng, lượt khác vẫn chạy', async () => {
    h = chatHarness({ maxParallel: 4, maxConcurrent: 1 });
    const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
    h.fake.push(gated(log, '1'), gated(log, '2'));
    const a = (await h.create('a')).id;
    const b = (await h.create('b')).id;
    const c = (await h.create('c')).id;
    for (let i = 0; i < 20 && log.started.length < 1; i++) await flush();
    expect(providerTurns(h.services, 'fake')).toEqual({ running: 1, waiting: 2 });
    await h.call('session.cancel', { sessionId: b });
    for (let i = 0; i < 10; i++) await flush();
    expect(providerTurns(h.services, 'fake')).toEqual({ running: 1, waiting: 1 });
    log.open.shift()?.();
    for (let i = 0; i < 20 && log.started.length < 2; i++) await flush();
    log.open.shift()?.();
    await h.settle();
    expect([h.row(a).state, h.row(b).state, h.row(c).state]).toEqual(['waiting', 'cancelled', 'waiting']);
  });
});

/** `queueReason` của node session cuối cùng đẩy lên topic `sessions`. */
function lastNodeReason(id: string): unknown {
  const ups = (h?.published ?? [])
    .filter((p) => p.topic === 'sessions')
    .flatMap((p) => p.events as { type: string; node?: { id: string; queueReason: unknown } }[])
    .filter((e) => e.type === 'session_upsert' && e.node?.id === id);
  return ups.at(-1)?.node?.queueReason;
}

const MIN = 60_000;
const RATE_LIMITED: AgentEvent[] = [{ type: 'error', code: 'rate_limited', message: 'chậm lại', retryable: true, retryAfterMs: 30 * MIN }];

describe('lý do "Chờ lượt" của session running (02 §11, F01 R6, Owner chọn 2026-12-18)', () => {
  it('AC-12-24: session running đang chờ lượt → queueReason provider ở SessionDetail và node `sessions`; được lượt → null', async () => {
    h = chatHarness({ maxParallel: 4, maxConcurrent: 1 });
    const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
    h.fake.push(gated(log, '1'), gated(log, '2'));
    const a = (await h.create('a')).id;
    const b = (await h.create('b')).id;
    for (let i = 0; i < 20 && providerTurns(h.services, 'fake').waiting < 1; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    expect(h.engine.detail(a)).toMatchObject({ state: 'running', queueReason: null });
    const waiting = { kind: 'provider', provider: 'fake', running: 1, max: 1 };
    expect(h.engine.detail(b)).toMatchObject({ state: 'running', queueReason: waiting });
    expect(lastNodeReason(b)).toEqual(waiting);
    log.open.shift()?.();
    for (let i = 0; i < 20 && log.started.length < 2; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    expect(h.engine.detail(b)).toMatchObject({ state: 'running', queueReason: null });
    expect(lastNodeReason(b)).toBeNull();
    log.open.shift()?.();
    await h.settle();
    expect(h.engine.detail(b).queueReason).toBeNull();
  });

  it('T-07-21: một lượt của session đang chạy, lượt khác của chính nó còn chờ → không phải "Chờ lượt"; lượt đang chạy xong mà chưa tới lượt kia → chờ', async () => {
    h = chatHarness({ maxParallel: 4, maxConcurrent: 1 });
    const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
    h.fake.push(gated(log, '1'));
    const a = (await h.create('a')).id;
    for (let i = 0; i < 20 && log.started.length < 1; i++) await flush();
    const q = turnQueueOf(h.rt);
    const other = q.acquire('fake', 'khac', new AbortController().signal);
    const second = q.acquire('fake', a, new AbortController().signal);
    expect(q.waiting(a)).toMatchObject({ provider: 'fake' });
    expect(turnWaitReason(h.services, h.rt, a)).toBeNull();
    log.open.shift()?.();
    const releaseOther = await other;
    expect(turnWaitReason(h.services, h.rt, a)).toEqual({ kind: 'provider', provider: 'fake', running: 1, max: 1 });
    releaseOther();
    (await second)();
    await h.settle();
  });

  it('đang chờ 429 → queueReason rate_limited {provider, retryAt}; lượt chạy lại → null', async () => {
    const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
    let resume: () => void = () => {};
    const step: StepType = {
      ...TEST_AGENT_STEP,
      async run(ctx) {
        const req = { role: 'implementer', profile: 'read-only', prompt: 'làm', maxTurns: 10, timeoutMin: 60, continueSession: false } as const;
        const first = await ctx.agents.run(req);
        if (!first.ok && first.agent) ctx.agents.noteRateLimited(first.agent, 30 * MIN);
        await new Promise<void>((r) => (resume = r));
        const r = await ctx.agents.run(req);
        return r.ok ? { status: 'passed', output: { finalText: r.finalText } } : { status: 'failed', reason: 'step_failed', findings: [] };
      },
    };
    const wf = WorkflowSchema.parse({
      schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
      steps: [{ id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'làm' } }],
    });
    h = chatHarness({ workflows: [wf], agentStep: step });
    h.fake.push(() => RATE_LIMITED, gated(log, '2'));
    const { session } = await h.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa', projectId: PROJECT_ID });
    for (let i = 0; i < 20 && !h.committed.some((e) => e.type === 'agent_rate_limited'); i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    const limited = { kind: 'rate_limited', provider: 'fake', retryAt: h.clock.t + 30 * MIN };
    expect(h.engine.detail(session.id)).toMatchObject({ state: 'running', queueReason: limited });
    expect(lastNodeReason(session.id)).toEqual(limited);
    resume();
    for (let i = 0; i < 20 && log.started.length < 1; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    expect(h.engine.detail(session.id).queueReason).toBeNull();
    expect(lastNodeReason(session.id)).toBeNull();
    log.open.shift()?.();
    await h.settle();
    expect(h.engine.detail(session.id)).toMatchObject({ state: 'succeeded', queueReason: null });
  });

  it('AC-12-24: chờ 429 tới retryAt (session vẫn ở bước agent) → queueReason null', async () => {
    const { h: c, session } = await rateLimitedFlow(() => new Promise<void>(() => {}), { waitMs: 2 * MIN }); // giữ bước agent
    const retryAt = c.clock.t + 2 * MIN;
    c.clock.t = retryAt - 1;
    expect(c.engine.detail(session.id)).toMatchObject({ state: 'running', queueReason: { kind: 'rate_limited', provider: 'fake', retryAt } });
    c.clock.t = retryAt;
    expect(c.engine.detail(session.id)).toMatchObject({ state: 'running', queueReason: null });
  });

  it('AC-12-24: bị 429 rồi rời bước agent sang bước khác khi retryAt còn ở tương lai → queueReason null', async () => {
    const g = gateStep();
    const { h: c, session } = await rateLimitedFlow(async () => {}, { gate: g });
    for (let i = 0; i < 20 && !g.started; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    expect(g.started).toBe(true);
    expect(c.engine.detail(session.id)).toMatchObject({ state: 'running', queueReason: null });
    expect(lastNodeReason(session.id)).toBeNull();
  });

  it('AC-12-24: bị 429, lượt chạy lại đã xong nhưng bước agent còn làm việc khác → queueReason null', async () => {
    let afterTurn = false;
    const { h: c, session } = await rateLimitedFlow(
      async (ctx) => {
        await ctx.agents.run(AGENT_REQ);
        afterTurn = true;
        await new Promise<void>(() => {}); // việc khác của bước, không chờ lượt
      },
      { more: [() => reply('xong') as AgentEvent[]] },
    );
    for (let i = 0; i < 20 && !afterTurn; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
    expect(afterTurn).toBe(true);
    expect(c.engine.detail(session.id)).toMatchObject({ state: 'running', queueReason: null });
    expect(lastNodeReason(session.id)).toBeNull();
  });
});

const AGENT_REQ = { role: 'implementer', profile: 'read-only', prompt: 'làm', maxTurns: 10, timeoutMin: 60, continueSession: false } as const;

/** Step type `test.gate`: bước không phải agent, giữ tới khi dispose. */
function gateStep(): { type: StepType; started: boolean } {
  const g = {
    started: false,
    type: {
      id: 'test.gate',
      parseConfig: (raw: unknown) => raw ?? {},
      defaults: { timeoutMin: 60, resumable: false, writes: false },
      run() {
        g.started = true;
        return new Promise<never>(() => {});
      },
    } as StepType,
  };
  return g;
}

/** Session một bước agent: lượt đầu bị 429 (ghi `agent_rate_limited`, mặc định chờ 30 phút) rồi chạy `then`; có `gate` →
 * thêm bước `test.gate` sau; `more` = lượt giả kế tiếp. */
async function rateLimitedFlow(
  then: (ctx: Parameters<StepType['run']>[0]) => Promise<void>,
  o: { gate?: { type: StepType }; more?: Turn[]; waitMs?: number } = {},
): Promise<{ h: ChatHarness; session: SessionDetail }> {
  const step: StepType = {
    ...TEST_AGENT_STEP,
    async run(ctx) {
      const first = await ctx.agents.run(AGENT_REQ);
      if (!first.ok && first.agent) ctx.agents.noteRateLimited(first.agent, o.waitMs ?? 30 * MIN);
      await then(ctx);
      return { status: 'passed', output: { finalText: '' } };
    },
  };
  const steps: unknown[] = [{ id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'làm' } }];
  if (o.gate) steps.push({ id: 'next', uses: 'test.gate' });
  const wf = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps });
  const c = chatHarness({ workflows: [wf], agentStep: step, ...(o.gate ? { extraSteps: [o.gate.type] } : {}) });
  h = c;
  c.fake.push(() => RATE_LIMITED, ...(o.more ?? []));
  const { session } = await c.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'sửa', projectId: PROJECT_ID });
  for (let i = 0; i < 20 && !c.committed.some((e) => e.type === 'agent_rate_limited'); i++) await flush();
  for (let i = 0; i < 5; i++) await flush();
  return { h: c, session };
}

describe('lý do chờ khoá của check (02 §6.1, F08 R2b, T-08-17)', () => {
  it('F08 R2b: bên nối báo session đang chờ → đẩy lại session với lý do đó; chờ lượt agent được ưu tiên; hết chờ → null; session không `running` → null', async () => {
    const reasons = new Map<string, QueueReason>();
    let notify: (id: string) => void = () => {};
    const stepWaits = { reason: (id: string) => reasons.get(id) ?? null, watch: (fn: (id: string) => void) => ((notify = fn), () => void (notify = () => {})) };
    h = chatHarness({ maxParallel: 4, maxConcurrent: 1, stepWaits });
    const log = { active: 0, peak: 0, started: [] as string[], open: [] as (() => void)[] };
    h.fake.push(gated(log, '1'), gated(log, '2'));
    const a = (await h.create('a')).id;
    const b = (await h.create('b')).id;
    for (let i = 0; i < 20 && providerTurns(h.services, 'fake').waiting < 1; i++) await flush();
    const wait: QueueReason = { kind: 'exclusive_check', check: 'e2e', sessionSeq: 12 };
    for (const id of [a, b]) reasons.set(id, wait);
    notify(a);
    for (let i = 0; i < 5; i++) await flush();
    expect(lastNodeReason(a)).toEqual(wait);
    expect(h.engine.detail(a)).toMatchObject({ state: 'running', queueReason: wait });
    expect(h.engine.detail(b)).toMatchObject({ state: 'running', queueReason: { kind: 'provider' } });
    // T-01-16: cây session hỏi riêng lý do chờ, phải trùng với `session.get`.
    for (const id of [a, b]) expect(h.engine.queueReason(id)).toEqual(h.engine.detail(id).queueReason);
    expect(h.engine.queueReason('01JF0000000000000000000000')).toBeNull();
    // Lý do không hợp với trạng thái `running` thì cả hai đều bỏ.
    reasons.set(a, { kind: 'slots', running: 2, max: 2 });
    expect([h.engine.queueReason(a), h.engine.detail(a).queueReason]).toEqual([null, null]);
    reasons.delete(a);
    notify(a);
    for (let i = 0; i < 5; i++) await flush();
    expect(lastNodeReason(a)).toBeNull();
    log.open.shift()?.();
    for (let i = 0; i < 20 && log.started.length < 2; i++) await flush();
    log.open.shift()?.();
    await h.settle();
    expect(h.engine.detail(b)).toMatchObject({ state: 'waiting', queueReason: null });
    expect(h.engine.queueReason(b)).toBeNull();
  });
});

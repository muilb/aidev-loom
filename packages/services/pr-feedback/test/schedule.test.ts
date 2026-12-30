// Lịch đọc PR và `pr.feedback.refresh` (F10 R12; T-10-37) với đồng hồ giả và bộ đọc giả.
import type { ApiOutput, PrFeedbackTarget, PrReading } from '@aidev/contracts';
import { type Harness, harness } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { createPrStore, type PrRead, type PrRef, registerPrFeedbackHandlers } from '../src/index.ts';

let env: Harness;
let stop: () => void;
afterEach(() => {
  stop();
  env.db.close();
});

const id = (c: string): string => `01J${c.padStart(23, '0')}`;
const P = id('P');
const SHA = 'a'.repeat(40);
const url = (n: number): string => `https://github.com/acme/web/pull/${n}`;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const TARGET: PrFeedbackTarget = { newPrReason: null, blockContinue: null, blockNewPr: null };
const settle = () => new Promise((r) => setTimeout(r, 0));

function setup(read?: (pr: PrRef, signal: AbortSignal) => Promise<PrRead>) {
  env = harness();
  const { db, clock } = env;
  db.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('${P}', 'p', 'p', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w', '{"workflow":{"steps":[{"id":"pr","uses":"git.pr"}]}}', 1)`);
  let seq = 0;
  const session = (name: string, pr: number | null, at = clock.t): string => {
    db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, request, params_json, state, workspace_pin_json, created_at, updated_at)
      VALUES (?, ?, ?, 'w', 't', 'x', '{}', 'running', '{}', ?, ?)`).run(id(name), ++seq, P, at, at);
    if (pr !== null) db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, output_json) VALUES (?, ?, 'pr', 1, 1, 'passed', ?)").run(`r${name}`, id(name), JSON.stringify({ kind: 'pr', url: url(pr), pushedSha: SHA }));
    return id(name);
  };
  const reads: string[] = [];
  const errors: unknown[] = [];
  const answer: { next: PrRead } = { next: { reading: reading(), foreign: null, newPrReason: null, rate: null } };
  function reading(over: Partial<PrReading> = {}): PrReading {
    return { state: 'open', branch: 'aidev/an/x', headSha: SHA, fork: false, changedAt: clock.t, approved: 0, changesRequested: 0, items: [], hasOlder: false, ...over };
  }
  let tick = (): void => {};
  const start = () => {
    const wired = registerPrFeedbackHandlers(env.router, {
      read: (pr, signal) => (reads.push(pr.prUrl), read ? read(pr, signal) : Promise.resolve(answer.next)), target: () => TARGET, onError: (e) => errors.push(e),
      every: (fn, ms) => (expect(ms).toBe(MIN), (tick = fn), () => void (tick = () => {})),
    });
    stop = wired.stop;
    return wired;
  };
  return {
    db, clock, session, reading, answer, reads, errors, start,
    /** Cho đồng hồ chạy `minutes` phút, mỗi phút một nhịp; trả số lần đọc trong lúc đó. */
    async run(minutes: number): Promise<number> {
      const before = reads.length;
      for (let i = 0; i < minutes; i++) {
        clock.t += MIN;
        tick();
        await settle();
      }
      return reads.length - before;
    },
    refresh: (sessionId: string) => env.call<ApiOutput<'pr.feedback.refresh'>>('pr.feedback.refresh', { sessionId }),
    pushed: () => env.published.filter((p) => p.topic === 'pr').flatMap((p) => p.events),
  };
}

it('AC-10-36: không có PR nào → không gọi `gh` lần nào', async () => {
  const t = setup();
  t.session('A', null);
  t.start();
  expect(await t.run(60)).toBe(0);
});

it('AC-10-36: PR còn mở được đọc mỗi 5 phút; mỗi lần đọc báo topic `pr`', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.start();
  expect(await t.run(1)).toBe(1);
  expect(await t.run(4)).toBe(0);
  expect(await t.run(1)).toBe(1);
  expect(await t.run(50)).toBe(10);
  expect(t.pushed()[0]).toEqual({ type: 'pr_feedback', prUrl: url(1), projectId: P, sessionId: a });
});

it.each(['merged', 'closed'] as const)('AC-10-36: PR đã %s → thôi đọc nền; người dùng vẫn đọc lại được', async (state) => {
  const t = setup();
  const a = t.session('A', 1);
  t.answer.next = { reading: t.reading({ state }), foreign: null, newPrReason: null, rate: null };
  t.start();
  expect(await t.run(60)).toBe(1);
  expect((await t.refresh(a)).reading?.state).toBe(state);
  expect(await t.run(60)).toBe(0);
});

it('AC-10-36: PR im hơn 14 ngày → thôi đọc nền; PR cũ có từ trước thì không tự đọc', async () => {
  const t = setup();
  t.session('A', 1);
  t.session('B', 2, t.clock.t - 15 * DAY);
  t.answer.next = { reading: t.reading({ changedAt: t.clock.t - 14 * DAY }), foreign: null, newPrReason: null, rate: null };
  t.start();
  expect(await t.run(30)).toBe(1);
  expect(t.reads).toEqual([url(1)]);
});

it('AC-10-36: còn dưới 20 % lượt → ngừng tới giờ cấp lại, rồi đọc tiếp; đọc tay vẫn được', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.start();
  t.answer.next = { reading: t.reading(), foreign: null, newPrReason: null, rate: { remaining: 999, limit: 5000, resetAt: t.clock.t + 41 * MIN } };
  expect(await t.run(1)).toBe(1);
  t.answer.next = { reading: t.reading(), foreign: null, newPrReason: null, rate: { remaining: 1000, limit: 5000, resetAt: t.clock.t + 40 * MIN } };
  expect(await t.run(39)).toBe(0);
  expect(await t.run(1)).toBe(1);
  await t.refresh(a);
  expect(t.reads).toHaveLength(3);
});

it('R12: lần trả lời mới nhất báo còn nhiều lượt → bỏ tạm ngừng ngay, không đợi giờ cấp lại cũ', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.start();
  const rate = (remaining: number) => ({ reading: t.reading(), foreign: null, newPrReason: null, rate: { remaining, limit: 5000, resetAt: t.clock.t + 50 * MIN } });
  t.answer.next = rate(10);
  await t.run(1);
  expect(await t.run(6)).toBe(0);
  t.answer.next = rate(4900);
  await t.refresh(a);
  expect(await t.run(5)).toBe(1);
});

it('AC-10-36: lỗi liên tiếp → 5, 10, 20, 30, 30 phút; đọc được thì về 5 phút', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.answer.next = { error: 'offline', rate: null };
  t.start();
  await t.run(1);
  for (const wait of [5, 10, 20, 30, 30]) {
    expect(await t.run(wait - 1)).toBe(0);
    expect(await t.run(1)).toBe(1);
  }
  t.answer.next = { reading: t.reading({ changedAt: t.clock.t }), foreign: null, newPrReason: null, rate: null };
  expect((await t.refresh(a)).error).toBeNull();
  expect(await t.run(5)).toBe(1);
});

it.each(['gh_missing', 'host_unsupported'] as const)('%s → không thử lại ở nền', async (error) => {
  const t = setup();
  t.session('A', 1);
  t.answer.next = { error, rate: null };
  t.start();
  expect(await t.run(120)).toBe(1);
});

it('AC-10-37: đọc tay lỗi → trả bản cũ kèm lý do, không ném; bộ đọc ném → `failed` và báo lỗi', async () => {
  let fail = false;
  const t = setup(() => (fail ? Promise.reject(new Error('hỏng')) : Promise.resolve({ reading: t.reading({ approved: 2 }), foreign: null, newPrReason: null, rate: null })));
  const a = t.session('A', 1);
  t.start();
  await t.refresh(a);
  fail = true;
  expect(await t.refresh(a)).toMatchObject({ error: 'failed', reading: { approved: 2 } });
  expect(t.errors).toHaveLength(1);
  await expect(t.refresh(t.session('B', null))).rejects.toMatchObject({ error: { code: 'not_found', reason: 'no_pr' } });
});

it('đọc tay hai lần cùng lúc → chỉ gọi `gh` một lần', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.start();
  await Promise.all([t.refresh(a), t.refresh(a)]);
  expect(t.reads).toHaveLength(1);
});

it('session vừa tạo PR → vào lịch ngay; đẩy tiếp vào PR cũ → đọc lại PR đó', async () => {
  const t = setup();
  t.start();
  await settle();
  const a = t.session('A', 1);
  env.services.events.transact((emit) => emit({ type: 'pr_created', sessionId: a, actor: 'system', payload: { kind: 'pr', url: url(1), branch: 'aidev/an/x', baseBranch: 'main' } }));
  expect(await t.run(1)).toBe(1);
  const b = t.session('B', 1);
  env.services.events.transact((emit) => emit({ type: 'pr_updated', sessionId: b, actor: 'system', payload: { url: url(1), branch: 'aidev/an/x', sha: SHA, bodyUpdated: true } }));
  expect(await t.run(1)).toBe(1);
  expect(createPrStore(env.services).get(url(1))?.sessionId).toBe(b);
});

it('session sửa đổi trạng thái → báo topic `pr` của PR đó', async () => {
  const t = setup();
  const a = t.session('A', 1);
  t.start();
  await t.run(1);
  const b = t.session('B', null);
  createPrStore(env.services).give(b, url(1), []);
  const before = t.pushed().length;
  const state = (sessionId: string) => env.services.events.transact((emit) => emit({ type: 'session_state', sessionId, actor: 'system', payload: { from: 'running', to: 'succeeded' } }));
  state(a);
  expect(t.pushed()).toHaveLength(before);
  state(b);
  expect(t.pushed().slice(before)).toEqual([{ type: 'pr_feedback', prUrl: url(1), projectId: P, sessionId: a }]);
});

it('tắt engine giữa lúc đọc → huỷ lần đọc, không ghi gì, không báo lỗi', async () => {
  let release: (v: PrRead) => void = () => {};
  let signal: AbortSignal | undefined;
  const t = setup((_pr, s) => ((signal = s), new Promise((r) => (release = r))));
  const a = t.session('A', 1);
  const wired = t.start();
  await t.run(1);
  wired.stop();
  expect(signal?.aborted).toBe(true);
  release({ reading: t.reading(), foreign: null, newPrReason: null, rate: null });
  await settle();
  expect(createPrStore(env.services).get(url(1))).toMatchObject({ sessionId: a, reading: null });
  expect([t.errors, t.pushed()]).toEqual([[], []]);
});

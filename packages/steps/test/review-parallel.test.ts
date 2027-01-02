// T-07-21 (F07 R5): bước `review` với `parallel: true`. Số lượt, budget và transcript: kernel/test/parallel-turns; engine thật: engine-host/test/review-parallel.
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import type { ReviewGateway, ReviewReport } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { reviewStep } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const PASS = { verdict: 'pass', findings: [] };
const ok = (model: string, structured: unknown = PASS): AgentTurnResult => ({ ok: true, finalText: '', sdkSessionId: `sdk-${model}`, agent: { provider: 'claude', model }, structured });
const err = (code: Extract<AgentTurnResult, { ok: false }>['code']): AgentTurnResult => ({ ok: false, code, message: `lỗi ${code}`, agent: null });

interface Call { req: AgentTurnRequest; end(r: AgentTurnResult): void; fail(e: Error): void }

/** Ba reviewer; mỗi lượt đứng chờ tới khi test trả kết quả. Lượt bị dừng chỉ kết thúc khi `autoStop`. */
function setup(o: { parallel?: boolean; autoStop?: boolean; reviewers?: number } = {}) {
  const calls: Call[] = [];
  const merged: (readonly ReviewReport[])[] = [];
  const waits: number[] = [];
  const session = new AbortController();
  const review: ReviewGateway = {
    target: () => Promise.resolve({ checkedSha: 'b'.repeat(40), baseSha: 'a'.repeat(40), changed: true, round: null }), seen: () => null, diff: () => Promise.resolve({ text: 'diff', truncated: false }),
    files: () => Promise.resolve({ files: [], dropped: ['x.pem'] }), open: () => [], merge: (reports) => (merged.push(reports), { findings: [], verdict: 'pass', unsure: [] }),
  };
  const run = (req: AgentTurnRequest) => new Promise<AgentTurnResult>((end, fail) => {
    calls.push({ req, end, fail });
    if (o.autoStop !== false) req.signal?.addEventListener('abort', () => end(err('aborted')), { once: true });
  });
  const ctx = {
    ...NO_GATEWAYS, review, config: reviewStep.parseConfig({ parallel: o.parallel ?? true, reviewers: Array.from({ length: o.reviewers ?? 3 }, () => ({})), context: [{ files: ['**'] }] }),
    step: { id: 'soat', uses: 'review' }, session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: 'P' }, project: { id: 'P', name: 'p', path: '/p' },
    workspace: {}, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null }, agents: { run, noteRateLimited: () => {} }, signal: session.signal,
    sleep: (ms: number, signal: AbortSignal) => (waits.push(ms), new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }))),
  } as unknown as StepContext<ReturnType<typeof reviewStep.parseConfig>>;
  const state = { done: false };
  const result = Promise.resolve(reviewStep.run(ctx)).finally(() => (state.done = true));
  result.catch(() => {});
  const started = (n: number) => expect.poll(() => calls.length).toBe(n);
  return { calls, merged, waits, session, result, state, started, roles: () => calls.map((c) => c.req.role) };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 5));

describe('bước review, parallel: true (T-07-21)', () => {
  it('R5: mọi reviewer mở cùng lúc; xong theo thứ tự nào thì báo cáo và reviews vẫn theo thứ tự khai báo; lời báo chỉ ở reviewer đầu', async () => {
    const t = setup();
    await t.started(3);
    expect(t.roles()).toEqual(['soat#1', 'soat#2', 'soat#3']);
    expect(t.calls.map((c) => c.req.notes?.length)).toEqual([1, undefined, undefined]);
    for (const [i, model] of [[2, 'c'], [0, 'a'], [1, 'b']] as const) {
      t.calls[i]?.end(ok(model));
      await tick();
    }
    expect(await t.result).toMatchObject({ status: 'passed', output: { reviews: [{ reporter: 'soat#1', model: 'a' }, { reporter: 'soat#2', model: 'b' }, { reporter: 'soat#3', model: 'c' }] } });
    expect(t.merged.map((r) => r.map((x) => x.reporter))).toEqual([['soat#1', 'soat#2', 'soat#3']]);
  });

  it('một reviewer lỗi → dừng các reviewer còn lại, chờ chúng dừng hẳn rồi bước mới kết thúc, với lý do của reviewer lỗi; không gộp', async () => {
    const t = setup({ autoStop: false });
    await t.started(3);
    t.calls[0]?.end(ok('a'));
    t.calls[2]?.end(err('auth'));
    await tick();
    expect([t.calls[1]?.req.signal?.aborted, t.state.done]).toEqual([true, false]);
    t.calls[1]?.end(err('aborted'));
    expect(await t.result).toMatchObject({ status: 'failed', reason: 'provider_auth', message: 'soat#3: lỗi auth', findings: [] });
    expect([t.merged, t.calls.length]).toEqual([[], 3]);
  });

  it('reviewer đang chờ thử lại cũng dừng: không mở lượt mới sau khi reviewer khác lỗi', async () => {
    const t = setup({ reviewers: 2 });
    await t.started(2);
    t.calls[0]?.end(err('transient'));
    await expect.poll(() => t.waits.length).toBe(1);
    t.calls[1]?.end(err('budget_exceeded'));
    expect(await t.result).toMatchObject({ status: 'failed', reason: 'budget_exceeded' });
    expect(t.calls).toHaveLength(2);
  });

  it('sai khuôn → chỉ reviewer đó thử lại, reviewer khác không bị dừng; vẫn sai → review_invalid', async () => {
    const t = setup({ reviewers: 2 });
    await t.started(2);
    t.calls[1]?.end(ok('b', { verdict: 'maybe' }));
    await t.started(3);
    expect(t.calls[2]?.req).toMatchObject({ role: 'soat#2', resumeSessionId: 'sdk-b' });
    expect(t.calls[0]?.req.signal?.aborted).toBe(false);
    t.calls[2]?.end(ok('b', { verdict: 'maybe' }));
    expect(await t.result).toMatchObject({ reason: 'review_invalid', message: expect.stringContaining('soat#2') as string });
  });

  it('một reviewer ném lỗi → dừng và chờ các reviewer còn lại rồi mới ném tiếp', async () => {
    const t = setup({ reviewers: 2, autoStop: false });
    await t.started(2);
    t.calls[0]?.fail(new Error('hỏng'));
    await tick();
    expect([t.calls[1]?.req.signal?.aborted, t.state.done]).toEqual([true, false]);
    t.calls[1]?.end(err('aborted'));
    await expect(t.result).rejects.toThrow('hỏng');
  });

  it('huỷ session → mọi reviewer dừng, bước kết thúc sau khi tất cả dừng', async () => {
    const t = setup();
    await t.started(3);
    t.session.abort('cancel');
    expect(await t.result).toMatchObject({ status: 'failed' });
    expect(t.calls.map((c) => c.req.signal?.aborted)).toEqual([true, true, true]);
  });

  it('parallel: false giữ nguyên: từng reviewer một, yêu cầu gửi lõi không có `signal`', async () => {
    const t = setup({ parallel: false, reviewers: 2 });
    await t.started(1);
    await tick();
    expect(t.roles()).toEqual(['soat#1']);
    t.calls[0]?.end(ok('a'));
    await t.started(2);
    t.calls[1]?.end(ok('b'));
    expect(await t.result).toMatchObject({ status: 'passed' });
    expect(t.calls.some((c) => 'signal' in c.req)).toBe(false);
  });
});

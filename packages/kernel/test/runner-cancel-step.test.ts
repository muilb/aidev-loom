// T-03-07: `session.cancel` khi bước không phải agent đang chạy (F03 R8, AC-03-02 engine, NFR-05) — `StepContext.signal`
// bị abort, step run `cancelled` khi bước dừng, quá hạn 10 s thì đóng dù bước chưa trả về.
import { WorkflowSchema, type SessionDetail, type StepResult, type Workflow } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recover } from '../src/recover/index.ts';
import { latestStepRun, type StepType } from '../src/runner/index.ts';
import { CANCEL_DEADLINE_MS } from '../src/runner/runner.ts';
import { type ChatHarness, chatHarness } from './helpers/chat-harness.ts';
import { CHAT_WORKFLOW, PROJECT_ID } from './helpers/runtime-stub.ts';

let h: ChatHarness | undefined;
afterEach(() => {
  vi.useRealTimers();
  h?.dispose();
  h = undefined;
});

const FLOW: Workflow = WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: [{ id: 'a', uses: 'test.gate' }, { id: 'b', uses: 'test.gate' }],
});

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setTimeout(r, 2));
  if (!cond()) throw new Error('until: hết giờ');
}

/** Bước chờ tới khi test gọi `end(...)` (bước "đang dọn tiến trình"); ghi lại tín hiệu huỷ và bước đã bắt đầu. */
async function running() {
  const started: string[] = [];
  const errors: unknown[] = [];
  let signal: AbortSignal | undefined;
  let end: (r: StepResult | Error) => void = () => {};
  const type: StepType = {
    id: 'test.gate',
    parseConfig: (raw) => raw ?? {},
    defaults: { timeoutMin: 1, resumable: false, writes: false },
    run(ctx) {
      started.push(ctx.step.id);
      signal = ctx.signal;
      return new Promise<StepResult>((resolve, reject) => (end = (r) => (r instanceof Error ? reject(r) : resolve(r))));
    },
  };
  h = chatHarness({ workflows: [FLOW, CHAT_WORKFLOW], extraSteps: [type], onError: (e) => errors.push(e) });
  const ch = h;
  const { session } = await ch.call<{ session: SessionDetail }>('session.create', { workflowId: 'flow', request: 'việc', projectId: PROJECT_ID });
  await until(() => started.length === 1);
  const id = session.id;
  return {
    ch, id, started, errors,
    signal: () => signal,
    end: (r: StepResult | Error) => end(r),
    cancel: async () => (await ch.call<{ session: SessionDetail }>('session.cancel', { sessionId: id })).session,
    stepRun: () => latestStepRun(ch.db, id, 'a'),
    finished: () => ch.committed.filter((e) => e.type === 'step_finished').map((e) => e.payload),
    leases: () => ch.db.prepare('SELECT COUNT(*) AS n FROM leases').get<{ n: number }>()?.n,
  };
}

describe('kernel/runner — huỷ khi bước không phải agent đang chạy (T-03-07)', () => {
  it('AC-03-02 (engine): signal bị abort, session cancelled + nhả lease; step run chỉ cancelled khi bước đã dừng, bước sau không chạy', async () => {
    const t = await running();
    expect(t.signal()?.aborted).toBe(false);
    expect((await t.cancel()).state).toBe('cancelled');
    expect(t.signal()?.aborted).toBe(true);
    expect(t.leases()).toBe(0);
    // Bước còn đang dọn: step run chưa kết thúc.
    expect(t.stepRun()?.state).toBe('running');
    expect(t.finished()).toEqual([]);
    t.end({ status: 'failed', reason: 'interrupted', findings: [] });
    await t.ch.settle();
    expect(t.stepRun()).toMatchObject({ state: 'cancelled', reason: null });
    expect(t.finished()).toMatchObject([{ stepId: 'a', state: 'cancelled' }]);
    expect(t.ch.row(t.id).state).toBe('cancelled');
    expect(t.started).toEqual(['a']);
    expect(t.errors).toEqual([]);
  });

  it('AC-03-02 (engine): bước trả passed hoặc ném lỗi sau khi huỷ → vẫn cancelled, không chạy bước kế', async () => {
    for (const r of [{ status: 'passed', output: { ok: true } } as StepResult, new Error('đứt')]) {
      const t = await running();
      await t.cancel();
      t.end(r);
      await t.ch.settle();
      expect(t.stepRun()?.state).toBe('cancelled');
      expect(t.started).toEqual(['a']);
      expect(t.ch.row(t.id).state).toBe('cancelled');
      h?.dispose();
      h = undefined;
    }
  });

  it('NFR-05: bước không chịu dừng → step run cancelled đúng hạn 10 s, báo lỗi; bước trả về muộn không ghi thêm', async () => {
    const t = await running();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await t.cancel();
    expect(CANCEL_DEADLINE_MS).toBe(10_000);
    vi.advanceTimersByTime(CANCEL_DEADLINE_MS - 1);
    expect(t.stepRun()?.state).toBe('running');
    vi.advanceTimersByTime(1);
    expect(t.stepRun()?.state).toBe('cancelled');
    expect(t.errors.map(String)).toEqual([expect.stringContaining('bước không dừng')]);
    vi.useRealTimers();
    t.end({ status: 'passed', output: { ok: true } });
    await t.ch.settle();
    expect(t.finished()).toHaveLength(1);
    expect(t.stepRun()?.state).toBe('cancelled');
  });

  it('NFR-05: bước dừng trước hạn → hẹn giờ bị bỏ', async () => {
    const t = await running();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await t.cancel();
    expect(vi.getTimerCount()).toBe(1);
    t.end({ status: 'failed', reason: 'interrupted', findings: [] });
    await t.ch.settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('NFR-06: engine tắt trước khi bước dừng → không ghi vào DB nữa; recover đóng step run cancelled, session giữ cancelled', async () => {
    const t = await running();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await t.cancel();
    t.ch.engine.runner.abortAll('shutdown');
    expect(vi.getTimerCount()).toBe(0);
    t.end({ status: 'failed', reason: 'interrupted', findings: [] });
    await t.ch.settle();
    expect(t.stepRun()?.state).toBe('running');
    expect(recover(t.ch.services, 'exec-moi').interrupted).toEqual([]);
    expect(t.stepRun()?.state).toBe('cancelled');
    expect(t.ch.row(t.id)).toMatchObject({ state: 'cancelled', resumable: 0 });
    // Chỉ đụng session đã cancelled, chạy lại không thêm event.
    recover(t.ch.services, 'exec-moi');
    expect(t.finished()).toHaveLength(1);
  });

  it('session running mà engine này không có bước nào đang chạy → step run cancelled ngay', async () => {
    const t = await running();
    t.end({ status: 'waiting', on: 'approval' } as unknown as StepResult);
    t.ch.engine.runner.abortAll('shutdown');
    await t.ch.engine.runner.idle();
    expect(t.stepRun()?.state).toBe('running');
    await t.cancel();
    expect(t.stepRun()?.state).toBe('cancelled');
  });
});

// T-13-01: bộ chạy job nền dùng chung của service-audit (F13 R4, R6, R9 nền job; plan F13 §4, Q2).
import { ApiFailure, type AuditJobEvent, AuditJobEventSchema, apiError } from '@aidev/contracts';
import { auditUnavailable } from '@aidev/kernel';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type AuditJobResult, createAuditJobs, type JobContext, type JobTimers, PROGRESS_INTERVAL_MS, registerAuditHandlers } from '../src/index.ts';

/** Đồng hồ giả: `advance(ms)` chạy các hẹn giờ tới hạn theo thứ tự. */
function fakeTimers(): JobTimers & { advance(ms: number): void; pending(): number } {
  let t = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      due.set(++seq, { at: t + ms, fn });
      return seq;
    },
    clearTimeout: (h) => void due.delete(h as number),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...due.entries()].filter(([, d]) => d.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
    pending: () => due.size,
  };
}

/** Job điều khiển từ test: giữ ctx, kết thúc bằng `resolve` / `reject`. */
function deferredJob<K extends 'verify' | 'export' | 'cleanup'>() {
  const h: { ctx?: JobContext; resolve?: (r: AuditJobResult<K>) => void; reject?: (e: unknown) => void } = {};
  const run = (ctx: JobContext) =>
    new Promise<AuditJobResult<K>>((resolve, reject) => Object.assign(h, { ctx, resolve, reject }));
  return { h, run };
}

const VERIFY_OK: AuditJobResult<'verify'> = { status: 'ok', count: 3, lastId: 3, macUnverified: 0 };
const flushPromises = () => new Promise((r) => setImmediate(r));

function setup() {
  const timers = fakeTimers();
  const out: AuditJobEvent[] = [];
  const jobs = createAuditJobs((e) => out.push(AuditJobEventSchema.parse(e)), { timers });
  return { timers, out, jobs };
}

let env: KernelEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

describe('service-audit — job nền (T-13-01)', () => {
  it('F13 R4 (nền job): đẩy running → done kèm kết quả và tiến độ cuối; mỗi loại một job, loại khác chạy song song', async () => {
    const { out, jobs } = setup();
    const v = deferredJob<'verify'>();
    const { jobId } = jobs.start('verify', v.run);
    expect(out).toEqual([{ type: 'job', jobId, kind: 'verify', state: 'running', progress: { done: 0, total: 0 } }]);
    const err = (() => {
      try {
        jobs.start('verify', v.run);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ApiFailure);
    expect((err as ApiFailure).error).toMatchObject({ code: 'conflict', reason: 'job_running', details: { jobId } });
    const other = jobs.start('export', deferredJob<'export'>().run);
    expect(other.jobId).not.toBe(jobId);
    await flushPromises();
    v.h.ctx?.progress(3, 3);
    v.h.resolve?.(VERIFY_OK);
    await flushPromises();
    expect(out.at(-1)).toEqual({ type: 'job', jobId, kind: 'verify', state: 'done', progress: { done: 3, total: 3 }, result: VERIFY_OK });
    expect(jobs.start('verify', async () => VERIFY_OK).jobId).not.toBe(jobId); // xong → loại đó chạy lại được
  });

  it('F13 R4: tiến độ gộp ≤ 10 lần/s, giá trị mới nhất thắng', async () => {
    const timers = fakeTimers();
    const out: AuditJobEvent[] = [];
    const at: number[] = [];
    const jobs = createAuditJobs((e) => out.push(e) && at.push(timers.now()), { timers });
    const v = deferredJob<'verify'>();
    jobs.start('verify', v.run);
    await flushPromises();
    for (let ms = 1; ms <= 1000; ms++) {
      timers.advance(1);
      v.h.ctx?.progress(ms, 1000);
    }
    timers.advance(PROGRESS_INTERVAL_MS);
    const running = out.filter((e) => e.state === 'running');
    // 1 000 lần báo trong 1 giây → lần đầu (0/0) + một lần mỗi 100 ms, hai lần đẩy liền nhau cách ≥ 100 ms.
    expect(running.length).toBe(12);
    expect(at.slice(1).every((t, i) => t - (at[i] ?? 0) >= PROGRESS_INTERVAL_MS)).toBe(true);
    expect(running.at(-1)?.progress).toEqual({ done: 1000, total: 1000 });
    expect(running.map((e) => e.progress.done)).toEqual([...running.map((e) => e.progress.done)].sort((a, b) => a - b));
  });

  it('F13 R4: huỷ → cancelled ngay, tín hiệu bị huỷ, chỗ được giải phóng; kết quả về sau bị bỏ; id lạ → false', async () => {
    const { out, jobs, timers } = setup();
    const v = deferredJob<'verify'>();
    const { jobId } = jobs.start('verify', v.run);
    await flushPromises();
    v.h.ctx?.progress(1, 10);
    v.h.ctx?.progress(2, 10); // đang chờ gộp
    expect(jobs.cancel(jobId)).toBe(true);
    expect(v.h.ctx?.signal.aborted).toBe(true);
    expect(out.at(-1)).toMatchObject({ jobId, state: 'cancelled' });
    expect(timers.pending()).toBe(0);
    expect(jobs.cancel(jobId)).toBe(false);
    expect(jobs.cancel('01JF0000000000000000000000')).toBe(false);
    const n = out.length;
    v.h.ctx?.progress(5, 10);
    v.h.resolve?.(VERIFY_OK);
    await flushPromises();
    expect(out).toHaveLength(n);
    jobs.start('verify', async () => VERIFY_OK);
  });

  it('F13 R4: lỗi → failed kèm mã; ApiFailure giữ mã, khoá audit → audit_unavailable, lỗi khác → internal đã che secret', async () => {
    const { out, jobs } = setup();
    const secret = ['sk', 'ant', 'api03', 'Q'.repeat(32)].join('-');
    const cases: [unknown, string][] = [
      [new ApiFailure(apiError('conflict', 'đã tồn tại')), 'conflict'],
      [auditUnavailable('active_key_lost'), 'audit_unavailable'],
      [new Error(`hỏng với ${secret}`), 'internal'],
    ];
    for (const [err, code] of cases) {
      const { jobId } = jobs.start('export', () => Promise.reject(err));
      await flushPromises();
      const last = out.at(-1);
      expect(last).toMatchObject({ jobId, state: 'failed', error: { code } });
      expect(last?.error?.message).not.toContain(secret);
    }
  });

  it('F13 R4: tắt engine (close) → job dở bị huỷ, không đẩy gì thêm', async () => {
    const { out, jobs, timers } = setup();
    const v = deferredJob<'verify'>();
    const c = deferredJob<'cleanup'>();
    jobs.start('verify', v.run);
    jobs.start('cleanup', c.run);
    await flushPromises();
    v.h.ctx?.progress(1, 2);
    v.h.ctx?.progress(2, 2);
    const n = out.length;
    jobs.close();
    expect(v.h.ctx?.signal.aborted && c.h.ctx?.signal.aborted).toBe(true);
    timers.advance(1000);
    v.h.resolve?.(VERIFY_OK);
    c.h.reject?.(new Error('aborted'));
    await flushPromises();
    expect(out).toHaveLength(n);
  });

  it('F13 R4: registerAuditHandlers đẩy topic audit qua router; audit.cancel huỷ job', async () => {
    env = kernelEnv();
    const jobs = registerAuditHandlers(env.router);
    const { jobId } = jobs.start('verify', () => new Promise(() => {}));
    expect(await env.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    expect(await env.call('audit.cancel', { jobId })).toEqual({ cancelled: false });
    expect(env.published.map((p) => [p.topic, (p.events[0] as AuditJobEvent).state])).toEqual([['audit', 'running'], ['audit', 'cancelled']]);
  });
});

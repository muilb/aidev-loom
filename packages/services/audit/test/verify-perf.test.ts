// T-13-04: hiệu năng `audit.verify` (AC-13-12; plan F13 §8 "Đo bộ nhớ") — chuỗi event lớn đã niêm phong trong DB file tạm,
// đỉnh bộ nhớ sau GC < 100 MB, tiến độ tăng dần tới `total`, huỷ giữa chừng, engine vẫn trả lời query trong lúc chạy.
// Số event: `AIDEV_T1304_EVENTS` (AC: 1 000 000, chạy bằng `AIDEV_T1304_EVENTS=1000000 pnpm vitest run
// packages/services/audit/test/verify-perf.test.ts`). Mặc định 200 000 để bước vitest của mọi PR không thêm quá ~30 s; payload
// đệm 400 ký tự để đọc cả bảng một lần ở mức mặc định vẫn vượt 100 MB (mutation tay bắt được).
import { ApiFailure, type AuditJobEvent, AuditJobEventSchema } from '@aidev/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerAuditHandlers } from '../src/index.ts';
import { MB, memorySampler, perfEnv, type PerfEnv, seedSealedEvents } from './helpers/perf.ts';

const COUNT = Number(process.env.AIDEV_T1304_EVENTS ?? '200000');
const PAD = 400;
const LIMIT = 100 * MB;
/** Dựng 1 000 000 event + verify trên CI Windows có coverage: cỡ vài phút. */
const TIMEOUT = Math.max(120_000, COUNT / 2);

let env: PerfEnv;
beforeAll(() => {
  env = perfEnv('verify-perf');
  const t = performance.now();
  seedSealedEvents(env.raw, { count: COUNT, pad: PAD });
  console.log(`[T-13-04] dựng ${COUNT} event: ${Math.round(performance.now() - t)} ms`);
  registerAuditHandlers(env.router);
}, TIMEOUT);
afterAll(() => env.close());

function jobEvents(jobId: string): AuditJobEvent[] {
  return env.published.flatMap((p) => p.events).map((x) => AuditJobEventSchema.parse(x)).filter((x) => x.jobId === jobId);
}

async function finished(jobId: string): Promise<AuditJobEvent> {
  for (;;) {
    const last = jobEvents(jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe(`service-audit — hiệu năng audit.verify, ${COUNT} event (T-13-04)`, () => {
  it('AC-13-12: đỉnh bộ nhớ < 100 MB, tiến độ tăng dần tới total, engine trả lời query trong lúc job chạy', async () => {
    const mem = memorySampler(LIMIT);
    env.onPublish = mem.sample;
    const t = performance.now();
    const { jobId } = await env.call('audit.verify', {});
    // Query khác trong lúc job chạy: `audit.verify` lần hai → `conflict` `job_running`, và một SELECT trên `events`.
    const answered = await new Promise<{ running: boolean; reason: unknown; n: number }>((resolve) => {
      setTimeout(() => {
        const running = jobEvents(jobId).at(-1)?.state === 'running';
        const n = env.raw.prepare('SELECT COUNT(*) AS n FROM events WHERE id <= 10').get()?.['n'] as number;
        env.call('audit.verify', {}).then(
          () => resolve({ running, reason: 'không lỗi', n }),
          (err: unknown) => resolve({ running, reason: err instanceof ApiFailure ? err.error.reason : err, n }),
        );
      }, 50);
    });
    const last = await finished(jobId);
    const ms = Math.round(performance.now() - t);
    const peak = mem.stop();
    env.onPublish = null;
    console.log(`[T-13-04] verify ${COUNT} event: ${ms} ms, đỉnh heapUsed+external+arrayBuffers ${(peak.heap / MB).toFixed(1)} MB, rss ${(peak.rss / MB).toFixed(1)} MB, ${peak.samples} mẫu, ${peak.rechecks} lần đo lại sau GC`);

    expect(peak.heap).toBeLessThan(LIMIT);
    expect(peak.rss).toBeLessThan(LIMIT);
    expect(answered).toEqual({ running: true, reason: 'job_running', n: 10 });
    expect(last).toEqual({
      type: 'job', jobId, kind: 'verify', state: 'done', progress: { done: COUNT, total: COUNT },
      result: { status: 'ok', count: COUNT, lastId: COUNT, macUnverified: 0 },
    });
    const done = jobEvents(jobId).map((x) => x.progress.done);
    expect(done.length).toBeGreaterThan(2);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(jobEvents(jobId).slice(1).every((x) => x.progress.total === COUNT)).toBe(true); // event đầu: `running` 0/0 lúc tạo job
    expect(peak.samples).toBeGreaterThan(done.length); // setInterval 25 ms chạy được: job nhường event loop
  }, TIMEOUT);

  it('AC-13-12: huỷ giữa chừng → cancelled, không có kết quả, không đẩy gì thêm, chỗ của loại verify được giải phóng', async () => {
    const { jobId } = await env.call('audit.verify', {});
    while ((jobEvents(jobId).at(-1)?.progress.done ?? 0) === 0) await new Promise((r) => setTimeout(r, 5));
    expect(await env.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    await new Promise((r) => setTimeout(r, 200));
    const evs = jobEvents(jobId);
    expect(evs.at(-1)).toMatchObject({ state: 'cancelled' });
    expect(evs.filter((x) => x.state !== 'running')).toHaveLength(1);
    expect(evs.some((x) => x.result !== undefined)).toBe(false);
    expect(evs.at(-1)?.progress.done).toBeLessThan(COUNT);
    const again = await env.call('audit.verify', {});
    expect(await env.call('audit.cancel', again)).toEqual({ cancelled: true });
  }, TIMEOUT);
});

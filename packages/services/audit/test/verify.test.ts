// T-13-03: `audit.verify` (F13 R4; AC-13-01, AC-13-02, AC-13-12 phần engine) — job nền đọc theo lô 500 dòng tới `maxId`
// chốt lúc bắt đầu, tiến độ, huỷ, neo đọc một lần lúc bắt đầu, kết quả theo `VerifyResultSchema`.
import { type AuditJobEvent, AuditJobEventSchema } from '@aidev/contracts';
import { computeHash, readEventRows } from '@aidev/kernel';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type AnchorSource, prepareVerify, registerAuditHandlers, runVerify } from '../src/index.ts';

let env: KernelEnv | undefined;
afterEach(() => {
  env?.close();
  env = undefined;
});

function emitMany(e: KernelEnv, n: number): void {
  e.services.events.transact((emit) => {
    for (let i = 0; i < n; i++) emit({ type: 'project_updated', actor: 'user', payload: { projectId: 'p', changes: { i } } } as never);
  });
}

function setup(n: number, anchors?: AnchorSource) {
  env = kernelEnv();
  emitMany(env, n);
  registerAuditHandlers(env.router, anchors ? { anchors } : {});
  return env;
}

/** Event topic `audit` của một job (đã validate theo schema contracts). */
function jobEvents(e: KernelEnv, jobId: string): AuditJobEvent[] {
  return e.published
    .filter((p) => p.topic === 'audit')
    .flatMap((p) => p.events)
    .map((x) => AuditJobEventSchema.parse(x))
    .filter((x) => x.jobId === jobId);
}

async function finished(e: KernelEnv, jobId: string): Promise<AuditJobEvent> {
  for (let i = 0; i < 10_000; i++) {
    const last = jobEvents(e, jobId).at(-1);
    if (last && last.state !== 'running') return last;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error('job chưa xong');
}

describe('service-audit — audit.verify (T-13-03)', () => {
  it('AC-13-12: đọc theo lô 500, tiến độ tăng dần tới total, kết quả ok kèm macUnverified (không lộ keysSeen)', async () => {
    const e = setup(1203);
    const { jobId } = await e.call('audit.verify', {});
    const last = await finished(e, jobId);
    expect(last).toEqual({
      type: 'job', jobId, kind: 'verify', state: 'done', progress: { done: 1203, total: 1203 },
      result: { status: 'ok', count: 1203, lastId: 1203, macUnverified: 0 },
    });
    const done = jobEvents(e, jobId).map((x) => x.progress.done);
    expect(done).toEqual([...done].sort((a, b) => a - b));
  });

  it('AC-13-12: nhường event loop giữa các lô — query khác chạy được trước khi job xong', async () => {
    const e = setup(1500);
    const { jobId } = await e.call('audit.verify', {});
    let answeredWhileRunning = false;
    setImmediate(() => {
      answeredWhileRunning = jobEvents(e, jobId).at(-1)?.state === 'running';
    });
    await finished(e, jobId);
    expect(answeredWhileRunning).toBe(true);
  });

  it('F13 R4: chốt maxId lúc bắt đầu — event ghi trong lúc chạy không vào lần kiểm này', async () => {
    const e = setup(600);
    const { jobId } = await e.call('audit.verify', {});
    emitMany(e, 700);
    const last = await finished(e, jobId);
    expect(last.result).toEqual({ status: 'ok', count: 600, lastId: 600, macUnverified: 0 });
    expect(last.progress).toEqual({ done: 600, total: 600 });
  });

  it('AC-13-02: neo vượt quá chuỗi → truncated sau id cuối; neo đọc một lần lúc bắt đầu', async () => {
    let reads = 0;
    const e = setup(105, { read: () => (reads++, [{ id: 100, hash: hashAt(e, 100) }, { id: 110, hash: 'ab'.repeat(32) }]) });
    const { jobId } = await e.call('audit.verify', {});
    expect((await finished(e, jobId)).result).toEqual({ status: 'truncated', count: 105, lastId: 105, anchorId: 110 });
    expect(reads).toBe(1);
  });

  it('AC-13-01: sửa payload và tính lại toàn chuỗi hash không có khoá → broken mac_mismatch tại dòng sửa', async () => {
    const e = setup(700);
    const rows = readEventRows(e.db, 0, 500).concat(readEventRows(e.db, 500, 500));
    let prev = rows[599]?.hashPrev ?? '';
    // DB của kernelEnv không có trigger chỉ-ghi-thêm (bản DB thật của engine: test ở engine-host).
    e.db.prepare('UPDATE events SET payload_json = ? WHERE id = 600').run('{"changes":{"i":-1},"projectId":"p"}');
    for (const r of rows.slice(599)) {
      const payloadJson = r.id === 600 ? '{"changes":{"i":-1},"projectId":"p"}' : r.payloadJson;
      const hash = computeHash({ ...r, payloadJson, hashPrev: prev });
      e.db.prepare('UPDATE events SET hash_prev = ?, hash = ? WHERE id = ?').run(prev, hash, r.id);
      prev = hash;
    }
    const { jobId } = await e.call('audit.verify', {});
    const last = await finished(e, jobId);
    expect(last.result).toEqual({ status: 'broken', count: 599, brokenAt: 600, reason: 'mac_mismatch' });
    expect(last.progress).toEqual({ done: 700, total: 700 });
  });

  it('F13 R4: huỷ giữa chừng → cancelled, không có kết quả; job dừng ở lô kế tiếp', async () => {
    const e = setup(3000);
    const { jobId } = await e.call('audit.verify', {});
    await new Promise((r) => setImmediate(r));
    expect(await e.call('audit.cancel', { jobId })).toEqual({ cancelled: true });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    const evs = jobEvents(e, jobId);
    expect(evs.at(-1)?.state).toBe('cancelled');
    expect(evs.some((x) => x.state === 'done')).toBe(false);
    expect(evs.at(-1)?.progress.done).toBeLessThan(3000);
  });

  it('F13 R4: bị huỷ → runVerify dừng ở lô kế tiếp, không đọc thêm', async () => {
    const e = setup(2000);
    const ac = new AbortController();
    const seen: number[] = [];
    const ctx = { jobId: 'j', signal: ac.signal, progress: (done: number) => (seen.push(done), done >= 500 && ac.abort()) };
    await expect(runVerify(e.db, prepareVerify(e.services, undefined), ctx)).rejects.toThrow('huỷ');
    expect(seen).toEqual([0, 500]);
  });

  it('F13 R4b: không có khoá audit → audit.verify trả audit_unavailable ngay, không tạo job', async () => {
    env = kernelEnv({ keyring: null });
    registerAuditHandlers(env.router);
    // Router giả của kernelEnv ném nguyên AuditError; router engine-host đổi thành mã API (test ở engine-host).
    await expect(env.call('audit.verify', {})).rejects.toMatchObject({ code: 'audit_unavailable', reason: 'no_safe_storage' });
    expect(env.published).toEqual([]);
  });
});

function hashAt(e: KernelEnv, id: number): string {
  return readEventRows(e.db, id - 1, 1)[0]?.hash ?? '';
}

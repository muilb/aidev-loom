// T-13-22: `data.cleanup` (F13 R9) — hai loại xoá (thân transcript, phiên SDK) ghi `data_cleanup` theo từng lô
// `CLEANUP_BATCH` mục, nên mất điện giữa chừng thì mọi lô đã xoá xong đều có dòng trong nhật ký; nén vẫn một event mỗi lượt.
import fs from 'node:fs';
import path from 'node:path';
import { AuditJobEventSchema } from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLEANUP_BATCH, registerAuditHandlers } from './helpers/with-jobs.ts';
import { providers, sessionFiles, setup } from './helpers/cleanup.ts';

type Setup = ReturnType<typeof setup>;
afterEach(() => vi.restoreAllMocks());

const N = 2 * CLEANUP_BATCH + 5;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function start(s: Setup, ports: Parameters<typeof registerAuditHandlers>[1] = {}) {
  const errors: unknown[] = [];
  registerAuditHandlers(s.e.router, { home: s.home, onError: (e) => errors.push(e), ...ports });
  const finish = (jobId: string) => vi.waitFor(() => {
    const e = s.e.published.filter((p) => p.topic === 'audit').flatMap((p) => p.events).map((x) => AuditJobEventSchema.parse(x)).filter((x) => x.jobId === jobId).at(-1);
    if (!e || e.state === 'running') throw new Error('job chưa xong');
    return e;
  }, { timeout: 5000, interval: 2 });
  const begin = async () => {
    const plan = await s.e.call('data.cleanupPreview', {});
    return (await s.e.call('data.cleanup', { planId: plan.planId })).jobId;
  };
  const recorded = () => s.e.events.filter((e) => e.type === 'data_cleanup').map((e) => e.payload as { kind: string; items: number; bytes: number });
  const sum = (kind: string) => recorded().filter((p) => p.kind === kind).reduce((a, p) => ({ items: a.items + p.items, bytes: a.bytes + p.bytes }), { items: 0, bytes: 0 });
  return { errors, finish, begin, recorded, sum };
}

/** Provider giả xoá thật trong `sizes`; `hangAt` = lần xoá thứ mấy (từ 0) treo mãi, như máy tắt đúng lúc đó. */
function deletable(sizes: Record<string, number>, hangAt = Infinity) {
  let calls = 0;
  return {
    ...sessionFiles(sizes), sizes,
    deleteSessionFiles: (ids: readonly string[]) => {
      if (calls++ === hangAt) return new Promise<{ deleted: number }>(() => {});
      for (const i of ids) sizes[i] = 0;
      return Promise.resolve({ deleted: ids.length });
    },
  };
}

describe('service-audit — data.cleanup ghi event theo lô (T-13-22)', () => {
  it('xoá thân transcript → báo dịch vụ khác dọn dữ liệu của đúng session đó; chỉ nén thì không (T-10-37)', async () => {
    const s = setup();
    s.retention(30);
    const old = s.add({ endedDaysAgo: 100, turns: [{ file: 'cũ' }] });
    s.add({ endedDaysAgo: 10, turns: [{ file: 'nén' }] });
    const forgotten: string[] = [];
    const t = start(s, { forget: (id) => void forgotten.push(id) });
    await t.finish(await t.begin());
    expect(forgotten).toEqual([old]);
  });

  it('F13 R9: đủ mục → mỗi lô một event, tổng items / bytes các event khớp số đã xoá; nén vẫn một event', async () => {
    const s = setup();
    s.retention(30);
    s.add({ endedDaysAgo: 100, turns: range(N).map((i) => ({ file: 'x'.repeat(i + 1), sdk: `p${i}` })) });
    s.add({ endedDaysAgo: 10, turns: range(N).map(() => ({ file: 'nén' })) });
    const claude = deletable(Object.fromEntries(range(N).map((i) => [`p${i}`, i + 1])));
    const t = start(s, { providers: providers({ claude }) });
    const r = (await t.finish(await t.begin())).result;
    const total = (N * (N + 1)) / 2;
    expect(r).toMatchObject({ kinds: [{ kind: 'transcript_gzip', items: N }, { kind: 'transcript_purge', items: N, bytes: total }, { kind: 'sdk_session', items: N, bytes: total }, { kind: 'attachments', items: 0 }] });
    const kinds = t.recorded().map((p) => [p.kind, p.items]);
    expect(kinds).toEqual([
      ['transcript_gzip', N],
      ['transcript_purge', CLEANUP_BATCH], ['transcript_purge', CLEANUP_BATCH], ['transcript_purge', 5],
      ['sdk_session', CLEANUP_BATCH], ['sdk_session', CLEANUP_BATCH], ['sdk_session', 5],
    ]);
    expect(t.sum('transcript_purge')).toEqual({ items: N, bytes: total });
    expect(t.sum('sdk_session')).toEqual({ items: N, bytes: total });
    expect(t.errors).toEqual([]);
  });

  it('F13 R9: số mục chia hết cho lô → không có event rỗng ở cuối', async () => {
    const s = setup();
    s.retention(30);
    s.add({ endedDaysAgo: 100, turns: range(CLEANUP_BATCH).map(() => ({ file: 'x' })) });
    const t = start(s);
    await t.finish(await t.begin());
    expect(t.recorded()).toEqual([{ kind: 'transcript_purge', items: CLEANUP_BATCH, bytes: CLEANUP_BATCH }]);
  });

  it('F13 R9: mất điện giữa lúc xoá thân transcript → ở mọi thời điểm, mọi lô đã xoá xong đều đã có event', async () => {
    const s = setup();
    s.retention(30);
    const sid = s.add({ endedDaysAgo: 100, turns: range(N).map(() => ({ file: 'x' })) });
    const t = start(s);
    const real = fs.unlinkSync.bind(fs);
    let deleted = 0;
    const logged: number[] = [];
    // Trước mỗi lần xoá (máy có thể tắt ngay lúc này), nhật ký phải phủ mọi lô đã xoá xong.
    vi.spyOn(fs, 'unlinkSync').mockImplementation((f) => {
      logged.push(t.sum('transcript_purge').items);
      expect(t.sum('transcript_purge').items).toBe(Math.floor(deleted / CLEANUP_BATCH) * CLEANUP_BATCH);
      real(f);
      deleted += 1;
    });
    await t.finish(await t.begin());
    expect(deleted).toBe(N);
    expect(logged.at(CLEANUP_BATCH + 1)).toBe(CLEANUP_BATCH);
    expect(t.sum('transcript_purge').items).toBe(N);
    expect(fs.readdirSync(path.join(s.home, 'sessions', sid, 'transcript'))).toEqual([]);
  });

  it('F13 R9: mất điện giữa lúc xoá phiên SDK → các lô đã xoá xong đều có event, chỉ phần lô dở chưa ghi', async () => {
    const s = setup();
    const hangAt = 2 * CLEANUP_BATCH + 2;
    s.add({ turns: range(N).map((i) => ({ sdk: `p${i}` })) });
    const claude = deletable(Object.fromEntries(range(N).map((i) => [`p${i}`, 3])), hangAt);
    const t = start(s, { providers: providers({ claude }) });
    await t.begin();
    // Provider treo ở lần xoá thứ `hangAt`: tiến trình dừng ở đây, coi như máy tắt.
    await vi.waitFor(() => expect(Object.values(claude.sizes).filter((b) => b === 0)).toHaveLength(hangAt));
    await new Promise((r) => setTimeout(r, 20));
    expect(t.recorded()).toEqual([
      { kind: 'sdk_session', items: CLEANUP_BATCH, bytes: 3 * CLEANUP_BATCH },
      { kind: 'sdk_session', items: CLEANUP_BATCH, bytes: 3 * CLEANUP_BATCH },
    ]);
    expect(t.errors).toEqual([]);
  });
});

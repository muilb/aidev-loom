// T-13-11: `data.cleanup` (F13 R9; AC-12-34 phần engine, INV-03) — làm đúng các mục của bản xem trước, mục đã đổi thì bỏ
// qua, không theo liên kết ra ngoài thư mục dữ liệu, bị dừng giữa chừng không mất dữ liệu, mỗi loại một event, nén nền khi
// rảnh. Mọi file nằm trong thư mục tạm do test tạo.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import zlib from 'node:zlib';
import { type AuditJobEvent, AuditJobEventSchema, type CleanupPlan } from '@aidev/contracts';
import { readTurnText } from '@aidev/kernel';
import { symlinkOrSkip } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type AuditJobs, type AuditPorts, IDLE_AFTER_MS, IDLE_CHECK_MS, IDLE_EVERY_MS, idleGzip, prepareExport, PROVIDER_FAILS_MAX, registerAuditHandlers, runExport, scanCleanup,
} from './helpers/with-jobs.ts';
import { DAY, id, NOW, providers, sessionFiles, setup, tmp, tree } from './helpers/cleanup.ts';

type Setup = ReturnType<typeof setup>;
afterEach(() => vi.restoreAllMocks());

const LONG = `${JSON.stringify({ ts: 1, item: { type: 'text', text: 'xin chào '.repeat(2000) } })}\n`;
const turn = (s: Setup, sid: string, n: number, ext = '.jsonl') => {
  const dir = path.join(s.home, 'sessions', sid, 'transcript');
  return path.join(dir, `${sid.replace('01JFS', '01JFR')}-${n}${ext}`);
};

/** Provider giả xoá thật trong `sizes`; `fail` = id xoá không được. */
function deletable(sizes: Record<string, number>, fail: readonly string[] = []) {
  const deleted: string[] = [];
  const tried: string[] = [];
  return {
    ...sessionFiles(sizes), sizes, deleted, tried,
    deleteSessionFiles: (ids: readonly string[]) => {
      tried.push(...ids);
      const ok = ids.filter((i) => (sizes[i] ?? 0) > 0 && !fail.includes(i));
      for (const i of ok) sizes[i] = 0;
      deleted.push(...ok);
      return Promise.resolve({ deleted: ok.length });
    },
  };
}

function start(s: Setup, ports: AuditPorts = {}) {
  const errors: unknown[] = [];
  const jobs: AuditJobs = registerAuditHandlers(s.e.router, { home: s.home, onError: (e) => errors.push(e), ...ports });
  const last = (jobId: string): AuditJobEvent | undefined =>
    s.e.published.filter((p) => p.topic === 'audit').flatMap((p) => p.events).map((x) => AuditJobEventSchema.parse(x)).filter((x) => x.jobId === jobId).at(-1);
  const finish = (jobId: string) => vi.waitFor(() => {
    const e = last(jobId);
    if (!e || e.state === 'running') throw new Error('job chưa xong');
    return e;
  }, { timeout: 5000, interval: 2 });
  /** Xem trước → (đổi gì đó) → dọn; trả kết quả theo loại. */
  const clean = async (change: (plan: CleanupPlan) => void = () => {}) => {
    const plan = await s.e.call('data.cleanupPreview', {});
    change(plan);
    const { jobId } = await s.e.call('data.cleanup', { planId: plan.planId });
    const e = await finish(jobId);
    const list = e.result && 'kinds' in e.result ? e.result.kinds : [];
    const kinds = Object.fromEntries(list.map((k) => [k.kind, [k.items, k.bytes, k.skipped]]));
    return { plan, e, kinds };
  };
  const recorded = () => s.e.events.filter((e) => e.type === 'data_cleanup').map((e) => [e.actor, e.payload]);
  return { errors, jobs, last, finish, clean, recorded };
}

const set = (s: Setup, sid: string, sql: string) => s.e.db.prepare(`UPDATE sessions SET ${sql} WHERE id = ?`).run(sid);
const counts = (s: Setup) => ['events', 'agent_turns', 'sessions', 'step_runs'].map((t) => s.e.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get<{ n: number }>()?.n);
const never = new AbortController();

describe('service-audit — data.cleanup (T-13-11)', () => {
  it('AC-12-34: dọn đúng các mục đã xem trước đủ ba loại, mỗi loại một event data_cleanup actor=user, số khớp bản xem trước', async () => {
    const s = setup();
    s.retention(30);
    const old = s.add({ endedDaysAgo: 31, turns: [{ sdk: 'a', file: 'aaaa' }, { gz: 'zz' }, { file: 'cc', gz: 'c' }] });
    const mid = s.add({ endedDaysAgo: 10, turns: [{ sdk: 'b', file: LONG }, { file: 'ngắn' }] });
    fs.writeFileSync(turn(s, old, 1, '.jsonl.gz.part'), 'nén dở từ trước');
    const keep = s.add({ endedDaysAgo: 3, pinned: true, turns: [{ sdk: 'ghim', file: 'k' }] });
    const claude = deletable({ a: 100, b: 20, ghim: 7, 'của dev': 999 });
    const t = start(s, { providers: providers({ claude }) });
    s.e.services.events.transact((emit) => emit({ type: 'settings_changed', actor: 'user', payload: { keys: ['x'] } } as never));
    const [events, ...rest] = counts(s);
    let late = '';
    const r = await t.clean(() => {
      late = s.add({ endedDaysAgo: 40, turns: [{ sdk: 'ghim', file: 'thêm sau khi xem trước' }] });
    });
    expect(r.e).toMatchObject({ state: 'done', progress: { done: 7, total: 7 } });
    expect(r.e.result).toEqual({ kinds: r.plan.kinds.map((k) => ({ ...k, skipped: 0 })) });
    expect(r.kinds).toEqual({ transcript_gzip: [2, Buffer.byteLength(LONG) + 6, 0], transcript_purge: [3, 9, 0], sdk_session: [2, 120, 0], attachments: [0, 0, 0] });
    // Nén: đọc lại nguyên văn, tệp gốc và phần nén dở không còn.
    expect(readTurnText(turn(s, mid, 1, '.jsonl.gz'))).toBe(LONG);
    expect(fs.readdirSync(path.dirname(turn(s, mid, 1))).sort()).toEqual([1, 2].map((n) => path.basename(turn(s, mid, n, '.jsonl.gz'))));
    expect(fs.readdirSync(path.dirname(turn(s, old, 1)))).toEqual([]);
    expect(fs.readFileSync(turn(s, keep, 1), 'utf8')).toBe('k');
    expect(fs.readFileSync(turn(s, late, 1), 'utf8')).toBe('thêm sau khi xem trước');
    expect(claude.deleted).toEqual(['a', 'b']);
    expect(claude.sizes).toEqual({ a: 0, b: 0, ghim: 7, 'của dev': 999 });
    expect(t.recorded()).toEqual([
      ['user', { kind: 'transcript_gzip', items: 2, bytes: Buffer.byteLength(LONG) + 6 }],
      ['user', { kind: 'transcript_purge', items: 3, bytes: 9 }],
      ['user', { kind: 'sdk_session', items: 2, bytes: 120 }],
    ]);
    // Không bao giờ xoá event hay dòng DB nào: chỉ thêm ba event và session vừa thêm trong lúc chờ.
    expect(counts(s)).toEqual([(events ?? 0) + 3, ...rest.map((n) => (n ?? 0) + 1)]);
    expect(t.errors).toEqual([]);
  });

  it('F13 R9 (Owner chốt 2026-12-24): bản xem trước và lúc dọn chọn cùng một tập mục, với mọi trạng thái session', async () => {
    const s = setup();
    s.retention(30);
    // [trạng thái, chạy tiếp được, ghim, có thuộc diện dọn không]
    const cases: [string, boolean, boolean, boolean][] = [
      ['succeeded', false, false, true], ['cancelled', false, false, true], ['failed', false, false, true],
      ['failed', true, false, false], ['failed', false, true, false], ['succeeded', false, true, false],
      ['paused', true, false, false], ['running', false, false, false], ['waiting', false, false, false], ['queued', false, false, false],
    ];
    const seeds = [10, 100].flatMap((endedDaysAgo) => cases.map(([state, resumable, pinned, due]) => {
      const sdk = `${state} ${String(resumable)} ${String(pinned)} ${endedDaysAgo}`;
      return { sdk, due, endedDaysAgo, sid: s.add({ state, resumable, pinned, endedDaysAgo, turns: [{ sdk, file: 'x' }] }) };
    }));
    const claude = deletable(Object.fromEntries(seeds.map((x) => [x.sdk, 1])));
    const ports = { home: s.home, providers: providers({ claude }) };
    const due = seeds.filter((x) => x.due);
    const seen = (await scanCleanup(s.e.services, ports)).items;
    expect(seen.transcripts.map((x) => [x.kind, x.sessionId])).toEqual(due.map((x) => [x.endedDaysAgo === 10 ? 'transcript_gzip' : 'transcript_purge', x.sid]));
    expect(seen.sdkSessions.map((x) => x.sdkSessionId).sort()).toEqual(due.map((x) => x.sdk).sort());
    const r = await start(s, ports).clean();
    expect(r.e.result).toEqual({ kinds: r.plan.kinds.map((k) => ({ ...k, skipped: 0 })) });
    // Tệp gốc biến mất đúng ở các mục đã xem trước, không hơn không kém.
    expect(seeds.filter((x) => !fs.existsSync(turn(s, x.sid, 1))).map((x) => x.sid)).toEqual(seen.transcripts.map((x) => x.sessionId));
    expect(claude.deleted).toEqual(seen.sdkSessions.map((x) => x.sdkSessionId));
  });

  it('F13 R9: dọn xong thì không còn mục nào; loại không dọn được gì thì không ghi event', async () => {
    const s = setup();
    s.add({ turns: [{ file: 'x' }] });
    const t = start(s);
    await t.clean();
    expect(t.recorded()).toHaveLength(1);
    const again = await t.clean();
    expect(again.plan.kinds.map((k) => k.items)).toEqual([0, 0, 0, 0]);
    expect(again.e.state).toBe('done');
    expect(t.recorded()).toHaveLength(1);
  });

  const changes: [string, (s: Setup, sid: string) => void][] = [
    ['được ghim', (s, sid) => set(s, sid, 'pinned = 1')],
    ['đang chạy lại', (s, sid) => set(s, sid, "state = 'running', ended_at = NULL")],
    ['thành còn chạy tiếp được', (s, sid) => set(s, sid, "state = 'failed', resumable = 1")],
    ['chạy rồi vừa kết thúc', (s, sid) => set(s, sid, `ended_at = ${NOW - 1}`)],
    ['tệp dài thêm', (s, sid) => fs.appendFileSync(turn(s, sid, 1), 'thêm')],
    ['tệp ghi lại cùng cỡ', (s, sid) => {
      fs.writeFileSync(turn(s, sid, 1), 'YYYY');
      fs.utimesSync(turn(s, sid, 1), 1, 1);
    }],
    ['tệp khác cỡ, cùng thời điểm sửa', (s, sid) => {
      fs.writeFileSync(turn(s, sid, 1), 'YYYYY');
      fs.utimesSync(turn(s, sid, 1), 1000, 1000);
    }],
  ];
  for (const days of [10, 100]) {
    for (const [name, change] of changes) {
      it(`F13 R9: session ${name} sau khi xem trước → ${days === 10 ? 'không nén' : 'không xoá thân'}, tính vào skipped, không ghi event`, async () => {
        const s = setup();
        s.retention(30);
        const sid = s.add({ endedDaysAgo: days, turns: [{ file: 'xxxx' }] });
        fs.utimesSync(turn(s, sid, 1), 1000, 1000);
        const t = start(s);
        let before = {};
        const r = await t.clean(() => {
          change(s, sid);
          before = tree(s.home);
        });
        expect(r.kinds[days === 10 ? 'transcript_gzip' : 'transcript_purge']).toEqual([0, 0, 1]);
        expect(tree(s.home)).toEqual(before);
        expect(t.recorded()).toEqual([]);
      });
    }
  }

  it('F13 R9: người dùng tắt xoá thân transcript sau khi xem trước → không xoá', async () => {
    const s = setup();
    s.retention(30);
    const sid = s.add({ endedDaysAgo: 100, turns: [{ file: 'x' }] });
    const t = start(s);
    const r = await t.clean(() => s.e.db.prepare("DELETE FROM settings WHERE key = 'retention'").run());
    expect(r.kinds['transcript_purge']).toEqual([0, 0, 1]);
    expect(fs.existsSync(turn(s, sid, 1))).toBe(true);
  });

  it('F13 R9: tệp không còn / thành thư mục → bỏ qua, các mục khác vẫn dọn', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: 'a' }, { file: 'b' }, { file: 'c' }] });
    const t = start(s);
    const r = await t.clean(() => {
      fs.rmSync(turn(s, sid, 1));
      fs.rmSync(turn(s, sid, 2));
      fs.mkdirSync(turn(s, sid, 2));
    });
    expect(r.kinds['transcript_gzip']).toEqual([1, 1, 2]);
    expect(readTurnText(turn(s, sid, 3, '.jsonl.gz'))).toBe('c');
  });

  it('F13 R9: thư mục dữ liệu bị thay bằng liên kết ra ngoài → tệp bên ngoài còn nguyên (nén, xoá thân)', async () => {
    const s = setup();
    s.retention(30);
    const out = tmp();
    const sids = [10, 100].map((endedDaysAgo) => s.add({ endedDaysAgo, turns: [{ file: 'x' }] }));
    const t = start(s);
    const r = await t.clean(() => {
      sids.forEach((sid, i) => {
        const dir = path.join(s.home, 'sessions', sid);
        fs.renameSync(dir, path.join(out, String(i))); // cùng cỡ, cùng thời điểm sửa
        fs.symlinkSync(path.join(out, String(i)), dir, 'junction');
      });
    });
    expect(r.kinds).toMatchObject({ transcript_gzip: [0, 0, 1], transcript_purge: [0, 0, 1] });
    expect(Object.values(tree(out))).toEqual(['x', 'x']);
  });

  it('F13 R9: tệp phụ (.gz, .gz.part) là liên kết ra ngoài → không ghi, không xoá đích', async (ctx) => {
    const s = setup();
    s.retention(30);
    const target = path.join(tmp(), 'của dev.txt');
    fs.writeFileSync(target, 'giữ nguyên');
    const mid = s.add({ endedDaysAgo: 10, turns: [{ file: 'nén' }] });
    const old = s.add({ endedDaysAgo: 100, turns: [{ file: 'xoá' }] });
    for (const sid of [mid, old]) for (const ext of ['.jsonl.gz', '.jsonl.gz.part']) symlinkOrSkip(ctx, target, turn(s, sid, 1, ext));
    const t = start(s);
    await t.clean();
    expect(fs.readFileSync(target, 'utf8')).toBe('giữ nguyên');
    expect(fs.lstatSync(turn(s, mid, 1, '.jsonl.gz')).isFile()).toBe(true);
    expect(readTurnText(turn(s, mid, 1, '.jsonl.gz'))).toBe('nén');
    expect(fs.existsSync(turn(s, old, 1))).toBe(false);
    for (const ext of ['.jsonl.gz', '.jsonl.gz.part']) expect(fs.lstatSync(turn(s, old, 1, ext)).isSymbolicLink()).toBe(true);
  });

  it('F13 R9: sai / hết hạn planId → conflict plan_expired; planId dùng một lần', async () => {
    const s = setup();
    const t = start(s);
    expect(await s.e.callError('data.cleanup', { planId: id('X', 1) })).toMatchObject({ code: 'conflict', reason: 'plan_expired' });
    const r = await t.clean();
    expect(await s.e.callError('data.cleanup', { planId: r.plan.planId })).toMatchObject({ reason: 'plan_expired' });
  });

  it('F13 R9: đang có job dọn khác → conflict job_running, bản xem trước còn dùng được', async () => {
    const s = setup();
    s.add({ turns: [{ file: 'x' }] });
    const t = start(s);
    const [a, b] = [await s.e.call('data.cleanupPreview', {}), await s.e.call('data.cleanupPreview', {})];
    const { jobId } = await s.e.call('data.cleanup', { planId: a.planId });
    expect(await s.e.callError('data.cleanup', { planId: b.planId })).toMatchObject({ reason: 'job_running', details: { jobId } });
    await t.finish(jobId);
    const again = await s.e.call('data.cleanup', { planId: b.planId });
    expect((await t.finish(again.jobId)).result).toMatchObject({ kinds: [{ items: 0, skipped: 1 }, {}, {}, {}] });
  });

  it('F13 R4b: khoá audit không ghi được → audit_unavailable, không file nào đổi', async () => {
    const s = setup(tmp(), null);
    s.add({ turns: [{ file: 'x' }] });
    start(s);
    const plan = await s.e.call('data.cleanupPreview', {});
    const before = tree(s.home);
    await expect(s.e.call('data.cleanup', { planId: plan.planId })).rejects.toMatchObject({ code: 'audit_unavailable' });
    expect(tree(s.home)).toEqual(before);
  });

  it('F13 R4b: khoá audit mất giữa lúc dọn → dừng, phần còn lại không bị đụng', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: 'a' }, { file: 'b' }] });
    const t = start(s);
    const real = fs.renameSync.bind(fs);
    vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      real(a, b);
      s.e.services.events.setKeyring(null);
    });
    const r = await t.clean();
    expect(r.e).toMatchObject({ state: 'failed', error: { code: 'audit_unavailable' } });
    expect(fs.readFileSync(turn(s, sid, 2), 'utf8')).toBe('b');
  });
});

describe('service-audit — data.cleanup bị dừng giữa chừng (T-13-11)', () => {
  /** Mọi tệp gốc còn nguyên văn, không sót tệp phụ. */
  const intact = (s: Setup, sid: string, texts: string[]) => {
    const dir = path.dirname(turn(s, sid, 1));
    expect(fs.readdirSync(dir).sort()).toEqual(texts.map((_, i) => path.basename(turn(s, sid, i + 1))));
    texts.forEach((x, i) => expect(fs.readFileSync(turn(s, sid, i + 1), 'utf8')).toBe(x));
  };

  it('F13 R9: bản nén đọc lại không khớp → giữ tệp gốc, báo lỗi, không ghi event', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: LONG }] });
    const t = start(s);
    vi.spyOn(zlib, 'createGzip').mockImplementation((() => {
      const p = new PassThrough({ transform: (_c, _e, cb) => cb(), flush(cb) { cb(null, zlib.gzipSync('hỏng')); } });
      return p;
    }) as never);
    const r = await t.clean();
    expect(r.kinds['transcript_gzip']).toEqual([0, 0, 1]);
    expect(t.errors).toHaveLength(1);
    expect(t.recorded()).toEqual([]);
    intact(s, sid, [LONG]);
  });

  it('F13 R9: đĩa lỗi lúc ghi bản nén / không xoá được tệp gốc → như chưa làm gì', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: 'một' }, { file: 'hai' }] });
    const t = start(s);
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('ENOSPC'); });
    vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => { throw new Error('EBUSY'); });
    const r = await t.clean();
    expect(r.kinds['transcript_gzip']).toEqual([0, 0, 2]);
    expect(t.errors).toHaveLength(2);
    intact(s, sid, ['một', 'hai']);
  });

  it('F13 R9: session được ghim trong lúc đang nén → bỏ bản nén, giữ tệp gốc', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: LONG }] });
    const t = start(s);
    const real = zlib.createGunzip.bind(zlib);
    vi.spyOn(zlib, 'createGunzip').mockImplementation((o) => {
      set(s, sid, 'pinned = 1');
      return real(o);
    });
    const r = await t.clean();
    expect(r.kinds['transcript_gzip']).toEqual([0, 0, 1]);
    intact(s, sid, [LONG]);
  });

  it('F13 R9: app chết giữa đổi tên và xoá tệp gốc → còn cả hai tệp, lần dọn sau nén lại, nội dung không đổi', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: LONG, gz: 'bản nén cụt' }] });
    fs.writeFileSync(turn(s, sid, 1, '.jsonl.gz.part'), 'nén dở');
    const t = start(s);
    const r = await t.clean();
    expect(r.kinds['transcript_gzip']).toEqual([1, Buffer.byteLength(LONG), 0]);
    expect(fs.readdirSync(path.dirname(turn(s, sid, 1)))).toEqual([path.basename(turn(s, sid, 1, '.jsonl.gz'))]);
    expect(readTurnText(turn(s, sid, 1, '.jsonl.gz'))).toBe(LONG);
  });

  /** Dừng job ngay trong lúc nén tệp thứ hai. */
  function stopAtSecond(stop: () => void) {
    let n = 0;
    const real = zlib.createGzip.bind(zlib);
    vi.spyOn(zlib, 'createGzip').mockImplementation((o) => {
      if (++n === 2) queueMicrotask(stop);
      return real(o);
    });
  }

  it('F13 R9: huỷ giữa chừng → tệp đang nén và các tệp sau còn nguyên, phần đã nén vẫn ghi event', async () => {
    const s = setup();
    const big = randomBytes(2_000_000).toString('base64');
    const sid = s.add({ turns: [{ file: 'một' }, { file: big }, { file: 'ba' }] });
    const t = start(s);
    const plan = await s.e.call('data.cleanupPreview', {});
    const ref: { jobId?: string } = {};
    stopAtSecond(() => void s.e.call('audit.cancel', { jobId: ref.jobId ?? '' }));
    ref.jobId = (await s.e.call('data.cleanup', { planId: plan.planId })).jobId;
    expect((await t.finish(ref.jobId)).state).toBe('cancelled');
    await vi.waitFor(() => expect(t.recorded()).toEqual([['user', { kind: 'transcript_gzip', items: 1, bytes: Buffer.byteLength('một') }]]));
    expect(fs.readdirSync(path.dirname(turn(s, sid, 1))).sort()).toEqual([turn(s, sid, 1, '.jsonl.gz'), turn(s, sid, 2), turn(s, sid, 3)].map((f) => path.basename(f)));
    expect(fs.readFileSync(turn(s, sid, 2), 'utf8')).toBe(big);
    // Chỗ đã nhả: xem trước và dọn tiếp được phần còn lại.
    expect((await t.clean()).kinds['transcript_gzip']?.[0]).toBe(2);
  });

  it('F13 R9: huỷ giữa lúc xoá thân → các tệp sau còn nguyên, phần đã xoá vẫn ghi event', async () => {
    const s = setup();
    s.retention(30);
    const sid = s.add({ endedDaysAgo: 100, turns: [{ file: 'a' }, { file: 'b' }, { file: 'c' }] });
    const t = start(s);
    const plan = await s.e.call('data.cleanupPreview', {});
    const ref: { jobId?: string } = {};
    const real = fs.unlinkSync.bind(fs);
    vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(real).mockImplementationOnce((f) => {
      real(f);
      t.jobs.cancel(ref.jobId ?? '');
    });
    ref.jobId = (await s.e.call('data.cleanup', { planId: plan.planId })).jobId;
    await vi.waitFor(() => expect(t.recorded()).toEqual([['user', { kind: 'transcript_purge', items: 2, bytes: 2 }]]));
    await new Promise((r) => setTimeout(r, 20));
    expect(fs.readdirSync(path.dirname(turn(s, sid, 1))).sort()).toEqual([path.basename(turn(s, sid, 3))]);
  });

  it('INV-03: tắt engine giữa chừng → event của phần đã dọn ghi xong trước khi close() trả về, sau đó không đụng DB hay file', async () => {
    const s = setup();
    const big = randomBytes(2_000_000).toString('base64');
    const sid = s.add({ turns: [{ file: 'một' }, { file: big }, { file: 'ba' }] });
    const t = start(s);
    const plan = await s.e.call('data.cleanupPreview', {});
    const seen: unknown[] = [];
    const tx = vi.spyOn(s.e.services.events, 'transact');
    const closed = new Promise<void>((resolve) => {
      stopAtSecond(() => {
        t.jobs.close();
        seen.push(...t.recorded());
        tx.mockImplementation(() => { throw new Error('DB đã đóng'); });
        resolve();
      });
    });
    await s.e.call('data.cleanup', { planId: plan.planId });
    await closed;
    expect(seen).toEqual([['user', { kind: 'transcript_gzip', items: 1, bytes: Buffer.byteLength('một') }]]);
    await vi.waitFor(() => expect(fs.existsSync(turn(s, sid, 2, '.jsonl.gz.part'))).toBe(false));
    await new Promise((r) => setTimeout(r, 30));
    expect(fs.readFileSync(turn(s, sid, 2), 'utf8')).toBe(big);
    expect(fs.readFileSync(turn(s, sid, 3), 'utf8')).toBe('ba');
    expect(tx).toHaveBeenCalledTimes(1);
    expect(t.errors).toEqual([]);
  });
});

describe('service-audit — data.cleanup, file phiên SDK (T-13-11)', () => {
  it('F13 R9: phiên có session được ghim / chạy lại / dùng lại sau khi xem trước → không xoá', async () => {
    const s = setup();
    const pin = s.add({ turns: [{ sdk: 'ghim' }] });
    const again = s.add({ turns: [{ sdk: 'chạy tiếp' }] });
    s.add({ turns: [{ sdk: 'dùng chung' }] });
    s.add({ turns: [{ sdk: 'mất file' }] });
    s.add({ turns: [{ sdk: 'dọn' }] });
    const claude = deletable({ ghim: 1, 'chạy tiếp': 1, 'dùng chung': 1, 'mất file': 1, dọn: 5 });
    const t = start(s, { providers: providers({ claude }) });
    const r = await t.clean(() => {
      set(s, pin, 'pinned = 1');
      set(s, again, "state = 'failed', resumable = 1");
      s.add({ state: 'running', endedDaysAgo: null, turns: [{ sdk: 'dùng chung' }] });
      claude.sizes['mất file'] = 0;
    });
    expect(r.kinds['sdk_session']).toEqual([1, 5, 4]);
    expect(claude.tried).toEqual(['dọn']);
    expect(t.recorded()).toEqual([['user', { kind: 'sdk_session', items: 1, bytes: 5 }]]);
  });

  it('F13 R9: ghim đúng lúc đang đo → không xoá', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ sdk: 'a' }] });
    const claude = deletable({ a: 1 });
    const t = start(s, { providers: providers({ claude }) });
    const r = await t.clean(() => {
      const size = claude.sessionFilesSize;
      claude.sessionFilesSize = (ids) => {
        set(s, sid, 'pinned = 1');
        return size(ids);
      };
    });
    expect(r.kinds['sdk_session']).toEqual([0, 0, 1]);
    expect(claude.tried).toEqual([]);
  });

  it('F13 R9: provider hỏng liên tiếp → dừng provider đó, provider khác vẫn dọn; hỏng lẻ thì đi tiếp', async () => {
    const s = setup();
    const ids = Array.from({ length: 8 }, (_, i) => `c${i}`);
    s.add({ turns: [...ids.map((sdk) => ({ sdk, provider: 'codex' })), { sdk: 'x' }, { sdk: 'y' }] });
    const codex = deletable(Object.fromEntries(ids.map((i) => [i, 1])), ids.filter((i) => i !== 'c1'));
    const claude = deletable({ x: 1, y: 2 }, ['x']);
    const t = start(s, { providers: providers({ codex, claude }) });
    const r = await t.clean();
    expect(codex.tried).toEqual(ids.slice(0, 2 + PROVIDER_FAILS_MAX));
    expect(claude.deleted).toEqual(['y']);
    expect(r.kinds['sdk_session']).toEqual([2, 3, 8]);
    expect(t.errors).toHaveLength(1 + PROVIDER_FAILS_MAX + 1);
  });

  it('F13 R9: huỷ trong lúc provider đang xoá → phiên đó vẫn vào event, phiên sau không bị xoá', async () => {
    const s = setup();
    s.add({ turns: [{ sdk: 'a' }, { sdk: 'b' }] });
    const claude = deletable({ a: 4, b: 5 });
    const t = start(s, { providers: providers({ claude }) });
    const del = claude.deleteSessionFiles;
    const ref: { jobId?: string } = {};
    claude.deleteSessionFiles = async (ids) => {
      await s.e.call('audit.cancel', { jobId: ref.jobId ?? '' });
      return del(ids);
    };
    const plan = await s.e.call('data.cleanupPreview', {});
    ref.jobId = (await s.e.call('data.cleanup', { planId: plan.planId })).jobId;
    await vi.waitFor(() => expect(t.recorded()).toEqual([['user', { kind: 'sdk_session', items: 1, bytes: 4 }]]));
    expect(claude.sizes).toEqual({ a: 0, b: 5 });
  });
});

describe('service-audit — hai lượt dọn sát nhau (T-13-11)', () => {
  it('F13 R9: lượt sau chờ lượt vừa bị huỷ dừng hẳn, không chạy chồng', async () => {
    const s = setup();
    s.add({ turns: [{ sdk: 'a' }, { sdk: 'b' }] });
    const claude = deletable({ a: 4, b: 5 });
    const t = start(s, { providers: providers({ claude }) });
    const del = claude.deleteSessionFiles;
    const release: (() => void)[] = [];
    claude.deleteSessionFiles = async (ids) => {
      await new Promise<void>((r) => release.push(r));
      return del(ids);
    };
    const [p1, p2] = [await s.e.call('data.cleanupPreview', {}), await s.e.call('data.cleanupPreview', {})];
    const one = await s.e.call('data.cleanup', { planId: p1.planId });
    await vi.waitFor(() => expect(release).toHaveLength(1));
    await s.e.call('audit.cancel', { jobId: one.jobId });
    const two = await s.e.call('data.cleanup', { planId: p2.planId });
    await new Promise((r) => setTimeout(r, 30));
    expect(release).toHaveLength(1);
    release[0]?.();
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[1]?.();
    expect((await t.finish(two.jobId)).result).toMatchObject({ kinds: [{}, {}, { items: 1, bytes: 5, skipped: 1 }, {}] });
    expect(claude.deleted).toEqual(['a', 'b']);
  });
});

describe('service-audit — nén nền khi app rảnh (T-13-11, plan F13 Q5)', () => {
  function idleSetup(keyring?: null) {
    const s = keyring === null ? setup(tmp(), null) : setup();
    s.retention(30);
    const mid = s.add({ turns: [{ sdk: 'a', file: 'nén' }] });
    const old = s.add({ endedDaysAgo: 100, turns: [{ file: 'chờ người dùng' }] });
    const claude = deletable({ a: 1 });
    const h: { fn?: () => void; ms?: number; stopped: boolean } = { stopped: false };
    const every = (fn: () => void, ms: number) => (Object.assign(h, { fn, ms }), () => void (h.stopped = true));
    const t = start(s, { providers: providers({ claude }), every });
    const tick = async (at: number) => {
      s.e.setNow(at);
      h.fn?.();
      await new Promise((r) => setTimeout(r, 40));
    };
    /** Nhịp phải nén: chờ đúng lúc lượt này ghi xong event (máy CI chậm có thể mất hơn 40 ms), rồi test mới đổi giờ tiếp. */
    const tickGzip = async (at: number) => {
      const before = t.recorded().length;
      await tick(at);
      await vi.waitFor(() => expect(t.recorded()).toHaveLength(before + 1), { timeout: 5000, interval: 2 });
    };
    const state = (ts: number) => {
      s.e.setNow(ts);
      s.e.services.events.transact((emit) => emit({ type: 'session_state', actor: 'system', payload: { from: 'running', to: 'succeeded' } } as never));
    };
    return { s, t, h, mid, old, claude, tick, tickGzip, state };
  }
  const gz = (x: ReturnType<typeof idleSetup>) => fs.existsSync(turn(x.s, x.mid, 1, '.jsonl.gz'));

  it('F13 R9: rảnh 5 phút → chỉ nén, actor=system; không xoá thân, không đụng phiên SDK', async () => {
    const x = idleSetup();
    expect(x.h.ms).toBe(IDLE_CHECK_MS);
    await x.tick(NOW + IDLE_AFTER_MS - 1);
    expect(gz(x)).toBe(false);
    await x.tickGzip(NOW + IDLE_AFTER_MS);
    expect(readTurnText(turn(x.s, x.mid, 1, '.jsonl.gz'))).toBe('nén');
    expect(fs.existsSync(turn(x.s, x.old, 1))).toBe(true);
    expect(x.claude.asked).toEqual([]);
    expect(x.t.recorded()).toEqual([['system', { kind: 'transcript_gzip', items: 1, bytes: 4 }]]);
  });

  it('F13 R9: có session đang chạy, hoặc vừa đổi trạng thái dưới 5 phút → chưa nén', async () => {
    const x = idleSetup();
    const run = x.s.add({ state: 'running', endedDaysAgo: null });
    await x.tick(NOW + DAY / 2);
    expect(gz(x)).toBe(false);
    set(x.s, run, "state = 'succeeded'");
    x.state(NOW + DAY / 2);
    await x.tick(NOW + DAY / 2 + IDLE_AFTER_MS - 1);
    expect(gz(x)).toBe(false);
    await x.tickGzip(NOW + DAY / 2 + IDLE_AFTER_MS);
    expect(gz(x)).toBe(true);
  });

  it('F13 R9: tối đa một lần mỗi 24 giờ, kể cả sau khi mở lại app', async () => {
    const x = idleSetup();
    const t0 = NOW + IDLE_AFTER_MS;
    await x.tickGzip(t0);
    const next = x.s.add({ turns: [{ file: 'sau' }] });
    const done = () => fs.existsSync(turn(x.s, next, 1, '.jsonl.gz'));
    await x.tick(t0 + IDLE_EVERY_MS - 1);
    expect(done()).toBe(false);
    // Mở lại app: mốc lấy từ event `data_cleanup` actor=system gần nhất (lần dọn của người dùng không tính).
    const items: unknown[] = [];
    x.s.e.setNow(t0 + DAY / 2);
    const idle = idleGzip(x.s.e.services, { home: x.s.home }, (i) => items.push(i));
    x.s.e.setNow(t0 + DAY / 2 + IDLE_AFTER_MS);
    await idle();
    expect(items).toEqual([]);
    await x.tickGzip(t0 + IDLE_EVERY_MS);
    expect(done()).toBe(true);
  });

  it('F13 R4b: khoá audit không ghi được → không nén; tắt engine → ngừng kiểm', async () => {
    const x = idleSetup(null);
    await x.tick(NOW + IDLE_AFTER_MS);
    expect(gz(x)).toBe(false);
    expect(x.t.errors).toEqual([]);
    expect(x.s.e.published).toEqual([]);
    x.t.jobs.close();
    expect(x.h.stopped).toBe(true);
  });
});

describe('service-audit — xuất chạy song song với dọn (T-13-11)', () => {
  it('F13 R6: tệp lượt vừa được nén thì đọc bản nén, vừa bị xoá thì bỏ qua, bản xuất không hỏng', async () => {
    const s = setup();
    const line = (text: string) => `${JSON.stringify({ ts: 1, item: { type: 'text', text } })}\n`;
    const sid = s.add({ turns: [{ file: line('một') }, { file: line('hai') }, { file: line('ba') }] });
    s.e.services.events.transact((emit) => emit({ type: 'session_state', actor: 'system', sessionId: sid, payload: { from: 'running', to: 'succeeded' } } as never));
    const file = path.join(tmp(), 'audit.jsonl');
    const job = prepareExport(s.e.services, { filter: {}, path: file, includeTranscripts: true }, { home: s.home });
    const real = fs.readFileSync.bind(fs);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((f: string, o: never) => {
      const out = real(f, o);
      if (f === turn(s, sid, 1)) {
        fs.writeFileSync(turn(s, sid, 2, '.jsonl.gz'), zlib.gzipSync(real(turn(s, sid, 2))));
        fs.rmSync(turn(s, sid, 2));
        fs.rmSync(turn(s, sid, 3));
      }
      return out;
    }) as never);
    await runExport(s.e.services, job, { jobId: 'j', signal: never.signal, progress: () => {} }, { home: s.home });
    const texts = String(real(file, 'utf8')).trimEnd().split('\n').map((l) => JSON.parse(l) as { kind: string; item?: { text: string } }).flatMap((l) => (l.item ? [l.item.text] : []));
    expect(texts).toEqual(['một', 'hai']);
  });
});

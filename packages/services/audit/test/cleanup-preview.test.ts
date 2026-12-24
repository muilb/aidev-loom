// T-13-10: `data.cleanupPreview` (F13 R9; AC-12-34 phần engine, xem trước) — chọn đúng mục theo loại, session ghim không vào
// danh sách, chỉ đọc, kho bản xem trước có hạn. Mọi file nằm trong thư mục tạm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CleanupPlan } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AuditPorts, type CleanupPorts, createCleanupPlans, PLAN_TTL_MS, PLANS_MAX, registerAuditHandlers, scanCleanup, SPLIT_CALLS_MAX,
} from '../src/index.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

let env: KernelEnv | undefined;
const dirs: string[] = [];
afterEach(() => {
  env?.close();
  env = undefined;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev dọn '));
  dirs.push(d);
  return d;
}

/** Id 26 ký tự hợp lệ cho tên tệp lượt, tăng dần theo `n`. */
const id = (prefix: string, n: number) => `01JF${prefix}${String(n).padStart(22 - prefix.length, '0')}`;

interface SessionSeed {
  state?: string;
  endedDaysAgo?: number | null;
  pinned?: boolean;
  resumable?: boolean;
  /** Lượt: `sdk` = id phiên SDK, `file` = nội dung tệp lượt. */
  turns?: { sdk?: string | null; provider?: string; file?: string; gz?: string }[];
}

function setup(home = tmp()) {
  const e = kernelEnv();
  env = e;
  e.setNow(NOW);
  e.db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h1', '{}', 0)").run();
  let n = 0;
  const add = (o: SessionSeed = {}): string => {
    n += 1;
    const sid = id('S', n);
    const run = id('R', n);
    const ended = o.endedDaysAgo === undefined ? 10 : o.endedDaysAgo;
    e.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, resumable, pinned, created_at, updated_at, ended_at)
      VALUES (?, ?, 'h1', 't', '{}', ?, ?, ?, 0, 0, ?)`).run(sid, n, o.state ?? 'succeeded', o.resumable ? 1 : 0, o.pinned ? 1 : 0, ended === null ? null : NOW - ended * DAY);
    e.db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state) VALUES (?, ?, 'a', 1, 1, 'passed')").run(run, sid);
    (o.turns ?? []).forEach((t, i) => {
      e.db.prepare('INSERT INTO agent_turns (id, step_run_id, provider, sdk_session_id) VALUES (?, ?, ?, ?)').run(id('T', n * 1000 + i), run, t.provider ?? 'claude', t.sdk ?? null);
      const dir = path.join(home, 'sessions', sid, 'transcript');
      fs.mkdirSync(dir, { recursive: true });
      if (t.file !== undefined) fs.writeFileSync(path.join(dir, `${run}-${i + 1}.jsonl`), t.file);
      if (t.gz !== undefined) fs.writeFileSync(path.join(dir, `${run}-${i + 1}.jsonl.gz`), t.gz);
    });
    return sid;
  };
  const retention = (days: number, enabled = true) =>
    e.db.prepare("INSERT INTO settings (key, value_json) VALUES ('retention', ?)").run(JSON.stringify({ purgeTranscripts: { enabled, days } }));
  return { e, home, add, retention };
}

/** Provider giả: id → số byte trên đĩa; ghi lại mọi danh sách được hỏi, xoá thì lỗi (bản xem trước không được xoá). */
function sessionFiles(sizes: Record<string, number>) {
  const asked: (readonly string[])[] = [];
  return {
    asked,
    sessionFilesSize: (ids: readonly string[]) => {
      asked.push(ids);
      return Promise.resolve({ bytes: ids.reduce((sum, i) => sum + (sizes[i] ?? 0), 0) });
    },
    deleteSessionFiles: () => Promise.reject(new Error('xem trước không được xoá')),
  };
}

const providers = (map: Record<string, ReturnType<typeof sessionFiles>>): NonNullable<CleanupPorts['providers']> => ({ get: (k) => map[k] });
const kind = (p: Pick<CleanupPlan, 'kinds'>, k: string) => p.kinds.find((x) => x.kind === k);

/** Ảnh chụp cây thư mục: đường dẫn → nội dung. */
function tree(dir: string): Record<string, string> {
  return Object.fromEntries(
    fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
      .map((d) => path.join(d.parentPath, d.name)).sort().map((f) => [f, fs.readFileSync(f, 'utf8')]),
  );
}

describe('service-audit — data.cleanupPreview (T-13-10)', () => {
  it('AC-12-34: trả số mục, dung lượng đủ ba loại, planId và hạn; không đổi file, DB, không ghi event', async () => {
    const s = setup();
    const claude = sessionFiles({ a: 100, b: 50 });
    s.add({ turns: [{ sdk: 'a', file: '12345' }, { sdk: 'b', file: '123' }] });
    const ports: AuditPorts = { home: s.home, providers: providers({ claude }) };
    registerAuditHandlers(s.e.router, ports);
    const before = tree(s.home);
    const plan = await s.e.call('data.cleanupPreview', {});
    expect(plan).toEqual({
      planId: expect.any(String), expiresAt: NOW + PLAN_TTL_MS,
      kinds: [{ kind: 'transcript_gzip', items: 2, bytes: 8 }, { kind: 'transcript_purge', items: 0, bytes: 0 }, { kind: 'sdk_session', items: 2, bytes: 150 }],
    });
    expect(tree(s.home)).toEqual(before);
    expect(s.e.events).toEqual([]);
    expect(s.e.published).toEqual([]);
  });

  it('AC-12-34: session đã ghim không nằm trong danh sách của loại nào', async () => {
    const s = setup();
    s.retention(30);
    s.add({ pinned: true, endedDaysAgo: 100, turns: [{ sdk: 'ghim', file: 'x' }] });
    s.add({ pinned: true, endedDaysAgo: 10, turns: [{ sdk: 'ghim2', file: 'x' }] });
    const claude = sessionFiles({ ghim: 1, ghim2: 1 });
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude }) });
    expect(r.items).toEqual({ transcripts: [], sdkSessions: [] });
    expect(claude.asked).toEqual([]);
  });

  it('F13 R9: chỉ nén transcript của session đã kết thúc quá 7 ngày, bỏ tệp đã nén', async () => {
    const s = setup();
    const old = s.add({ endedDaysAgo: 7.01, turns: [{ file: 'aa' }, { gz: 'z' }] });
    s.add({ endedDaysAgo: 7, turns: [{ file: 'đúng 7 ngày' }] });
    s.add({ state: 'running', endedDaysAgo: null, turns: [{ file: 'x' }] });
    s.add({ state: 'paused', endedDaysAgo: 30, resumable: true, turns: [{ file: 'x' }] });
    const failed = s.add({ state: 'failed', resumable: true, turns: [{ file: 'bbb' }] });
    const cancelled = s.add({ state: 'cancelled', turns: [{ file: 'c' }] });
    s.add({}); // không có thư mục transcript
    // Mục mang tên tệp lượt nhưng không phải file thường (thư mục, liên kết) → không đụng.
    fs.mkdirSync(path.join(s.home, 'sessions', old, 'transcript', `${id('R', 1)}-9.jsonl`));
    const r = await scanCleanup(s.e.services, { home: s.home });
    expect(r.items.transcripts.map((t) => [t.kind, t.sessionId, t.turn, t.bytes])).toEqual([
      ['transcript_gzip', old, 1, 2], ['transcript_gzip', failed, 1, 3], ['transcript_gzip', cancelled, 1, 1],
    ]);
  });

  it('F13 R9: bật xoá thân transcript → quá N ngày vào transcript_purge (cả tệp đã nén, nén dở tính cả hai tệp), không tính vào transcript_gzip', async () => {
    const s = setup();
    s.retention(30);
    const old = s.add({ endedDaysAgo: 31, turns: [{ file: 'aa' }, { gz: 'zzz' }, { file: 'dddd', gz: 'z' }] });
    const mid = s.add({ endedDaysAgo: 30, turns: [{ file: 'b' }, { gz: 'z' }] });
    const r = await scanCleanup(s.e.services, { home: s.home });
    expect(r.items.transcripts.map((t) => [t.kind, t.sessionId, t.turn, t.bytes])).toEqual([
      ['transcript_purge', old, 1, 2], ['transcript_purge', old, 2, 3], ['transcript_purge', old, 3, 5], ['transcript_gzip', mid, 1, 1],
    ]);
    expect(kind(r, 'transcript_purge')).toEqual({ kind: 'transcript_purge', items: 3, bytes: 10 });
  });

  it('F13 R9: tuỳ chọn xoá thân transcript đang tắt → không có mục transcript_purge dù session rất cũ', async () => {
    const s = setup();
    s.retention(30, false);
    s.add({ endedDaysAgo: 4000, turns: [{ file: 'a' }, { gz: 'z' }] });
    const r = await scanCleanup(s.e.services, { home: s.home });
    expect(r.items.transcripts.map((t) => t.kind)).toEqual(['transcript_gzip']);
  });

  it('F13 R9: phiên SDK chỉ của session kết thúc, không chạy tiếp được; session khác còn cần thì giữ; hỏi đúng provider', async () => {
    const s = setup();
    const done = s.add({ endedDaysAgo: 0, turns: [{ sdk: 'xong' }, { sdk: 'xong' }, { sdk: null }] });
    s.add({ state: 'failed', resumable: true, turns: [{ sdk: 'chạy tiếp được' }] });
    s.add({ state: 'paused', endedDaysAgo: null, resumable: true, turns: [{ sdk: 'dừng' }] });
    s.add({ state: 'waiting', endedDaysAgo: null, turns: [{ sdk: 'chat đang mở' }] });
    s.add({ turns: [{ sdk: 'chung' }] });
    s.add({ state: 'running', endedDaysAgo: null, turns: [{ sdk: 'chung' }] });
    const failed = s.add({ state: 'failed', turns: [{ sdk: 'hỏng' }, { sdk: 'xong', provider: 'codex' }, { sdk: 'z', provider: 'đã gỡ' }] });
    const claude = sessionFiles({ xong: 5, 'chạy tiếp được': 5, dừng: 5, 'chat đang mở': 5, chung: 5, hỏng: 7, 'của dev': 999 });
    const codex = sessionFiles({ xong: 11 });
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude, codex }) });
    expect(r.items.sdkSessions).toEqual([
      { provider: 'claude', sdkSessionId: 'xong', sessionIds: [done] },
      { provider: 'claude', sdkSessionId: 'hỏng', sessionIds: [failed] },
      { provider: 'codex', sdkSessionId: 'xong', sessionIds: [failed] },
    ]);
    expect(kind(r, 'sdk_session')).toEqual({ kind: 'sdk_session', items: 3, bytes: 23 });
    // Không bao giờ hỏi (nên không bao giờ xoá) id ngoài `agent_turns` hay id còn dùng.
    expect([...new Set(claude.asked.flat())].sort()).toEqual(['hỏng', 'xong'].sort());
  });

  it('F13 R9: phiên không còn file (persistSession: false, đã dọn) không tính là mục', async () => {
    const s = setup();
    const ids = Array.from({ length: 40 }, (_, i) => `p${i}`);
    s.add({ turns: ids.map((sdk) => ({ sdk })) });
    const claude = sessionFiles({ p3: 10, p20: 1, p39: 4 });
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude }) });
    expect(r.items.sdkSessions.map((x) => x.sdkSessionId).sort()).toEqual(['p20', 'p3', 'p39']);
    expect(kind(r, 'sdk_session')).toEqual({ kind: 'sdk_session', items: 3, bytes: 15 });
    const none = sessionFiles({});
    expect(kind(await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude: none }) }), 'sdk_session')).toEqual({ kind: 'sdk_session', items: 0, bytes: 0 });
    expect(none.asked).toHaveLength(1);
  });

  it('F13 R9: rất nhiều phiên còn file → số lần hỏi provider có trần, dung lượng vẫn đúng, không sót phiên nào', async () => {
    const s = setup();
    const ids = Array.from({ length: 900 }, (_, i) => `n${i}`);
    s.add({ turns: ids.map((sdk) => ({ sdk })) });
    const claude = sessionFiles(Object.fromEntries(ids.map((i) => [i, 2])));
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude }) });
    expect(kind(r, 'sdk_session')).toEqual({ kind: 'sdk_session', items: 900, bytes: 1800 });
    expect(claude.asked.length).toBe(SPLIT_CALLS_MAX + 2); // 2 = hai trang 500
    expect(Math.max(...claude.asked.map((a) => a.length))).toBeLessThanOrEqual(500); // INV-11
  });

  it('INV-11: quét quá một trang (500) session và lượt, không sót, không trùng', async () => {
    const s = setup();
    s.e.db.exec('BEGIN');
    for (let i = 0; i < 503; i++) s.add({ turns: i % 100 === 0 || i > 498 ? [{ sdk: `u${i}`, file: 'x' }] : [{ sdk: `u${i}` }] });
    s.e.db.exec('COMMIT');
    const claude = sessionFiles({ u0: 1, u499: 1, u500: 1, u502: 1 });
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude }) });
    expect(kind(r, 'transcript_gzip')).toEqual({ kind: 'transcript_gzip', items: 9, bytes: 9 });
    expect(r.items.sdkSessions.map((x) => x.sdkSessionId).sort()).toEqual(['u0', 'u499', 'u500', 'u502']);
  });

  it('F13 R9: một provider lỗi / một thư mục transcript không đọc được → báo onError, phần còn lại vẫn có', async () => {
    const s = setup();
    const bad = s.add({});
    fs.mkdirSync(path.join(s.home, 'sessions', bad), { recursive: true });
    fs.writeFileSync(path.join(s.home, 'sessions', bad, 'transcript'), 'không phải thư mục');
    s.add({ turns: [{ sdk: 'a', file: 'x' }, { sdk: 'b', provider: 'codex' }] });
    const claude = { ...sessionFiles({}), sessionFilesSize: () => Promise.reject(new Error('hỏng')) };
    const errors: unknown[] = [];
    const r = await scanCleanup(s.e.services, { home: s.home, providers: providers({ claude, codex: sessionFiles({ b: 3 }) }), onError: (err) => errors.push(err) });
    expect(errors).toHaveLength(2);
    expect(r.kinds.map((k) => k.items)).toEqual([1, 0, 1]);
  });

  it('F13 R9: engine chưa biết <AIDEV_HOME> → unsupported not_configured', async () => {
    const s = setup();
    registerAuditHandlers(s.e.router, {});
    expect(await s.e.callError('data.cleanupPreview', {})).toMatchObject({ code: 'unsupported', reason: 'not_configured' });
  });
});

describe('service-audit — kho bản xem trước (T-13-10, dùng cho T-13-11)', () => {
  const expired = expect.objectContaining({ error: expect.objectContaining({ code: 'conflict', reason: 'plan_expired' }) });

  it('AC-12-34: planId trả đúng các mục đã xem trước, dùng một lần; sai id → conflict plan_expired', async () => {
    const s = setup();
    const sid = s.add({ turns: [{ file: 'x' }] });
    const plans = createCleanupPlans(s.e.services, { home: s.home });
    const { planId } = await plans.preview();
    s.add({ turns: [{ file: 'mới, không có trong bản xem trước' }] });
    expect(() => plans.take(id('X', 1))).toThrow(expired);
    expect(plans.take(planId).transcripts.map((t) => t.sessionId)).toEqual([sid]);
    expect(() => plans.take(planId)).toThrow(expired);
  });

  it('F13 R9: hết hạn đúng ở expiresAt; giữ tối đa PLANS_MAX bản, bỏ bản cũ nhất', async () => {
    const s = setup();
    const plans = createCleanupPlans(s.e.services, { home: s.home });
    const a = await plans.preview();
    const b = await plans.preview();
    s.e.setNow(a.expiresAt - 1);
    expect(plans.take(a.planId)).toEqual({ transcripts: [], sdkSessions: [] });
    s.e.setNow(b.expiresAt);
    expect(() => plans.take(b.planId)).toThrow(expired);
    const ids: string[] = [];
    for (let i = 0; i <= PLANS_MAX; i++) ids.push((await plans.preview()).planId);
    expect(() => plans.take(ids[0] ?? '')).toThrow(expired);
    for (const p of ids.slice(1)) expect(plans.take(p)).toBeDefined();
  });
});

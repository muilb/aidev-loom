// `project.diskUsage` (F12 R3d, T-12-32): trả ngay, đo nền có trần, không theo symlink / junction, không ra ngoài thư
// mục worktree / cache. Thư mục thật trên đĩa, DB trong bộ nhớ (không cần git).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiOutput, AuditKeyring } from '@aidev/contracts';
import { dirUsage } from '@aidev/adapter-git';
import { afterEach, describe, expect, it } from 'vitest';
import { createDiskUsage, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const PID = '01JF0000000000000000000P01';
const NOW = 1_800_000_000_000;
const MIN = 60_000;
type Usage = ApiOutput<'project.diskUsage'>;
type Reply = { ok: boolean; output?: Usage; error?: { code: string; reason?: string } };

const engines: Engine[] = [];
const dirs: string[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.close());
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 });
});

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 120));
}

/** Liên kết thư mục: junction trên Windows (không cần quyền admin), symlink nơi khác. */
const linkDir = (target: string, at: string) => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');

function setup() {
  const home = tempHome('aidev dung lượng ');
  dirs.push(home);
  let now = NOW;
  const engine = startEngine({ aidevHome: home, keyring: RING, dbFile: ':memory:', now: () => now, workflowsDir: null });
  engines.push(engine);
  const db = engine.services.db;
  db.prepare('INSERT INTO projects (id, name, path, created_at, settings_json) VALUES (?, ?, ?, 1, NULL)').run(PID, 'p', path.join(home, 'repo'));
  db.prepare('INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, ?)').run('h', '{}', 1);
  let n = 0;
  const addSession = (wt: string, projectId = PID) => {
    n += 1;
    const info = { path: wt, branch: `aidev/dev/${n}-a`, baseSha: 'a'.repeat(40), baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false };
    db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at, ended_at, workspace_json)
        VALUES (?, ?, ?, 'h', 't', '{}', 'succeeded', 1, 1, 1, ?)`).run(`01JF000000000000000000S${String(n).padStart(3, '0')}`, n, projectId, JSON.stringify(info));
  };
  let seq = 0;
  const call = async (input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'query', name: 'project.diskUsage', input } as never)) as Reply;
  return { home, engine, addSession, call, setNow: (v: number) => (now = v) };
}

/** Hai worktree (nhiều file, thư mục lồng), một worktree đã mất, cache dùng chung; ngoài cùng một thư mục lớn bị trỏ tới. */
function tree(home: string) {
  const wt1 = path.join(home, 'worktrees', 'S1');
  const wt2 = path.join(home, 'worktrees', 'S2');
  for (let i = 0; i < 30; i++) write(path.join(wt1, 'src', `d${i % 3}`, `f${i}.txt`), 100);
  write(path.join(wt2, 'a.bin'), 5000);
  write(path.join(home, 'cache', PID, 'npm', 'x.tgz'), 700);
  write(path.join(home, 'cache', 'khac', 'npm', 'y.tgz'), 9999); // cache của project khác: không tính
  const outside = path.join(home, 'ngoai');
  write(path.join(outside, 'big.bin'), 50_000);
  return { wt1, wt2, gone: path.join(home, 'worktrees', 'S3'), outside };
}

describe('project.diskUsage (F12 R3d, T-12-32)', () => {
  it('lần đầu trả ngay `measuring` chưa có số; đo xong → số worktree (chỉ thư mục còn) và cache của đúng project', async () => {
    const s = setup();
    const t = tree(s.home);
    for (const wt of [t.wt1, t.wt2, t.gone, t.wt1]) s.addSession(wt); // trùng đường dẫn → đếm một lần
    const first = await s.call({ projectId: PID });
    expect(first).toMatchObject({ ok: true, output: { state: 'measuring', measuredAt: null, worktrees: null, cache: null } });
    await waitReady(s.call);
    const out = (await s.call({ projectId: PID })).output;
    expect(out).toEqual({
      state: 'ready',
      measuredAt: NOW,
      worktrees: { bytes: 30 * 100 + 5000, files: 31, complete: true, count: 2 },
      cache: { bytes: 700, files: 1, complete: true },
    });
  });

  it('không theo symlink / junction: liên kết trong worktree hay cache trỏ ra ngoài không được cộng; gốc là liên kết thì bỏ', async () => {
    const s = setup();
    const t = tree(s.home);
    linkDir(t.outside, path.join(t.wt1, 'link'));
    linkDir(t.outside, path.join(s.home, 'cache', PID, 'link'));
    const wtLink = path.join(s.home, 'worktrees', 'S4');
    linkDir(t.outside, wtLink);
    for (const wt of [t.wt1, wtLink]) s.addSession(wt);
    await s.call({ projectId: PID });
    const out = await waitReady(s.call);
    expect(out.worktrees).toEqual({ bytes: 3000, files: 30, complete: false, count: 1 });
    expect(out.cache).toEqual({ bytes: 700, files: 1, complete: true });
  });

  it('chưa có thư mục cache → 0; project khác / đã gỡ → not_found', async () => {
    const s = setup();
    await s.call({ projectId: PID });
    expect(await waitReady(s.call)).toMatchObject({ worktrees: { bytes: 0, count: 0, complete: true }, cache: { bytes: 0, files: 0, complete: true } });
    expect(await s.call({ projectId: '01JF0000000000000000000P99' })).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
    s.engine.services.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify({ removedAt: 5 }), PID);
    expect(await s.call({ projectId: PID })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('số còn mới thì không đo lại; quá 5 phút hoặc `refresh` → `measuring` kèm số cũ', async () => {
    const s = setup();
    const t = tree(s.home);
    s.addSession(t.wt2);
    await s.call({ projectId: PID });
    await waitReady(s.call);
    s.setNow(NOW + 4 * MIN);
    expect((await s.call({ projectId: PID })).output).toMatchObject({ state: 'ready', measuredAt: NOW });
    write(path.join(t.wt2, 'b.bin'), 1000);
    const again = (await s.call({ projectId: PID, refresh: true })).output;
    expect(again).toMatchObject({ state: 'measuring', measuredAt: NOW, worktrees: { bytes: 5000 } });
    expect(await waitReady(s.call)).toMatchObject({ measuredAt: NOW + 4 * MIN, worktrees: { bytes: 6000 } });
    s.setNow(NOW + 10 * MIN);
    expect((await s.call({ projectId: PID })).output).toMatchObject({ state: 'measuring', worktrees: { bytes: 6000 } });
  });
});

describe('createDiskUsage: trần đo (repo lớn)', () => {
  it('query trả đồng bộ, không chờ đo', () => {
    const s = setup();
    s.addSession(tree(s.home).wt1);
    const usage = createDiskUsage({ services: s.engine.services, home: s.home });
    const r = usage.query(PID);
    expect(r).not.toBeInstanceOf(Promise);
    expect(r.state).toBe('measuring');
    return usage.settled(PID);
  });

  it('trần số mục chung cho cả lượt: dừng sớm, `complete: false`, bytes là số tối thiểu', async () => {
    const s = setup();
    const t = tree(s.home);
    s.addSession(t.wt1);
    const usage = createDiskUsage({ services: s.engine.services, home: s.home, limits: { maxEntries: 10 } });
    usage.query(PID);
    await usage.settled(PID);
    const r = usage.query(PID);
    expect(r.state).toBe('ready');
    expect(r.worktrees?.complete).toBe(false);
    expect(r.worktrees?.bytes).toBeLessThan(3000);
    expect(r.cache).toMatchObject({ complete: false, bytes: 0 }); // trần đã hết ở worktree
  });

  it('trần thời gian: quá mốc → dừng, `complete: false`', async () => {
    const s = setup();
    s.addSession(tree(s.home).wt1);
    let t = 0;
    const usage = createDiskUsage({ services: s.engine.services, home: s.home, limits: { maxMs: 5 }, clock: () => (t += 1) });
    usage.query(PID);
    await usage.settled(PID);
    expect(usage.query(PID)).toMatchObject({ worktrees: { complete: false }, cache: { complete: false } });
  });

  it('close() huỷ lượt đang chạy và không bắt đầu lượt mới', async () => {
    const s = setup();
    s.addSession(tree(s.home).wt1);
    const usage = createDiskUsage({ services: s.engine.services, home: s.home });
    usage.query(PID);
    usage.close();
    await usage.settled(PID);
    expect(usage.query(PID, true)).toMatchObject({ state: 'ready', worktrees: { complete: false } });
  });
});

describe('createDiskUsage: lượt đo lỗi không thành vòng đo lại', () => {
  /** Bộ đo với hàm đo giả: `fail` bật thì ném; đếm số lần gọi. */
  function failing() {
    const s = setup();
    s.addSession(tree(s.home).wt2);
    const ctl = { fail: true, calls: 0 };
    const usage = createDiskUsage({
      services: s.engine.services,
      home: s.home,
      onError: () => {},
      measureDir: async (dir, opts) => {
        ctl.calls += 1;
        if (ctl.fail) throw new Error('EIO giả');
        return dirUsage(dir, opts);
      },
    });
    const settle = async (r = false) => {
      usage.query(PID, r);
      await usage.settled(PID);
      return usage.query(PID);
    };
    return { s, ctl, usage, settle };
  }

  it('chưa có số, đo lỗi → `failed`; hỏi lại ngay vẫn `failed`, không đo thêm', async () => {
    const { ctl, usage, settle } = failing();
    expect(await settle()).toEqual({ state: 'failed', measuredAt: null, worktrees: null, cache: null });
    const calls = ctl.calls;
    for (let i = 0; i < 5; i++) expect(usage.query(PID).state).toBe('failed');
    expect(ctl.calls).toBe(calls);
  });

  it('`refresh` đo lại ngay; lỗi hết hạn (`freshMs`) → tự đo lại', async () => {
    const { s, ctl, usage, settle } = failing();
    await settle();
    const calls = ctl.calls;
    expect(usage.query(PID, true).state).toBe('measuring');
    await usage.settled(PID);
    expect(ctl.calls).toBeGreaterThan(calls);
    s.setNow(NOW + 4 * MIN);
    const before = ctl.calls;
    expect(usage.query(PID).state).toBe('failed');
    expect(ctl.calls).toBe(before);
    ctl.fail = false;
    s.setNow(NOW + 5 * MIN);
    expect(usage.query(PID).state).toBe('measuring');
    await usage.settled(PID);
    expect(usage.query(PID)).toMatchObject({ state: 'ready', measuredAt: NOW + 5 * MIN, worktrees: { bytes: 5000 } });
  });

  it('có số cũ rồi lần đo sau lỗi → `failed` kèm số cũ, không đo lại tới khi lỗi hết hạn', async () => {
    const { s, ctl, usage, settle } = failing();
    ctl.fail = false;
    expect(await settle()).toMatchObject({ state: 'ready', measuredAt: NOW });
    ctl.fail = true;
    s.setNow(NOW + 6 * MIN);
    expect(await settle()).toMatchObject({ state: 'failed', measuredAt: NOW, worktrees: { bytes: 5000 } });
    const calls = ctl.calls;
    s.setNow(NOW + 10 * MIN);
    expect(usage.query(PID).state).toBe('failed');
    expect(ctl.calls).toBe(calls);
  });
});

async function waitReady(call: (i: unknown) => Promise<Reply>): Promise<Usage> {
  for (let i = 0; i < 200; i++) {
    const r = await call({ projectId: PID });
    if (r.output && r.output.state !== 'measuring') return r.output;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('đo không xong');
}

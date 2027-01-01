// Dọn dẹp (T-10-13, F10 R9, AC-10-19): chọn worktree / branch remote theo R9, chỉ namespace của dev, sha mong đợi khi xoá.
// Cổng git giả; adapter thật (remote bare, `--force-with-lease`) test ở adapters/git và engine-host.
import path from 'node:path';
import type { RemoteBranch, RemoteBranchDeleteResult } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { type CleanupPort, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const B = path.resolve('D:/repos/khac');
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;
const SHA1 = '1'.repeat(40);
const SHA2 = '2'.repeat(40);
const sid = (n: number) => `01JF00000000000000000000${String(n).padStart(2, '0')}`;

function fakeCleanup() {
  const state = {
    user: 'dev' as string | null,
    missing: new Set<string>(),
    dirty: new Set<string>(),
    remote: [] as RemoteBranch[],
    halves: [] as { sessionId: string; path: string; branch: string; startedAt: number }[],
    foreign: new Map<string, string>(),
    beforeRemoveHalf: () => {},
    calls: [] as string[],
    deleteReqs: [] as { branches: readonly string[]; expectedShas: Readonly<Record<string, string>> }[],
  };
  const port: CleanupPort = {
    namespace: async ({ configured }) => configured ?? state.user,
    worktreeSize: async (p) => (state.missing.has(p) ? { exists: false, sizeBytes: null } : { exists: true, sizeBytes: 42 }),
    async removeWorktree({ path: p }) {
      state.calls.push(`remove ${p}`);
      if (state.dirty.has(p)) throw Object.assign(new Error('còn thay đổi'), { reason: 'dirty_tree' });
    },
    listHalfWorktrees: async () => state.halves,
    async removeHalfWorktree({ path: p, idle }) {
      state.beforeRemoveHalf();
      if (!idle()) return { state: 'busy' };
      const name = state.foreign.get(p);
      if (name !== undefined) return { state: 'foreign', foreign: { reason: 'file', path: name } };
      state.calls.push(`half ${p}`);
      return { state: 'removed' };
    },
    listRemoteBranches: async ({ user }) => state.remote.filter((b) => b.branch.startsWith(`aidev/${user}/`)),
    async deleteRemoteBranches({ branches, expectedShas }): Promise<RemoteBranchDeleteResult> {
      state.deleteReqs.push({ branches, expectedShas });
      return { deleted: [...branches], failed: [] };
    },
  };
  return { state, port };
}

async function setup(withCleanup = true) {
  env = kernelEnv();
  env.db.exec('ALTER TABLE sessions ADD COLUMN workspace_json TEXT');
  const repo = fakeRepo();
  repo.add(A);
  repo.add(B);
  const c = fakeCleanup();
  registerProjectHandlers(env.router, withCleanup ? { repo, cleanup: c.port } : { repo });
  const project = (await env.call('project.register', { path: A })).project;
  env.setNow(NOW);
  return { project, ...c };
}

/** Session có worktree; `endedDaysAgo` null = chưa kết thúc. */
function addSession(n: number, projectId: string, branch: string, endedDaysAgo: number | null, o: { resumable?: boolean } = {}) {
  env.db.prepare('INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, ?)').run('h', '{}', 1);
  const ws = {
    path: path.join('D:/aidev/worktrees', sid(n)), branch, baseSha: SHA1, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false,
  };
  env.db
    .prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, resumable, created_at, updated_at, ended_at, workspace_json)
      VALUES (?, ?, ?, 'h', 't', '{}', ?, ?, 1, 1, ?, ?)`)
    .run(sid(n), n, projectId, endedDaysAgo === null ? 'running' : 'failed', o.resumable ? 1 : 0, endedDaysAgo === null ? null : NOW - endedDaysAgo * DAY, JSON.stringify(ws));
  return ws.path;
}

describe('service-project — project.cleanupWorktrees (F10 R9)', () => {
  it('chỉ worktree của session đã kết thúc quá N ngày, còn trên đĩa, không resumable; dryRun chỉ liệt kê; gỡ lỗi ghi vào mục', async () => {
    const t = await setup();
    const old = addSession(1, t.project.id, 'aidev/dev/1-a', 40);
    const dirty = addSession(2, t.project.id, 'aidev/dev/2-b', 31);
    addSession(3, t.project.id, 'aidev/dev/3-c', 10); // chưa đủ N ngày
    addSession(4, t.project.id, 'aidev/dev/4-d', null); // đang chạy
    addSession(5, t.project.id, 'aidev/dev/5-e', 50, { resumable: true }); // tiếp tục được
    t.state.missing.add(addSession(6, t.project.id, 'aidev/dev/6-f', 60)); // thư mục đã mất
    t.state.dirty.add(dirty);

    const dry = await env.call('project.cleanupWorktrees', { projectId: t.project.id, olderThanDays: 30, dryRun: true });
    expect(dry.items.map((i) => [i.sessionId, i.branch, i.sizeBytes, i.removed])).toEqual([
      [sid(1), 'aidev/dev/1-a', 42, false],
      [sid(2), 'aidev/dev/2-b', 42, false],
    ]);
    expect(dry.truncated).toBe(false);
    expect(t.state.calls).toEqual([]);

    const run = await env.call('project.cleanupWorktrees', { projectId: t.project.id, olderThanDays: 30, dryRun: false });
    expect(run.items.map((i) => [i.path, i.removed, i.error])).toEqual([
      [old, true, undefined],
      [dirty, false, 'dirty_tree: còn thay đổi'],
    ]);
    expect(t.state.calls).toEqual([`remove ${old}`, `remove ${dirty}`]);
  });

  it('T-10-44: thư mục tạo dở của session đã kết thúc hoặc không còn trong dữ liệu → liệt kê không cần đủ N ngày, ghi rõ `unfinished`; gỡ theo phép kiểm riêng', async () => {
    const t = await setup();
    const half = (n: number, at = path.join('D:/aidev/worktrees', sid(n))) => (t.state.halves.push({ sessionId: sid(n), path: at, branch: `aidev/dev/${n}-a`, startedAt: NOW - 5 }), at);
    const recent = half(1, addSession(1, t.project.id, 'aidev/dev/1-a', 1, { resumable: true }));
    const both = half(2, addSession(2, t.project.id, 'aidev/dev/2-a', 40)); // đủ N ngày: chỉ một dòng
    half(3, addSession(3, t.project.id, 'aidev/dev/3-a', null)); // đang chạy
    const gone = half(4);
    const other = (await env.call('project.register', { path: B })).project;
    half(5, addSession(5, other.id, 'aidev/dev/5-a', 40)); // của project khác
    const wiped = half(6);
    t.state.missing.add(wiped); // thư mục đã xoá, git còn branch
    const list = async (dryRun: boolean) => (await env.call('project.cleanupWorktrees', { projectId: t.project.id, olderThanDays: 30, dryRun })).items;

    expect((await list(true)).map((i) => [i.path, i.unfinished, i.endedAt])).toEqual([
      [recent, 'session_ended', NOW - DAY], [both, 'session_ended', NOW - 40 * DAY], [gone, 'session_gone', NOW - 5], [wiped, 'session_gone', NOW - 5],
    ]);
    expect(t.state.calls).toEqual([]);

    t.state.foreign.set(both, 'ghi chú.md');
    // Session 1 được chạy lại ngay sau khi liệt kê.
    t.state.beforeRemoveHalf = () => env.db.prepare('UPDATE sessions SET ended_at = NULL WHERE id = ?').run(sid(1));
    expect((await list(false)).map((i) => [i.path, i.removed, i.error, i.foreign])).toEqual([
      [recent, false, 'session_active', undefined], [both, false, undefined, { reason: 'file', path: 'ghi chú.md' }], [gone, true, undefined, undefined], [wiped, true, undefined, undefined],
    ]);
    expect(t.state.calls).toEqual([`half ${gone}`, `half ${wiped}`]);
  });

  it('T-10-44: gửi kèm danh sách đã xem → chỉ gỡ đúng các mục đó; mục đã đổi hoặc không còn thì báo, không gỡ', async () => {
    const t = await setup();
    const a = addSession(1, t.project.id, 'aidev/dev/1-a', 40);
    addSession(2, t.project.id, 'aidev/dev/2-a', 40);
    const c = addSession(3, t.project.id, 'aidev/dev/3-a', 40);
    const run = (dryRun: boolean, expected?: object[]) =>
      env.call('project.cleanupWorktrees', { projectId: t.project.id, olderThanDays: 30, dryRun, ...(expected && { expected }) } as never) as Promise<{ items: { sessionId: string; path: string; branch: string; endedAt: number; removed: boolean; changed?: true }[] }>;
    const seen = (await run(true)).items.map(({ sessionId, path: p, branch, endedAt }) => ({ sessionId, path: p, branch, endedAt }));
    expect(seen).toHaveLength(3);
    addSession(4, t.project.id, 'aidev/dev/4-a', 40); // đủ điều kiện sau lúc xem
    env.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ?').run(NOW - 35 * DAY, sid(2)); // chạy lại rồi kết thúc
    t.state.missing.add(c); // người dùng tự xoá thư mục
    expect((await run(false, seen)).items.map((i) => [i.sessionId, i.removed, i.changed])).toEqual([[sid(1), true, undefined], [sid(2), false, true], [sid(3), false, true]]);
    expect(t.state.calls).toEqual([`remove ${a}`]);
    expect((await run(false, [])).items).toEqual([]);
  });

  it('chưa nối cổng dọn dẹp → unsupported; project không có → not_found', async () => {
    const t = await setup(false);
    expect(await env.callError('project.cleanupWorktrees', { projectId: t.project.id, olderThanDays: 1, dryRun: true })).toMatchObject({
      code: 'unsupported', reason: 'not_configured',
    });
    expect(await env.callError('project.remoteBranches', { projectId: t.project.id })).toMatchObject({ code: 'unsupported' });
    env.close();
    const u = await setup();
    expect((await env.callError('project.remoteBranches', { projectId: sid(99) })).code).toBe('not_found');
    expect(u.state.calls).toEqual([]);
  });
});

describe('service-project — branch trên remote (F10 R9, AC-10-19)', () => {
  const remote = (branch: string, pr: RemoteBranch['pr'], sha = SHA1): RemoteBranch => ({ branch, sha, pr });

  async function seeded() {
    const t = await setup();
    t.state.remote = [
      remote('aidev/dev/1-merged', 'merged'),
      remote('aidev/dev/2-closed', 'closed'),
      remote('aidev/dev/3-none-old', 'none'),
      remote('aidev/dev/4-none-new', 'none'),
      remote('aidev/dev/5-open', 'open'),
      remote('aidev/dev/6-unknown', 'unknown'),
      remote('aidev/dev/7-none-nosession', 'none'),
      remote('aidev/dev/8-merged-running', 'merged'),
      remote('aidev/other/1-x', 'merged'),
    ];
    addSession(3, t.project.id, 'aidev/dev/3-none-old', 40);
    addSession(4, t.project.id, 'aidev/dev/4-none-new', 5);
    addSession(8, t.project.id, 'aidev/dev/8-merged-running', null);
    return t;
  }

  it('AC-10-19: chỉ liệt kê branch của chính dev được chọn theo R9 (PR merged / closed, hoặc không PR + session kết thúc quá N ngày)', async () => {
    const t = await seeded();
    const out = await env.call('project.remoteBranches', { projectId: t.project.id });
    expect(out.user).toBe('dev');
    expect(out.items.map((i) => [i.branch, i.pr, i.sessionId])).toEqual([
      ['aidev/dev/1-merged', 'merged', null],
      ['aidev/dev/2-closed', 'closed', null],
      ['aidev/dev/3-none-old', 'none', sid(3)],
    ]);
    expect(out.items[2]?.sessionEndedAt).toBe(NOW - 40 * DAY);
    // N nhỏ hơn (qua router) → branch không PR của session kết thúc 5 ngày trước cũng được chọn; N lớn hơn → bỏ cả 3.
    const n3 = await env.call('project.remoteBranches', { projectId: t.project.id, olderThanDays: 3 });
    expect(n3.items.map((i) => i.branch)).toEqual(['aidev/dev/1-merged', 'aidev/dev/2-closed', 'aidev/dev/3-none-old', 'aidev/dev/4-none-new']);
    const n60 = await env.call('project.remoteBranches', { projectId: t.project.id, olderThanDays: 60 });
    expect(n60.items.map((i) => i.branch)).toEqual(['aidev/dev/1-merged', 'aidev/dev/2-closed']);
    expect((await env.callError('project.remoteBranches', { projectId: t.project.id, olderThanDays: 0 })).code).toBe('invalid_input');
    // Không xác định được namespace → từ chối, không đọc remote.
    t.state.user = null;
    expect(await env.callError('project.remoteBranches', { projectId: t.project.id })).toMatchObject({ reason: 'namespace_missing' });
  });

  it('T-10-75, AC-10-19: branch bài học chỉ vào danh sách khi PR đã gộp; PR mở, đã đóng, không có PR, không đọc được thì không, và không xoá được', async () => {
    const t = await setup();
    const states = ['merged', 'open', 'closed', 'none', 'unknown'] as const;
    t.state.remote = [...states.map((pr, i) => remote(`aidev/dev/memory-${i + 1}`, pr)), remote('aidev/dev/memory-abc', 'merged'), remote('aidev/dev/memory-1-x', 'merged'), remote('aidev/other/memory-1', 'merged')];
    const out = await env.call('project.remoteBranches', { projectId: t.project.id, olderThanDays: 1 });
    expect(out.items).toEqual([{ branch: 'aidev/dev/memory-1', sha: SHA1, pr: 'merged', sessionId: null, sessionEndedAt: null }]);

    const branches = states.map((_, i) => `aidev/dev/memory-${i + 1}`);
    const done = await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches });
    expect([done.deleted, done.failed.map((f) => f.branch)]).toEqual([['aidev/dev/memory-1'], branches.slice(1)]);
    for (const b of ['aidev/dev/memory-abc', 'aidev/dev/memory-1-x', 'aidev/other/memory-1']) {
      expect(await env.callError('project.deleteRemoteBranches', { projectId: t.project.id, branches: [b] })).toMatchObject({ code: 'invalid_input' });
    }
    expect(t.state.deleteReqs.map((r) => r.branches)).toEqual([['aidev/dev/memory-1']]);
  });

  it('T-10-76, AC-10-19: branch đang là base của project thì không hiện và không xoá được, dù tên khớp và PR đã gộp; đổi base rồi thì như branch khác', async () => {
    const t = await seeded();
    t.state.remote.push(remote('aidev/dev/memory-1', 'merged'));
    const list = async () => (await env.call('project.remoteBranches', { projectId: t.project.id })).items.map((i) => i.branch);
    const all = await list();
    for (const base of ['aidev/dev/1-merged', 'aidev/dev/3-none-old', 'aidev/dev/memory-1']) {
      await env.call('project.update', { projectId: t.project.id, baseBranch: base });
      expect(await list()).toEqual(all.filter((b) => b !== base));
      expect(await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches: [base] })).toEqual({ deleted: [], failed: [{ branch: base, error: 'base_branch' }] });
    }
    expect(t.state.deleteReqs).toEqual([]);
    await env.call('project.update', { projectId: t.project.id, baseBranch: 'main' });
    expect(await list()).toEqual(all);
  });

  it('AC-10-19: xoá — ngoài namespace → namespace_violation, không xoá gì; engine kiểm lại R9 và truyền sha đã liệt kê', async () => {
    const t = await seeded();
    for (const branches of [['aidev/dev/1-merged', 'aidev/other/1-x'], ['aidev/devx/1-a']]) {
      expect(await env.callError('project.deleteRemoteBranches', { projectId: t.project.id, branches })).toMatchObject({
        code: 'invalid_input', reason: 'namespace_violation',
      });
    }
    expect(t.state.deleteReqs).toEqual([]);

    const all = t.state.remote.filter((b) => b.branch.startsWith('aidev/dev/')).map((b) => b.branch);
    const out = await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches: [...all, 'aidev/dev/9-gone'] });
    expect(out.failed).toEqual([
      { branch: 'aidev/dev/4-none-new', error: 'too_recent' },
      { branch: 'aidev/dev/5-open', error: 'pr_open' },
      { branch: 'aidev/dev/6-unknown', error: 'pr_unknown' },
      { branch: 'aidev/dev/7-none-nosession', error: 'too_recent' },
      { branch: 'aidev/dev/8-merged-running', error: 'session_active' },
    ]);
    expect(out.deleted).toEqual(['aidev/dev/9-gone', 'aidev/dev/1-merged', 'aidev/dev/2-closed', 'aidev/dev/3-none-old']);
    expect(t.state.deleteReqs).toEqual([
      {
        branches: ['aidev/dev/1-merged', 'aidev/dev/2-closed', 'aidev/dev/3-none-old'],
        expectedShas: { 'aidev/dev/1-merged': SHA1, 'aidev/dev/2-closed': SHA1, 'aidev/dev/3-none-old': SHA1 },
      },
    ]);
  });

  it('AC-10-19 / review #250: qua router, sha UI gửi khác remote → branch_moved, không xoá; sha khớp làm lease', async () => {
    const t = await seeded();
    const out = await env.call('project.deleteRemoteBranches', {
      projectId: t.project.id,
      branches: ['aidev/dev/1-merged', 'aidev/dev/2-closed', 'aidev/dev/3-none-old'],
      expectedShas: { 'aidev/dev/1-merged': SHA2, 'aidev/dev/2-closed': SHA1 },
    });
    expect(out).toEqual({ deleted: ['aidev/dev/2-closed', 'aidev/dev/3-none-old'], failed: [{ branch: 'aidev/dev/1-merged', error: 'branch_moved' }] });
    expect(t.state.deleteReqs).toEqual([
      { branches: ['aidev/dev/2-closed', 'aidev/dev/3-none-old'], expectedShas: { 'aidev/dev/2-closed': SHA1, 'aidev/dev/3-none-old': SHA1 } },
    ]);
  });

  it('AC-10-19: qua router, olderThanDays của request xoá áp R9; expectedShas có khoá ngoài branches → invalid_input', async () => {
    const t = await seeded();
    // Mặc định 30 ngày: session kết thúc 5 ngày trước → too_recent; olderThanDays 3 → được xoá.
    const def = await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches: ['aidev/dev/4-none-new'] });
    expect(def).toEqual({ deleted: [], failed: [{ branch: 'aidev/dev/4-none-new', error: 'too_recent' }] });
    const n3 = await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches: ['aidev/dev/4-none-new'], olderThanDays: 3 });
    expect(n3).toEqual({ deleted: ['aidev/dev/4-none-new'], failed: [] });
    // olderThanDays 60 > 40 ngày → branch không PR của session 3 bị chặn.
    const n60 = await env.call('project.deleteRemoteBranches', { projectId: t.project.id, branches: ['aidev/dev/3-none-old'], olderThanDays: 60 });
    expect(n60.failed).toEqual([{ branch: 'aidev/dev/3-none-old', error: 'too_recent' }]);
    const before = t.state.deleteReqs.length;
    const bad = await env.callError('project.deleteRemoteBranches', {
      projectId: t.project.id, branches: ['aidev/dev/1-merged'], expectedShas: { 'aidev/dev/2-closed': SHA1 },
    });
    expect(bad.code).toBe('invalid_input');
    expect(t.state.deleteReqs.length).toBe(before);
  });
});

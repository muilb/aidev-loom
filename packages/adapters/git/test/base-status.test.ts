import path from 'node:path';
import { BASE_CONFLICT_FILES_MAX } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { RepoMutex, WorkspaceError, createGitWorkspace, type GitClient, type GitWorkspace } from '../src/index.ts';
import { initRepo, makeKit, repoWithRemote, tmp, write } from './helpers.ts';

/** Worktree của một session từ `base`, sửa file và commit; trả sha commit. */
async function session(git: GitClient, ws: GitWorkspace, repo: string, name: string, base: string, files: Record<string, string>) {
  const wt = path.join(path.dirname(repo), `wt ${name}`);
  await ws.addWorktree({ repo, path: wt, branch: `aidev/dev/${name}`, startSha: base });
  write(wt, files);
  const { sha } = await ws.commitAll({ worktree: wt, message: name });
  if (sha === null) throw new Error('không có thay đổi');
  return { wt, sha };
}

const reason = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

describe('adapters/git — base status (F10 R5b)', () => {
  it('AC-10-12 (adapter): session 1 vào base → session 2 thấy base tiến 1 commit, xung đột a.ts; worktree không đổi', async () => {
    const { git } = makeKit();
    const r = await repoWithRemote(git, { 'a.ts': 'export const a = 1;\n', 'b.ts': 'b\n' });
    await git.run(r.repo, ['push', '-q', 'origin', 'main']);
    let now = 2_000_000;
    const ws = createGitWorkspace({ git, now: () => now });
    const s1 = await session(git, ws, r.repo, 's1', r.base, { 'a.ts': 'export const a = 2;\n' });
    const s2 = await session(git, ws, r.repo, 's2', r.base, { 'a.ts': 'export const a = 3;\n', 'c.ts': 'c\n' });
    const req = { worktree: s2.wt, baseRef: 'origin/main', baseSha: r.base, sha: s2.sha };

    expect(await ws.baseStatus(req)).toBeNull(); // base chưa đổi
    // "Merge" PR của session 1 từ một bản clone khác: refs/remotes/origin/main của repo không đổi,
    // chỉ một lần fetch thật mới thấy base tiến.
    const other = path.join(r.root, 'bản nhóm');
    await git.run(r.root, ['clone', '-q', r.remote, other]);
    await git.run(other, ['fetch', '-q', r.repo, 'aidev/dev/s1']);
    await git.run(other, ['push', '-q', 'origin', 'FETCH_HEAD:refs/heads/main']);
    expect(await git.out(r.repo, ['rev-parse', 'refs/remotes/origin/main'])).toBe(r.base);

    now += 1_000; // trong cửa sổ gộp 60 s → dùng lại lần fetch trước, chưa thấy base tiến
    expect(await ws.baseStatus(req)).toBeNull();

    now += 60_000;
    const before = await git.out(s2.wt, ['status', '--porcelain=v1']);
    expect(await ws.baseStatus(req)).toEqual({ aheadBy: 1, conflicts: ['a.ts'] });
    expect(await git.out(r.repo, ['rev-parse', 'refs/remotes/origin/main'])).toBe(s1.sha);
    expect(await git.out(s2.wt, ['rev-parse', 'HEAD'])).toBe(s2.sha);
    expect(await git.out(s2.wt, ['status', '--porcelain=v1'])).toBe(before);
    expect(await git.out(s2.wt, ['show', 'HEAD:a.ts'])).toBe('export const a = 3;');
  }, 120_000);

  it('T-12-77: hơn 500 file xung đột → 500 file đầu, `omitted` là số còn lại', async () => {
    const { git } = makeKit();
    const names = Array.from({ length: BASE_CONFLICT_FILES_MAX + 3 }, (_, i) => `f${String(i).padStart(3, '0')}.txt`);
    const all = (text: string) => Object.fromEntries(names.map((n) => [n, text]));
    const r = await repoWithRemote(git, all('gốc\n'));
    const ws = createGitWorkspace({ git });
    const s1 = await session(git, ws, r.repo, 's1', r.base, all('một\n'));
    await git.run(r.repo, ['update-ref', 'refs/heads/nhom', s1.sha]);
    const s2 = await session(git, ws, r.repo, 's2', r.base, all('hai\n'));
    expect(await ws.baseStatus({ worktree: s2.wt, baseRef: 'nhom', baseSha: r.base, sha: s2.sha })).toEqual({
      aheadBy: 1, conflicts: names.slice(0, BASE_CONFLICT_FILES_MAX), omitted: 3,
    });
  }, 120_000);

  it('base tiến không xung đột → conflicts rỗng; base local (không remote) đọc branch local', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo local');
    const base = await initRepo(git, repo, { 'a.ts': 'a\n', 'tên có dấu.ts': 'x\n' });
    const ws = createGitWorkspace({ git });
    const s = await session(git, ws, repo, 's', base, { 'tên có dấu.ts': 'y\n' });
    for (const i of [1, 2]) {
      write(repo, { [`m${i}.ts`]: `${i}\n` });
      await git.run(repo, ['add', '-A']);
      await git.run(repo, ['commit', '-q', '-m', `m${i}`]);
    }
    const req = { worktree: s.wt, baseRef: 'main', baseSha: base, sha: s.sha };
    expect(await ws.baseStatus(req)).toEqual({ aheadBy: 2, conflicts: [] });

    write(repo, { 'tên có dấu.ts': 'z\n' });
    await git.run(repo, ['commit', '-q', '-am', 'đụng']);
    expect(await ws.baseStatus(req)).toEqual({ aheadBy: 3, conflicts: ['tên có dấu.ts'] });
  }, 120_000);

  it('mất mạng → so với origin/main đã có, không ném lỗi; tham số sai → git_failed', async () => {
    const { git } = makeKit();
    const r = await repoWithRemote(git);
    await git.run(r.repo, ['push', '-q', 'origin', 'main']);
    await git.run(r.repo, ['fetch', '-q', 'origin']);
    const ws = createGitWorkspace({ git });
    const s = await session(git, ws, r.repo, 's', r.base, { 'x.ts': 'x\n' });
    await git.run(r.repo, ['remote', 'set-url', 'origin', path.join(r.root, 'không có.git')]);
    expect(await ws.baseStatus({ worktree: s.wt, baseRef: 'origin/main', baseSha: r.base, sha: s.sha })).toBeNull();

    expect(await reason(ws.baseStatus({ worktree: s.wt, baseRef: '--upload-pack=x', baseSha: r.base, sha: s.sha }))).toBe('git_failed');
    expect(await reason(ws.baseStatus({ worktree: s.wt, baseRef: 'main', baseSha: 'HEAD', sha: s.sha }))).toBe('git_failed');
    expect(await reason(ws.baseStatus({ worktree: s.wt, baseRef: 'origin/không-có', baseSha: r.base, sha: s.sha }))).toBe('git_failed');
  }, 120_000);

  it('INV-19: merge-tree chờ khoá repo', async () => {
    const { git: raw } = makeKit();
    let mergeTrees = 0;
    const git: GitClient = {
      run: (cwd, args, opts) => {
        if (args.includes('merge-tree')) mergeTrees++;
        return raw.run(cwd, args, opts);
      },
      out: (cwd, args, opts) => raw.out(cwd, args, opts),
    };
    const repo = path.join(tmp(), 'repo khoá');
    const base = await initRepo(git, repo, { 'a.ts': 'a\n' });
    const mutex = new RepoMutex();
    const ws = createGitWorkspace({ git, mutex });
    const s = await session(git, ws, repo, 's', base, { 'b.ts': 'b\n' });
    write(repo, { 'c.ts': 'c\n' });
    await git.run(repo, ['add', '-A']);
    await git.run(repo, ['commit', '-q', '-m', 'c']);

    let release = (): void => undefined;
    const held = mutex.run(await ws.repoKey(repo), () => new Promise<void>((res) => (release = res)));
    const pending = ws.baseStatus({ worktree: s.wt, baseRef: 'main', baseSha: base, sha: s.sha });
    await new Promise((res) => setTimeout(res, 300));
    expect(mergeTrees).toBe(0);
    release();
    await held;
    expect(await pending).toEqual({ aheadBy: 1, conflicts: [] });
    expect(mergeTrees).toBe(1);
  }, 120_000);
});

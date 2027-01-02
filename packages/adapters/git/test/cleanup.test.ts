import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProcessRunner } from '@aidev/adapter-process';
import { BRANCH_MOVED, RepoMutex, WorkspaceError, createGhClient, createGitWorkspace, type GitClient } from '../src/index.ts';
import { fakeGh, initRepo, makeKit, repoWithRemote, tmp, write, type FakeGhConfig } from './helpers.ts';

const reason = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

const worktreeCount = async (git: GitClient, repo: string): Promise<number> =>
  (await git.out(repo, ['worktree', 'list', '--porcelain'])).split('\n').filter((l) => l.startsWith('worktree ')).length;

describe('adapters/git — dọn worktree (F10 R9)', () => {
  it('gỡ worktree đã commit (file ignore đi cùng), branch giữ nguyên; còn thay đổi → dirty_tree; worktree chính / lạ → git_failed', async () => {
    const { git, ws } = makeKit();
    const root = tmp();
    const repo = path.join(root, 'repo chính');
    const base = await initRepo(git, repo, { '.gitignore': 'build/\n', 'README.md': '# s6\n' });
    const add = async (name: string, branch: string) => {
      const p = path.join(root, name);
      await ws.addWorktree({ repo, path: p, branch, startSha: base });
      return p;
    };

    const done = await add('wt xong', 'aidev/dev/1-xong');
    write(done, { 'a.ts': 'a\n' });
    await ws.commitAll({ worktree: done, message: 'a' });
    write(done, { 'build/out.js': 'x\n' });
    await ws.removeWorktree({ repo, path: done });
    expect(fs.existsSync(done)).toBe(false);
    expect(await git.out(repo, ['branch', '--list', 'aidev/dev/1-xong'])).toContain('aidev/dev/1-xong');

    const dirty = await add('wt dở', 'aidev/dev/2-do');
    write(dirty, { 'moi.ts': 'chưa commit\n' });
    expect(await reason(ws.removeWorktree({ repo, path: dirty }))).toBe('dirty_tree');
    expect(fs.existsSync(path.join(dirty, 'moi.ts'))).toBe(true);

    expect(await reason(ws.removeWorktree({ repo, path: repo }))).toBe('git_failed');
    expect(await reason(ws.removeWorktree({ repo, path: path.join(root, 'không có') }))).toBe('git_failed');
    expect(await reason(ws.removeWorktree({ repo, path: '--force' }))).toBe('git_failed');

    // Thư mục đã mất → chỉ dọn bản ghi worktree.
    const gone = await add('wt mất', 'aidev/dev/3-mat');
    fs.rmSync(gone, { recursive: true, force: true });
    const before = await worktreeCount(git, repo);
    await ws.removeWorktree({ repo, path: gone });
    expect(await worktreeCount(git, repo)).toBe(before - 1);
    expect(await git.out(repo, ['branch', '--list', 'aidev/dev/3-mat'])).toContain('aidev/dev/3-mat');
  }, 120_000);

  it('T-06-54: file `.git` trong cây trỏ sang repo khác → vẫn xét thay đổi theo repo thật, không gỡ worktree còn dở', async () => {
    const { git, ws } = makeKit();
    const root = tmp();
    const repo = path.join(root, 'repo');
    const base = await initRepo(git, repo);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/dev/1-a', startSha: base });
    write(wt, { 'moi.ts': 'chưa commit\n' });
    // Repo khác coi mọi file là bỏ qua: `status` ở đó luôn sạch.
    const other = path.join(root, 'khác');
    fs.mkdirSync(other);
    await git.run(other, ['init', '-q']);
    fs.mkdirSync(path.join(other, '.git', 'info'), { recursive: true });
    fs.writeFileSync(path.join(other, '.git', 'info', 'exclude'), '*\n');
    const dotGit = path.join(wt, '.git');
    fs.writeFileSync(dotGit, `gitdir: ${path.join(other, '.git')}\n`, { flag: 'r+' });
    fs.truncateSync(dotGit, Buffer.byteLength(`gitdir: ${path.join(other, '.git')}\n`));
    expect(await git.out(wt, ['status', '--porcelain'])).toBe('');
    expect(await reason(ws.removeWorktree({ repo, path: wt }))).toBe('dirty_tree');
    expect(fs.existsSync(path.join(wt, 'moi.ts'))).toBe(true);
  }, 60_000);

  it('INV-19: gỡ worktree chờ khoá repo', async () => {
    const mutex = new RepoMutex();
    const { git, ws } = makeKit({ mutex });
    const root = tmp();
    const repo = path.join(root, 'repo');
    const base = await initRepo(git, repo);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/dev/1-a', startSha: base });
    let release!: () => void;
    const held = mutex.run(await ws.repoKey(repo), () => new Promise<void>((r) => (release = r)));
    let finished = false;
    const removing = ws.removeWorktree({ repo, path: wt }).then(() => (finished = true));
    await new Promise((r) => setTimeout(r, 300));
    expect(finished).toBe(false);
    release();
    await held;
    await removing;
    expect(fs.existsSync(wt)).toBe(false);
  }, 60_000);
});

/** Remote có branch của `dev`, của người khác, sai dạng và `main`. */
async function remoteSetup() {
  const { git } = makeKit();
  const r = await repoWithRemote(git);
  const branches = ['aidev/dev/1-a', 'aidev/dev/2-b', 'aidev/dev/3-c', 'aidev/dev/x', 'aidev/devx/1-z', 'aidev/other/1-y', 'xaidev/dev/1-a'];
  await git.run(r.repo, ['push', '-q', 'origin', 'main', ...branches.map((b) => `${r.base}:refs/heads/${b}`)]);
  const ghWith = (cfg: FakeGhConfig) => {
    const fake = fakeGh(cfg);
    return { fake, ws: createGitWorkspace({ git, gh: createGhClient({ runner: createProcessRunner(), ghPath: fake.ghPath }) }) };
  };
  const heads = async () => (await git.out(r.remote, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])).split('\n').sort();
  return { ...r, git, ghWith, heads };
}

describe('adapters/git — branch trên remote chỉ trong namespace của dev (F10 R9)', () => {
  it('AC-10-19: chỉ liệt kê aidev/<user>/* đúng dạng, kèm trạng thái PR từ gh (không tính fork)', async () => {
    const t = await remoteSetup();
    const { ws, fake } = t.ghWith({
      prs: [
        { headRefName: 'aidev/dev/1-a', state: 'CLOSED' },
        { headRefName: 'aidev/dev/1-a', headRefOid: t.base, state: 'MERGED' },
        { headRefName: 'aidev/dev/2-b', state: 'OPEN' },
        { headRefName: 'aidev/dev/3-c', state: 'OPEN', isCrossRepository: true },
        { headRefName: 'aidev/other/1-y', state: 'OPEN' },
      ],
    });
    expect(await ws.listRemoteBranches({ repo: t.repo, user: 'dev' })).toEqual([
      { branch: 'aidev/dev/1-a', sha: t.base, pr: 'merged' },
      { branch: 'aidev/dev/2-b', sha: t.base, pr: 'open' },
      { branch: 'aidev/dev/3-c', sha: t.base, pr: 'none' },
    ]);
    expect(fake.calls().map((c) => c.args.slice(0, 2).join(' '))).toEqual(['pr list']);

    // Không gh / gh lỗi → unknown; namespace sai → namespace_violation; không remote → [].
    const plain = createGitWorkspace({ git: t.git });
    expect((await plain.listRemoteBranches({ repo: t.repo, user: 'dev' })).map((b) => b.pr)).toEqual(['unknown', 'unknown', 'unknown']);
    const failing = t.ghWith({ listFail: true }).ws;
    expect((await failing.listRemoteBranches({ repo: t.repo, user: 'dev' })).map((b) => b.pr)).toEqual(['unknown', 'unknown', 'unknown']);
    expect((await plain.listRemoteBranches({ repo: t.repo, user: 'other' })).map((b) => b.branch)).toEqual(['aidev/other/1-y']);
    for (const user of ['', '*', 'dev/*', '-dev', 'Dev']) {
      expect(await reason(plain.listRemoteBranches({ repo: t.repo, user }))).toBe('namespace_violation');
    }
    const lone = path.join(tmp(), 'repo lẻ');
    await initRepo(t.git, lone);
    expect(await plain.listRemoteBranches({ repo: lone, user: 'dev' })).toEqual([]);
  }, 120_000);

  it('T-10-75, AC-10-19: branch bài học vào danh sách kèm trạng thái PR; tên gần giống thì không; PR đã gộp mà remote đang ở commit khác thì là không rõ; xoá được như branch session', async () => {
    const t = await remoteSetup();
    const names = ['memory-1', 'memory-2', 'memory-3', 'memory-4', 'memory-5', 'memory-abc', 'memory-1-x', 'memory-0'].map((n) => `aidev/dev/${n}`);
    await t.git.run(t.repo, ['push', '-q', 'origin', ...[...names, 'aidev/other/memory-1'].map((b) => `${t.base}:refs/heads/${b}`)]);
    const pr = (n: number, state: string, headRefOid = t.base) => ({ headRefName: `aidev/dev/memory-${n}`, headRefOid, state });
    const { ws } = t.ghWith({ prs: [pr(1, 'MERGED'), pr(2, 'OPEN'), pr(3, 'CLOSED'), pr(5, 'MERGED', 'f'.repeat(40))] });
    const listed = (await ws.listRemoteBranches({ repo: t.repo, user: 'dev' })).filter((b) => b.branch.includes('memory-'));
    expect(listed.map((b) => [b.branch.split('/').pop(), b.pr])).toEqual([['memory-1', 'merged'], ['memory-2', 'open'], ['memory-3', 'closed'], ['memory-4', 'none'], ['memory-5', 'unknown']]);
    expect(await ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: ['aidev/dev/memory-1'], expectedShas: { 'aidev/dev/memory-1': t.base } })).toEqual({ deleted: ['aidev/dev/memory-1'], failed: [] });
    expect(await t.heads()).toEqual(expect.arrayContaining(['aidev/dev/memory-2', 'aidev/other/memory-1']));
  }, 120_000);

  it('T-10-76, AC-10-19: branch session đã gộp cũng so commit cuối: khớp một PR đã gộp là đủ; không khớp, hay gh không trả commit, thì là không rõ kể cả khi có PR đã đóng; PR đang mở vẫn đứng trên', async () => {
    const t = await remoteSetup();
    const other = 'f'.repeat(40);
    const states = async (...prs: [string, string | undefined][]) => {
      const { ws } = t.ghWith({ prs: prs.map(([state, headRefOid]) => ({ headRefName: 'aidev/dev/1-a', state, ...(headRefOid !== undefined && { headRefOid }) })) });
      return (await ws.listRemoteBranches({ repo: t.repo, user: 'dev' })).find((b) => b.branch === 'aidev/dev/1-a')?.pr;
    };
    expect(await states(['MERGED', other])).toBe('unknown');
    expect(await states(['MERGED', undefined])).toBe('unknown');
    expect(await states(['MERGED', other], ['MERGED', t.base])).toBe('merged');
    expect(await states(['CLOSED', t.base], ['MERGED', other])).toBe('unknown');
    expect(await states(['MERGED', other], ['OPEN', other])).toBe('open');
  }, 120_000);

  it('AC-10-19: xoá chỉ branch đã chọn của chính dev; một branch ngoài namespace → không xoá gì', async () => {
    const t = await remoteSetup();
    const ws = createGitWorkspace({ git: t.git });
    const all = await t.heads();
    for (const bad of [['aidev/dev/1-a', 'main'], ['aidev/other/1-y'], ['aidev/dev/x'], ['aidev/dev/1-a', 'aidev/devx/1-z']]) {
      expect(await reason(ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: bad }))).toBe('namespace_violation');
    }
    expect(await t.heads()).toEqual(all);

    // Remote từ chối xoá → failed kèm lý do, không xoá gì.
    await t.git.run(t.remote, ['config', 'receive.denyDeletes', 'true']);
    const denied = await ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: ['aidev/dev/3-c'] });
    expect(denied.deleted).toEqual([]);
    expect(denied.failed.map((f) => f.branch)).toEqual(['aidev/dev/3-c']);
    expect(denied.failed[0]?.error).not.toBe('');
    expect(await t.heads()).toEqual(all);
    await t.git.run(t.remote, ['config', '--unset', 'receive.denyDeletes']);

    // Branch đã không còn trên remote tính là đã xoá (gọi lại an toàn).
    const res = await ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: ['aidev/dev/1-a', 'aidev/dev/2-b', 'aidev/dev/9-khong-co'] });
    expect(res).toEqual({ deleted: ['aidev/dev/1-a', 'aidev/dev/2-b', 'aidev/dev/9-khong-co'], failed: [] });
    expect(await t.heads()).toEqual(all.filter((b) => b !== 'aidev/dev/1-a' && b !== 'aidev/dev/2-b'));
    expect(await ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: [] })).toEqual({ deleted: [], failed: [] });

    const lone = path.join(tmp(), 'repo lẻ');
    await initRepo(t.git, lone);
    expect(await reason(ws.deleteRemoteBranches({ repo: lone, user: 'dev', branches: ['aidev/dev/1-a'] }))).toBe('git_failed');
  }, 120_000);
});

describe('adapters/git — xoá branch remote theo sha mong đợi (F10 R9, review #250)', () => {
  it('AC-10-19: branch tiến sau khi liệt kê → không xoá, branch_moved; đúng sha → xoá; không sha → xoá như cũ', async () => {
    const t = await remoteSetup();
    const ws = createGitWorkspace({ git: t.git });
    const listed = new Map((await ws.listRemoteBranches({ repo: t.repo, user: 'dev' })).map((b) => [b.branch, b.sha]));
    // Có người push thêm lên 2-b sau khi dev xem danh sách.
    write(t.repo, { 'moi.ts': 'tiến\n' });
    await t.git.run(t.repo, ['add', '-A']);
    await t.git.run(t.repo, ['commit', '-q', '-m', 'tiến']);
    await t.git.run(t.repo, ['push', '-q', 'origin', 'HEAD:refs/heads/aidev/dev/2-b']);
    const moved = await t.git.out(t.repo, ['rev-parse', 'HEAD']);

    const res = await ws.deleteRemoteBranches({
      repo: t.repo,
      user: 'dev',
      branches: ['aidev/dev/1-a', 'aidev/dev/2-b', 'aidev/dev/3-c', 'aidev/dev/9-mat'],
      expectedShas: { 'aidev/dev/1-a': listed.get('aidev/dev/1-a') ?? '', 'aidev/dev/2-b': listed.get('aidev/dev/2-b') ?? '', 'aidev/dev/9-mat': t.base },
    });
    expect(res).toEqual({ deleted: ['aidev/dev/1-a', 'aidev/dev/3-c', 'aidev/dev/9-mat'], failed: [{ branch: 'aidev/dev/2-b', error: BRANCH_MOVED }] });
    expect(await t.git.out(t.remote, ['rev-parse', 'refs/heads/aidev/dev/2-b'])).toBe(moved);
    expect(await t.heads()).not.toContain('aidev/dev/1-a');

    // Sha sai dạng → git_failed, không xoá gì (không đưa chuỗi lạ vào dòng lệnh).
    const before = await t.heads();
    for (const sha of ['abc', `${moved}:x`, '--force']) {
      expect(await reason(ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: ['aidev/dev/2-b'], expectedShas: { 'aidev/dev/2-b': sha } }))).toBe(
        'git_failed',
      );
    }
    expect(await t.heads()).toEqual(before);
    // Sha mới đúng → xoá được.
    expect(await ws.deleteRemoteBranches({ repo: t.repo, user: 'dev', branches: ['aidev/dev/2-b'], expectedShas: { 'aidev/dev/2-b': moved } })).toEqual({
      deleted: ['aidev/dev/2-b'],
      failed: [],
    });
  }, 120_000);
});

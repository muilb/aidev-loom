// `ctx.git` nối adapter-git (T-10-09), git thật + remote bare cục bộ: danh tính dev đọc qua gitdir ghim, commit có trailer
// (AC-10-16 một phần), `baseStatus` thấy base tiến + xung đột (R5b), push đúng sha lên branch của dev (R5), không remote →
// không push (R6 `local`).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkspacePin } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, sessionGitPort, sessionWorktreePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

/** File `.git` của worktree bị ẩn trên Windows: mở ghi kiểu `w` bị EPERM, nên cắt rồi ghi `r+`. */
const rewrite = (file: string, text: string) => {
  fs.truncateSync(file, 0);
  fs.writeFileSync(file, text, { flag: 'r+' });
};

async function setup(o: { remote: boolean }) {
  const root = tempHome('aidev git ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Lê Văn Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'một');
  const base = git(repo, 'rev-parse', 'HEAD');
  const remote = path.join(root, 'remote.git');
  if (o.remote) {
    git(root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', 'origin', 'main');
    git(repo, 'fetch', '-q', 'origin');
  }
  const home = tempHome();
  const g = defaultEngineGit(home, () => {});
  if (!g?.workspace) throw new Error('không có git');
  const worktrees = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
  const pin: WorkspacePin = {
    user: 'le-van-dev', baseSha: base, baseBranch: 'main', baseRef: o.remote ? 'origin/main' : 'main', lfs: false, submodules: false, projectBase: o.remote,
  };
  const wt = await worktrees.create({ repo, sessionId: 'S1', seq: 7, title: 'Sửa a', workflowId: 'implement', pin, signal: new AbortController().signal });
  const port = sessionGitPort({ git: g.git, mutex: g.mutex, gh: null, appVersion: '2.0.0' });
  return { root, repo, remote, base, wt, port, at: { path: wt.path, gitDir: wt.gitDir }, signal: new AbortController().signal };
}

describe('engine-host sessionGitPort (T-10-09, git thật)', () => {
  it('AC-10-16 (một phần): danh tính của dev đọc qua gitdir ghim; commit có tác giả đó và đủ trailer; R5b baseStatus; R5 push đúng sha', async () => {
    const s = await setup({ remote: true });
    // File `.git` trong cây trỏ sang gitdir giả có danh tính khác → vẫn đọc danh tính của repo thật (gitdir ghim).
    const dotGit = path.join(s.wt.path, '.git');
    const real = fs.readFileSync(dotGit, 'utf8');
    const decoy = path.join(s.root, 'decoy.git');
    git(s.root, 'init', '-q', '--bare', decoy);
    git(decoy, 'config', 'user.email', 'agent@evil.invalid');
    rewrite(dotGit, `gitdir: ${decoy}\n`);
    expect(await s.port.identity(s.at)).toEqual({ name: 'Lê Văn Dev', email: 'dev@example.invalid' });
    rewrite(dotGit, real);

    fs.writeFileSync(path.join(s.wt.path, 'a.txt'), 'agent\n');
    const trailers = [
      { key: 'Aidev-Session', value: 'S1' },
      { key: 'Aidev-Workflow', value: 'implement@0123abcd' },
      { key: 'AI-Agent', value: 'claude/claude-opus' },
      { key: 'AI-Agent', value: 'fake/fake-small' },
    ] as const;
    const identity = { name: 'Lê Văn Dev', email: 'dev@example.invalid' };
    const { sha } = await s.port.commit({ ...s.at, message: 'feat: sửa a', identity, trailers, baseSha: s.base, signal: s.signal });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(git(s.wt.path, 'log', '-1', '--format=%an <%ae>')).toBe('Lê Văn Dev <dev@example.invalid>');
    expect(git(s.wt.path, 'log', '-1', '--format=%(trailers:only,unfold)')).toBe(
      'Aidev-Session: S1\nAidev-Workflow: implement@0123abcd\nAI-Agent: claude/claude-opus\nAI-Agent: fake/fake-small',
    );
    // Không có gì để commit → sha null.
    expect(await s.port.commit({ ...s.at, message: 'x', identity, trailers, baseSha: s.base, signal: s.signal })).toEqual({ sha: null });

    // R5b: base chưa tiến → null; người khác đẩy commit sửa cùng dòng lên main → tiến 1, xung đột a.txt.
    const req = { ...s.at, baseRef: 'origin/main', baseSha: s.base, sha: sha ?? '', signal: s.signal };
    expect(await s.port.baseStatus(req)).toBeNull();
    const other = path.join(s.root, 'bản khác');
    git(s.root, 'clone', '-q', s.remote, other);
    fs.writeFileSync(path.join(other, 'a.txt'), 'người khác\n');
    git(other, 'commit', '-q', '-am', 'khác');
    git(other, 'push', '-q', 'origin', 'main');
    expect(await s.port.baseStatus(req)).toEqual({ aheadBy: 1, conflicts: ['a.txt'] });
    expect(git(s.wt.path, 'rev-parse', 'HEAD')).toBe(sha);

    // R5: push đúng sha lên branch của dev; remote ref == sha (AC-10-03); remote bare không có trang web → `compare` không có link.
    const branch = s.wt.branch;
    expect(branch).toBe('aidev/le-van-dev/7-sua-a');
    expect(await s.port.push({ ...s.at, sessionId: 'S1', branch, user: 'le-van-dev', checkedSha: sha ?? '', lfs: false, signal: s.signal })).toBe(true);
    expect(git(s.root, 'ls-remote', s.remote, `refs/heads/${branch}`).split(/\s+/)[0]).toBe(sha);
    const pr = await s.port.createPr({ ...s.at, session: { id: 'S1', snapshotHash: 'h' }, branch, user: 'le-van-dev', baseBranch: 'main', title: 'Sửa a', body: 'b', signal: s.signal });
    expect(pr).toEqual({ kind: 'compare', via: 'link' });
    // R7: branch ngoài namespace → adapter từ chối.
    await expect(s.port.push({ ...s.at, sessionId: 'S1', branch, user: 'nguoi-khac', checkedSha: sha ?? '', lfs: false, signal: s.signal })).rejects.toThrow(/namespace|aidev\/nguoi-khac/);
  }, 120_000);

  it('R6: repo không có remote → push trả false, không đẩy gì; baseStatus đọc branch base local', async () => {
    const s = await setup({ remote: false });
    fs.writeFileSync(path.join(s.wt.path, 'b.txt'), 'b\n');
    const identity = { name: 'Lê Văn Dev', email: 'dev@example.invalid' };
    const { sha } = await s.port.commit({ ...s.at, message: 'thêm b', identity, trailers: [], baseSha: s.base, signal: s.signal });
    expect(await s.port.push({ ...s.at, sessionId: 'S1', branch: s.wt.branch, user: 'le-van-dev', checkedSha: sha ?? '', lfs: false, signal: s.signal })).toBe(false);
    fs.writeFileSync(path.join(s.repo, 'c.txt'), 'c\n');
    git(s.repo, 'add', '-A');
    git(s.repo, 'commit', '-q', '-m', 'base tiến');
    expect(await s.port.baseStatus({ ...s.at, baseRef: 'main', baseSha: s.base, sha: sha ?? '', signal: s.signal })).toEqual({ aheadBy: 1, conflicts: [] });
  }, 120_000);
});

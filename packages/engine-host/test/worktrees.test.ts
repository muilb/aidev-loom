// Port worktree của lõi (T-10-08) nối adapter-git, chạy git thật: branch `aidev/<user>/<seq>-<slug>`, worktree trong
// `<AIDEV_HOME>/worktrees/<sessionId>` từ đúng `baseSha` đã chốt (không phải HEAD hiện tại), HEAD / file đổi qua gitdir ghim.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkspacePin } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, sessionWorktreePort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

function repo(): { dir: string; first: string; second: string } {
  const dir = path.join(tempHome('aidev repo '), 'dự án');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'một');
  const first = git(dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dir, 'a.txt'), '2\n');
  git(dir, 'commit', '-q', '-am', 'hai');
  return { dir, first, second: git(dir, 'rev-parse', 'HEAD') };
}

describe('engine-host sessionWorktreePort (T-10-08, F10 R1)', () => {
  it('tạo worktree từ baseSha đã chốt, branch theo R1; HEAD và file đổi so với baseSha đã chốt (cả sau commit) đọc qua gitdir ghim', async () => {
    const r = repo();
    const home = tempHome();
    const g = defaultEngineGit(home, () => {});
    if (!g?.workspace) throw new Error('không có git');
    const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
    const pin: WorkspacePin = { user: 'le-ba-mui', baseSha: r.first, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
    const wt = await port.create({ repo: r.dir, sessionId: 'S1', seq: 12, title: 'Thêm validate email', workflowId: 'implement', pin, signal: new AbortController().signal });
    expect(wt.branch).toBe('aidev/le-ba-mui/12-them-validate-email');
    expect(wt.headSha).toBe(r.first);
    expect(fs.realpathSync.native(wt.path)).toBe(fs.realpathSync.native(path.join(home, 'worktrees', 'S1')));
    expect(fs.readFileSync(path.join(wt.path, 'a.txt'), 'utf8').trim()).toBe('1');
    expect(fs.existsSync(wt.gitDir)).toBe(true);
    const pinned = { path: wt.path, gitDir: wt.gitDir, baseSha: r.first };
    expect(await port.readHead(pinned)).toBe(r.first);
    expect(await port.changedFiles(pinned)).toEqual([]);
    fs.writeFileSync(path.join(wt.path, 'a.txt'), '3\n');
    fs.mkdirSync(path.join(wt.path, 'src'));
    fs.writeFileSync(path.join(wt.path, 'src', 'mới.ts'), 'x');
    expect(await port.changedFiles(pinned)).toEqual(['a.txt', 'src/mới.ts']);
    // Sau một commit trong worktree, file đã commit vẫn tính (so với baseSha, không phải HEAD).
    git(wt.path, 'add', 'a.txt');
    git(wt.path, 'commit', '-q', '-m', 'sửa a');
    expect(await port.readHead(pinned)).not.toBe(r.first);
    expect(await port.changedFiles(pinned)).toEqual(['a.txt', 'src/mới.ts']);
    git(wt.path, 'add', '-A');
    git(wt.path, 'commit', '-q', '-m', 'thêm src');
    expect(await port.changedFiles(pinned)).toEqual(['a.txt', 'src/mới.ts']);
    // Repo chính không đổi branch / HEAD.
    expect(git(r.dir, 'rev-parse', 'HEAD')).toBe(r.second);
    // seq trùng (branch đã có) → hậu tố -2 (R1).
    const again = await port.create({ repo: r.dir, sessionId: 'S2', seq: 12, title: 'Thêm validate email', workflowId: 'implement', pin, signal: new AbortController().signal });
    expect(again.branch).toBe('aidev/le-ba-mui/12-them-validate-email-2');
  }, 60_000);
});

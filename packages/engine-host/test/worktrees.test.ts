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

describe('engine-host sessionWorktreePort: worktree có submodule (F10 R2b)', () => {
  it('INV-07: đọc file đổi chỉ khi submodule dùng gitdir của worktree; không thì từ chối trước khi chạy git', async () => {
    const r = repo();
    const home = tempHome();
    const g = defaultEngineGit(home, () => {});
    if (!g?.workspace) throw new Error('không có git');
    const allow = ['-c', 'protocol.file.allow=always'];
    git(r.dir, ...allow, 'submodule', 'add', '-q', repo().dir, 'thư viện/lib');
    git(r.dir, 'commit', '-q', '-m', 'submodule');
    const wt = path.join(tempHome(), 'cây');
    const startSha = git(r.dir, 'rev-parse', 'HEAD');
    const { gitDir } = await g.workspace.addWorktree({ repo: r.dir, path: wt, branch: 'aidev/dev/1-x', startSha });
    git(wt, ...allow, 'submodule', 'update', '--init', '-q');
    const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
    const pinned = { path: wt, gitDir, baseSha: startSha };
    const sub = path.join(wt, 'thư viện', 'lib');
    expect(await port.changedFiles(pinned)).toEqual([]);
    fs.writeFileSync(path.join(sub, 'a.txt'), 'sửa\n');
    expect(await port.changedFiles(pinned)).toEqual(['thư viện/lib']);
    fs.rmSync(path.join(sub, '.git'));
    git(sub, 'init', '-q');
    await expect(port.changedFiles(pinned)).rejects.toMatchObject({ reason: 'dirty_tree' });
    await expect(port.fileStates?.(pinned)).rejects.toMatchObject({ reason: 'dirty_tree' });
  }, 60_000);
});

describe('engine-host sessionWorktreePort: cấu hình git và nhận lại worktree (T-10-08)', () => {
  const setup = () => {
    const r = repo();
    const home = tempHome();
    const g = defaultEngineGit(home, () => {});
    if (!g?.workspace) throw new Error('không có git');
    const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: home });
    const pin: WorkspacePin = { user: 'le-ba-mui', baseSha: r.first, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
    const req = { repo: r.dir, sessionId: 'S1', seq: 3, title: 'Sửa lỗi', workflowId: 'implement', pin, signal: new AbortController().signal };
    return { r, home, port, req };
  };

  it('AC-10-18: agent giả đổi core.hooksPath trong worktree (git thật) → enforceConfig báo và khôi phục config dùng chung', async () => {
    const { r, port, req } = setup();
    const wt = await port.create(req);
    const snapshot = await port.captureConfig({ path: wt.path, gitDir: wt.gitDir });
    // Agent: `git config` trong worktree ghi vào `.git/config` dùng chung của repo dev.
    git(wt.path, 'config', 'core.hooksPath', 'C:/agent-hooks');
    expect(git(r.dir, 'config', '--get', 'core.hooksPath')).toBe('C:/agent-hooks');
    const res = await port.enforceConfig({ path: wt.path, gitDir: wt.gitDir, snapshot });
    expect(res.changes).toEqual([
      expect.objectContaining({ scope: 'repo', kind: 'added', key: 'core.hookspath', values: ['C:/agent-hooks'], restored: true }),
    ]);
    expect(() => git(r.dir, 'config', '--get', 'core.hooksPath')).toThrow();
    expect(await port.enforceConfig({ path: wt.path, gitDir: wt.gitDir, snapshot })).toEqual({ changes: [] });
  }, 60_000);

  it('engine dừng sau khi tạo worktree, trước khi ghi workspace_json → tạo lại nhận lại worktree đã có (không tạo branch -2)', async () => {
    const { r, port, req } = setup();
    const first = await port.create(req);
    const again = await port.create(req);
    expect(again).toMatchObject({ path: first.path, branch: first.branch, headSha: r.first, gitDir: first.gitDir, durationMs: 0 });
    expect(git(r.dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/')).toBe(first.branch);
  }, 60_000);

  it('INV-12: session của bản app cũ có branch đặt tên theo cách cũ → nhận lại đúng branch đó, không dựng lại tên từ tiêu đề; branch của số khác thì từ chối', async () => {
    const { r, port, req } = setup();
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const title = `Sửa ghp_${'a1B2'.repeat(9)}`;
    const wt = await port.create({ ...req, title });
    expect(wt.branch).toBe('aidev/le-ba-mui/3-sua-redacted');
    const old = 'aidev/le-ba-mui/3-ten-theo-ban-cu';
    git(wt.path, 'branch', '-m', old);
    expect(await port.create({ ...req, title })).toMatchObject({ path: wt.path, branch: old, headSha: r.first });
    expect(git(r.dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/')).toBe(old);
    git(wt.path, 'branch', '-m', 'aidev/le-ba-mui/31-sua-redacted');
    await expect(port.create({ ...req, title })).rejects.toThrow(/không phải branch của session/);
  }, 60_000);

  it('thư mục worktree có sẵn mà không khớp (HEAD đã đi, không phải worktree của repo) → lỗi rõ, không tạo trùng', async () => {
    const { r, home, port, req } = setup();
    const wt = await port.create(req);
    fs.writeFileSync(path.join(wt.path, 'a.txt'), 'agent\n');
    git(wt.path, 'commit', '-q', '-am', 'đi tiếp');
    await expect(port.create(req)).rejects.toThrow(/không nhận lại được: HEAD/);
    fs.writeFileSync(path.join(wt.path, 'a.txt'), 'x\n');
    git(wt.path, 'reset', '-q', '--hard', r.first);
    fs.writeFileSync(path.join(wt.path, 'a.txt'), 'sửa chưa commit\n');
    await expect(port.create(req)).rejects.toThrow(/không nhận lại được/);
    const stray = path.join(home, 'worktrees', 'S9');
    fs.mkdirSync(stray, { recursive: true });
    fs.writeFileSync(path.join(stray, 'x.txt'), 'x');
    await expect(port.create({ ...req, sessionId: 'S9' })).rejects.toThrow(/không phải worktree đã đăng ký/);
    expect(git(r.dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/aidev/')).toBe(wt.branch);
  }, 60_000);

  it('T-10-47: app tắt đúng lúc git đang tạo branch, còn file `.lock` → bấm chạy lại tạo được ngay ở tên có đuôi -2, không xoá file; HEAD, thư mục và tên trả về khớp nhau', async () => {
    const r = repo();
    const home = tempHome();
    const g = defaultEngineGit(home, () => {});
    const workspace = g?.workspace;
    if (!g || !workspace) throw new Error('không có git');
    const pin: WorkspacePin = { user: 'le-ba-mui', baseSha: r.first, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false, projectBase: false };
    const req = { repo: r.dir, sessionId: 'S1', seq: 12, title: 'Thêm cache', workflowId: 'implement', pin, signal: new AbortController().signal };
    const lock = path.join(r.dir, '.git', 'refs', 'heads', 'aidev', 'le-ba-mui', '12-them-cache.lock');
    await new Promise<void>((stopped) => {
      const addWorktree = () => {
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        fs.writeFileSync(lock, '');
        stopped();
        return new Promise<never>(() => undefined);
      };
      void sessionWorktreePort({ git: g.git, workspace: { ...workspace, addWorktree }, aidevHome: home }).create(req);
    });
    const again = await sessionWorktreePort({ git: g.git, workspace, aidevHome: home }).create(req);
    expect(again.branch).toBe('aidev/le-ba-mui/12-them-cache-2');
    expect(git(again.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(again.branch);
    expect(git(r.dir, 'branch', '--list', 'aidev/*', '--format=%(refname:short)')).toBe(again.branch);
    expect(fs.existsSync(lock)).toBe(true);
    expect(fs.readdirSync(path.join(home, 'worktrees'))).toEqual(['S1']);
  }, 60_000);
});

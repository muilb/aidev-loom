import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalPath } from '@aidev/adapter-process';
import {
  GitConfigError,
  WorkspaceError,
  createGitWorkspace,
  createSessionWorktree,
  dirSize,
  hasSubmodulesAt,
  lfsRequiredAt,
  resolveGit,
  sessionWorktreePath,
  type GitClient,
} from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const win = process.platform === 'win32';

/** GitClient như máy chưa cài git-lfs: `git lfs …` thành lệnh git không tồn tại. */
function withoutLfs(git: GitClient): GitClient {
  return {
    run: (cwd, args, opts) => git.run(cwd, args[0] === 'lfs' ? ['lfs-khong-co', ...args.slice(1)] : args, opts),
    out: (cwd, args, opts) => git.out(cwd, args, opts),
  };
}

async function setup(files: Record<string, string>) {
  const { git, ws } = makeKit();
  const root = tmp();
  const repo = path.join(root, 'repo chính');
  const base = await initRepo(git, repo, files);
  const home = path.join(root, 'AIDEV HOME dữ liệu');
  return { git, ws, repo, base, home };
}

describe('adapters/git — worktree của session (F10 R1, R1d, R1e, R10)', () => {
  it('R1: <AIDEV_HOME>/worktrees/<sessionId>; sessionId lạ → lỗi cấu hình', () => {
    expect(sessionWorktreePath(path.join('h', 'a'), 'ses_01J-x')).toBe(path.join('h', 'a', 'worktrees', 'ses_01J-x'));
    for (const bad of ['', '../x', 'a/b', 'a b', 'x'.repeat(65)]) {
      expect(() => sessionWorktreePath('h', bad)).toThrow(GitConfigError);
    }
  });

  it('R1d / R10: tạo worktree ở commit base, ghi thời gian tạo + dung lượng, đường dẫn realpath.native', async () => {
    const { git, ws, repo, base, home } = await setup({ 'README.md': '# r\n', 'data/big.bin': 'x'.repeat(10_000) });
    const out = await createSessionWorktree(git, ws, { repo, aidevHome: home, sessionId: 'ses_1', branch: 'aidev/dev/1-a', startSha: base });
    const dir = path.join(home, 'worktrees', 'ses_1');
    expect(out).toMatchObject({ headSha: base, lfs: false, submodules: false });
    expect(out.durationMs).toBeGreaterThanOrEqual(0);
    expect(out.sizeBytes).toBeGreaterThanOrEqual(10_000);
    expect(out.sizeBytes).toBe(await dirSize(dir));
    expect(await git.out(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('aidev/dev/1-a');
    if (win) expect(out.path).toBe(canonicalPath(dir));
  }, 60_000);

  it('AC-10-17 (một phần): base có filter=lfs mà thiếu git lfs → lỗi cấu hình, chưa tạo worktree hay branch', async () => {
    const { git, ws, repo, base, home } = await setup({ 'assets/.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n' });
    expect(await lfsRequiredAt(git, repo, base)).toBe(true);
    const err = await createSessionWorktree(withoutLfs(git), ws, {
      repo,
      aidevHome: home,
      sessionId: 'ses_2',
      branch: 'aidev/dev/2-lfs',
      startSha: base,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitConfigError);
    expect((err as GitConfigError).reason).toBe('lfs_missing');
    expect(fs.existsSync(path.join(home, 'worktrees', 'ses_2'))).toBe(false);
    expect((await git.run(repo, ['rev-parse', '--verify', '-q', 'refs/heads/aidev/dev/2-lfs'], { okCodes: [0, 1] })).exitCode).toBe(1);
  }, 60_000);

  it('R1e: có git lfs → tạo được và ghi lfs: true; filter khác tên không tính là LFS; có .gitmodules → submodules', async () => {
    const { git, ws, repo, base, home } = await setup({ '.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n' });
    const out = await createSessionWorktree(git, ws, { repo, aidevHome: home, sessionId: 'ses_3', branch: 'aidev/dev/3-lfs', startSha: base });
    expect(out.lfs).toBe(true);

    const other = path.join(tmp(), 'repo khác');
    const sha = await initRepo(git, other, { '.gitattributes': '*.bin filter=lfsx\n', '.gitmodules': '' });
    expect(await lfsRequiredAt(git, other, sha)).toBe(false);
    expect(await hasSubmodulesAt(git, other, sha)).toBe(true);
    expect(await hasSubmodulesAt(git, repo, base)).toBe(false);
  }, 60_000);
});

describe('adapters/git — worktree dở khi một bước lỗi (F10 R1)', () => {
  it('submodule lỗi sau `worktree add` → gỡ thư mục và branch vừa tạo; gọi lại cùng tham số tạo được', async () => {
    const { git, repo, base, home } = await setup({ 'README.md': '# r\n', '.gitmodules': '' });
    let failOnce = true;
    const flaky: GitClient = {
      run: (cwd, args, opts) => {
        if (args[0] === 'submodule' && failOnce) {
          failOnce = false;
          return git.run(cwd, ['submodule-het-gio', ...args.slice(1)], opts);
        }
        return git.run(cwd, args, opts);
      },
      out: (cwd, args, opts) => git.out(cwd, args, opts),
    };
    const ws = createGitWorkspace({ git: flaky });
    const req = { repo, aidevHome: home, sessionId: 'ses_retry', branch: 'aidev/dev/9-retry', startSha: base };
    const dir = sessionWorktreePath(home, 'ses_retry');

    await expect(createSessionWorktree(flaky, ws, req)).rejects.toThrow(/submodule-het-gio/);
    expect(fs.existsSync(dir)).toBe(false);
    expect((await git.run(repo, ['rev-parse', '--verify', '-q', 'refs/heads/aidev/dev/9-retry'], { okCodes: [0, 1] })).exitCode).toBe(1);
    expect((await git.out(repo, ['worktree', 'list', '--porcelain'])).match(/^worktree /gm)).toHaveLength(1);

    const out = await createSessionWorktree(flaky, ws, req);
    expect(out.headSha).toBe(base);
    expect(out.submodules).toBe(true);
    expect(await git.out(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('aidev/dev/9-retry');
  }, 60_000);

  it('thư mục đích có sẵn nhưng rỗng + submodule lỗi → gỡ worktree và branch; gọi lại cùng tham số tạo được', async () => {
    const { git, repo, base, home } = await setup({ 'README.md': '# r\n', '.gitmodules': '' });
    let failOnce = true;
    const flaky: GitClient = {
      run: (cwd, args, opts) => {
        if (args[0] === 'submodule' && failOnce) {
          failOnce = false;
          return git.run(cwd, ['submodule-het-gio', ...args.slice(1)], opts);
        }
        return git.run(cwd, args, opts);
      },
      out: (cwd, args, opts) => git.out(cwd, args, opts),
    };
    const ws = createGitWorkspace({ git: flaky });
    const dir = sessionWorktreePath(home, 'ses_rong');
    fs.mkdirSync(dir, { recursive: true }); // lần trước chết giữa `worktree add`, để lại thư mục trống
    const req = { repo, aidevHome: home, sessionId: 'ses_rong', branch: 'aidev/dev/6-rong', startSha: base };

    await expect(createSessionWorktree(flaky, ws, req)).rejects.toThrow(/submodule-het-gio/);
    expect((await git.out(repo, ['worktree', 'list', '--porcelain'])).match(/^worktree /gm)).toHaveLength(1);
    expect((await git.run(repo, ['rev-parse', '--verify', '-q', 'refs/heads/aidev/dev/6-rong'], { okCodes: [0, 1] })).exitCode).toBe(1);

    const out = await createSessionWorktree(flaky, ws, req);
    expect(out.headSha).toBe(base);
    expect(await git.out(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('aidev/dev/6-rong');
  }, 60_000);

  it('thư mục đích đã có → lỗi, thư mục và file trong đó giữ nguyên; branch git vừa tạo trước khi báo lỗi bị gỡ', async () => {
    const { git, ws, repo, base, home } = await setup({ 'a.txt': 'a\n' });
    const dir = sessionWorktreePath(home, 'ses_co_san');
    write(dir, { 'của người dùng.txt': 'đừng xoá\n' });
    const req = { repo, aidevHome: home, sessionId: 'ses_co_san', branch: 'aidev/dev/7-thu-muc', startSha: base };
    await expect(createSessionWorktree(git, ws, req)).rejects.toThrow();
    expect(fs.readFileSync(path.join(dir, 'của người dùng.txt'), 'utf8')).toBe('đừng xoá\n');
    expect((await git.run(repo, ['rev-parse', '--verify', '-q', 'refs/heads/aidev/dev/7-thu-muc'], { okCodes: [0, 1] })).exitCode).toBe(1);
  }, 60_000);

  it('branch đã có sẵn → lỗi, không xoá branch có sẵn; startSha không phải sha đầy đủ → git_failed trước khi chạy git', async () => {
    const { git, ws, repo, base, home } = await setup({ 'a.txt': 'a\n' });
    await git.run(repo, ['branch', 'aidev/dev/8-co-san', base]);
    const req = { repo, aidevHome: home, sessionId: 'ses_dup', branch: 'aidev/dev/8-co-san', startSha: base };
    await expect(createSessionWorktree(git, ws, req)).rejects.toThrow();
    expect(await git.out(repo, ['rev-parse', 'refs/heads/aidev/dev/8-co-san'])).toBe(base);
    expect(fs.existsSync(sessionWorktreePath(home, 'ses_dup'))).toBe(false);

    for (const bad of ['--output=x', 'HEAD', base.slice(0, 12)]) {
      await expect(lfsRequiredAt(git, repo, bad)).rejects.toBeInstanceOf(WorkspaceError);
      await expect(hasSubmodulesAt(git, repo, bad)).rejects.toBeInstanceOf(WorkspaceError);
      await expect(createSessionWorktree(git, ws, { ...req, sessionId: 'ses_bad', startSha: bad })).rejects.toBeInstanceOf(WorkspaceError);
    }
    expect(fs.existsSync(path.join(home, 'worktrees', 'ses_bad'))).toBe(false);
  }, 60_000);
});

describe('adapters/git — lệnh git an toàn (F10 R2, R3)', () => {
  it('R2: mọi lệnh có gc.auto=0, maintenance.auto=false, core.hooksPath là thư mục rỗng', async () => {
    const { git, repo } = await setup({ 'a.txt': 'a' });
    expect(await git.out(repo, ['config', '--get', 'gc.auto'])).toBe('0');
    expect(await git.out(repo, ['config', '--get', 'maintenance.auto'])).toBe('false');
    const hooks = await git.out(repo, ['config', '--get', 'core.hooksPath']);
    expect(fs.readdirSync(hooks)).toEqual([]);
  }, 60_000);

  it('R3: git tuyệt đối; biến GIT_* chuyển hướng của engine không lọt xuống process git', async () => {
    expect(path.isAbsolute(resolveGit())).toBe(true);
    const { git, repo, base } = await setup({ 'a.txt': 'a' });
    const bogus = path.join(tmp(), 'không phải repo');
    const keys = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR'] as const;
    const saved = keys.map((k) => process.env[k]);
    try {
      for (const k of keys) process.env[k] = bogus;
      write(repo, { 'b.txt': 'b' });
      expect(await git.out(repo, ['rev-parse', 'HEAD'])).toBe(base);
      expect(await git.out(repo, ['status', '--porcelain'])).toBe('?? b.txt');
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) Reflect.deleteProperty(process.env, k);
        else process.env[k] = saved[i];
      });
    }
  }, 60_000);
});

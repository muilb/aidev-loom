// T-06-19: `fileStates` của port worktree — băm nội dung file đổi (so trước / sau lượt agent ra `filesChanged`).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, sessionWorktreePort } from '../src/index.ts';
import { worktreeFileStates } from '../src/worktrees.ts';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop() ?? '', { recursive: true, force: true });
});

describe('engine-host worktreeFileStates (T-06-19)', () => {
  it('băm SHA-256 nội dung, file đã xoá → null; sửa nội dung → băm khác; thư mục → dấu theo loại', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-fs-'));
    dirs.push(root);
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'một');
    fs.mkdirSync(path.join(root, 'sub'));
    const first = await worktreeFileStates(['src/a.ts', 'gone.ts', 'sub'], root);
    expect(first['src/a.ts']).toMatch(/^[0-9a-f]{64}$/);
    expect(first['gone.ts']).toBeNull();
    expect(first['sub']).toMatch(/^dir:/);
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'hai');
    const second = await worktreeFileStates(['src/a.ts'], root);
    expect(second['src/a.ts']).not.toBe(first['src/a.ts']);
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'một');
    expect((await worktreeFileStates(['src/a.ts'], root))['src/a.ts']).toBe(first['src/a.ts']);
  });

  it('T-08-07: kho git đọc sai thư mục của commit base → changedFiles ném, không trả danh sách rỗng', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-fs-')));
    dirs.push(root);
    const repo = path.join(root, 'r');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'một');
    git('add', '-A');
    git('commit', '-q', '-m', 'c');
    const baseSha = git('rev-parse', 'HEAD');
    const g = defaultEngineGit(path.join(root, 'home'), () => {});
    if (!g?.workspace) throw new Error('không có git');
    const wt = path.join(root, 'w');
    const { gitDir } = await g.workspace.addWorktree({ repo, path: wt, branch: 'aidev/t/1-x', startSha: baseSha });
    const port = sessionWorktreePort({ git: g.git, workspace: g.workspace, aidevHome: path.join(root, 'home') });
    fs.writeFileSync(path.join(wt, 'src', 'a.ts'), 'hai');
    expect(await port.changedFiles({ path: wt, gitDir, baseSha })).toEqual(['src/a.ts']);
    const oid = git('rev-parse', 'HEAD:src');
    const file = path.join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2));
    fs.chmodSync(file, 0o600);
    fs.rmSync(file);
    fs.writeFileSync(file, zlib.deflateSync(Buffer.from('tree 0\0')));
    const again = defaultEngineGit(path.join(root, 'home'), () => {});
    if (!again?.workspace) throw new Error('không có git');
    await expect(sessionWorktreePort({ git: again.git, workspace: again.workspace, aidevHome: path.join(root, 'home') }).changedFiles({ path: wt, gitDir, baseSha })).rejects.toMatchObject({ reason: 'git_failed' });
  }, 60_000);
});

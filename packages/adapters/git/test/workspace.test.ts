// S6: worktree tại sha, commit, push refspec tường minh đúng checkedSha khi tắt hook (INV-06, L4), cây sạch (INV-07).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdExePath } from '@aidev/adapter-process';
import { type GitClient, type GitWorkspace, WorkspaceError, safetyConfig } from '../src/index.ts';
import { initRepo, makeKit, repoWithRemote, tmp, write } from './helpers.ts';

const win = process.platform === 'win32';

describe('safetyConfig', () => {
  it('mọi lệnh: gc.auto=0, maintenance.auto=false, core.hooksPath rỗng', () => {
    expect(safetyConfig('C:\\h')).toEqual(expect.arrayContaining(['-c', 'gc.auto=0', 'maintenance.auto=false', 'core.hooksPath=C:\\h', 'core.fsmonitor=false', 'fetch.writeCommitGraph=false', 'gc.writeCommitGraph=false']));
  });
});

describe.runIf(win)('worktree + commit + push (INV-06, L4)', { timeout: 60_000 }, () => {
  it('INV-06 / AC-10-01 / AC-10-03: push đúng checkedSha bằng refspec tường minh, hook pre-push do agent cài không chạy', async () => {
    const { git, ws } = makeKit();
    const { root, repo, remote, base } = await repoWithRemote(git);
    // Agent "cài" hook vào repo chính: nếu chạy, nó ghi file đánh dấu và chặn push.
    const marker = path.join(root, 'hook-ran.txt');
    write(repo, { '.git/hooks/pre-push': `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\nexit 1\n` });
    const wt = path.join(root, 'wt 1');
    const added = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/1-thu', startSha: base });
    expect(added.headSha).toBe(base);
    write(wt, { 'src/a.ts': 'export const a = 1;\n' });
    const { sha } = await ws.commitAll({ worktree: wt, message: 'feat: a' });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const pushed = await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha ?? '', branch: 'aidev/s6/1-thu', user: 's6', lfs: false });
    expect(pushed.pushedSha).toBe(sha);
    expect(await git.out(remote, ['rev-parse', 'refs/heads/aidev/s6/1-thu'])).toBe(sha);
    expect(fs.existsSync(marker)).toBe(false);
    // Đối chứng: git trần (không có core.hooksPath rỗng) chạy hook → hook có hiệu lực thật.
    const plain = spawnSync('git', ['push', '-q', 'origin', `${sha}:refs/heads/doi-chung`], { cwd: wt, encoding: 'utf8' });
    expect(plain.status).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(true);
  });

  it('INV-06 / AC-10-02: HEAD đổi sau check → không push', async () => {
    const { git, ws } = makeKit();
    const { root, repo, remote, base } = await repoWithRemote(git);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/2', startSha: base });
    write(wt, { 'a.txt': '1' });
    const checked = (await ws.commitAll({ worktree: wt, message: 'c1' })).sha ?? '';
    write(wt, { 'a.txt': '2' });
    await ws.commitAll({ worktree: wt, message: 'c2 sau check' });
    await expect(ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: checked, branch: 'aidev/s6/2-sau-check', user: 's6', lfs: false })).rejects.toMatchObject({
      reason: 'head_mismatch',
    });
    const r = await git.run(remote, ['rev-parse', '--verify', '-q', 'refs/heads/aidev/s6/2-sau-check'], { okCodes: [0, 1] });
    expect(r.exitCode).toBe(1);
  });

  it('commitAll không có thay đổi → sha null', async () => {
    const { git, ws } = makeKit();
    const { root, repo, base } = await repoWithRemote(git);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/3', startSha: base });
    expect(await ws.commitAll({ worktree: wt, message: 'trống' })).toEqual({ sha: null });
  });

  it('AC-10-14 / R5: remote từ chối non-fast-forward → non_fast_forward, không force', async () => {
    const { git, ws } = makeKit();
    const { root, repo, remote, base } = await repoWithRemote(git);
    const a = path.join(root, 'wt a');
    const b = path.join(root, 'wt b');
    await ws.addWorktree({ repo, path: a, branch: 'aidev/s6/a', startSha: base });
    await ws.addWorktree({ repo, path: b, branch: 'aidev/s6/b', startSha: base });
    write(a, { 'x.txt': 'a' });
    write(b, { 'x.txt': 'b' });
    const sa = (await ws.commitAll({ worktree: a, message: 'a' })).sha ?? '';
    const sb = (await ws.commitAll({ worktree: b, message: 'b' })).sha ?? '';
    await ws.pushChecked({ worktree: a, remote: 'origin', checkedSha: sa, branch: 'aidev/s6/5-chung', user: 's6', lfs: false });
    await expect(ws.pushChecked({ worktree: b, remote: 'origin', checkedSha: sb, branch: 'aidev/s6/5-chung', user: 's6', lfs: false })).rejects.toMatchObject({
      reason: 'non_fast_forward',
    });
    expect(await git.out(remote, ['rev-parse', 'refs/heads/aidev/s6/5-chung'])).toBe(sa);
  });

  it('branch không hợp lệ (refspec lạ) bị chặn trước khi chạy push', async () => {
    const { git, ws } = makeKit();
    const { root, repo, base } = await repoWithRemote(git);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/4', startSha: base });
    await expect(ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: base, branch: 'x:refs/heads/main', user: 's6', lfs: false })).rejects.toThrow();
  });

  it('AC-10-05: repo ở đường dẫn 8.3 (TEMP dạng ngắn) + khoảng trắng + Unicode → worktree, commit, push được', async (ctx) => {
    const { git, ws } = makeKit();
    const { root, repo, base } = await repoWithRemote(git);
    const short = spawnSync(cmdExePath(process.env), ['/d', '/c', 'for %I in (.) do @echo %~sI'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    if (!short.includes('~')) {
      ctx.skip('ổ đĩa tắt tên 8.3 — không kiểm được');
      return;
    }
    const wt = path.join(root, 'wt ngắn');
    const added = await ws.addWorktree({ repo: short, path: wt, branch: 'aidev/s6/83', startSha: base });
    expect(added.path).toBe(fs.realpathSync.native(wt));
    write(wt, { 'tệp.txt': 'x' });
    const sha = (await ws.commitAll({ worktree: wt, message: 'unicode' })).sha ?? '';
    await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha, branch: 'aidev/s6/83-ngan', user: 's6', lfs: false });
    expect(await ws.repoKey(short)).toBe(await ws.repoKey(wt));
  });
});

let cleanN = 0;
/** Worktree liên kết tạo bằng `addWorktree` (như worktree session, T-10-04); `gitDir` nó trả dùng để ghim `cleanTree`. */
async function linkedWorktree(git: GitClient, ws: GitWorkspace, files: Record<string, string>): Promise<{ repo: string; gitDir: string }> {
  const root = tmp();
  const base = await initRepo(git, path.join(root, 'main'), files);
  const wt = path.join(root, 'repo');
  const added = await ws.addWorktree({ repo: path.join(root, 'main'), path: wt, branch: `aidev/s6/clean-${++cleanN}`, startSha: base });
  expect(added.gitDir).toBe(fs.realpathSync.native(await git.out(wt, ['rev-parse', '--absolute-git-dir'])));
  return { repo: wt, gitDir: added.gitDir };
}

describe.runIf(win)('cây sạch (INV-07, 02 §6.4)', { timeout: 60_000 }, () => {
  it('INV-07: clean -ffdx xoá file chưa commit, file ignore, repo git lồng; giữ cache_dirs', async () => {
    const { git, ws } = makeKit();
    const { repo, gitDir } = await linkedWorktree(git, ws, { '.gitignore': 'dist/\nnode_modules/\n', 'src/a.ts': 'a' });
    write(repo, {
      'untracked.ts': 'x',
      'dist/out.js': 'x',
      'node_modules/pkg/index.js': 'cache',
      'packages/p/node_modules/q/i.js': 'cache lồng',
      'npm.cmd': '@echo shim',
    });
    await initRepo(git, path.join(repo, 'evil'), { 'hidden.ts': 'agent giấu ở repo lồng' });
    await ws.cleanTree({ worktree: repo, gitDir, keepDirs: ['node_modules'] });
    for (const gone of ['untracked.ts', 'dist', 'npm.cmd', 'evil']) expect(fs.existsSync(path.join(repo, gone))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'node_modules/pkg/index.js'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'packages/p/node_modules/q/i.js'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'src/a.ts'))).toBe(true);
  });

  it('file đã track bị sửa chưa commit → dirty_tree (không tự reset)', async () => {
    const { git, ws } = makeKit();
    const { repo, gitDir } = await linkedWorktree(git, ws, { 'a.ts': 'a' });
    write(repo, { 'a.ts': 'sửa' });
    const err = await ws.cleanTree({ worktree: repo, gitDir, keepDirs: [] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkspaceError);
    expect((err as WorkspaceError).reason).toBe('dirty_tree');
    expect(fs.readFileSync(path.join(repo, 'a.ts'), 'utf8')).toBe('sửa');
  });
});

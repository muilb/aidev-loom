// S6: worktree + submodule; sparse-checkout cone + worktree.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const win = process.platform === 'win32';
const kit = makeKit();

describe.runIf(win)('worktree + submodule + sparse-checkout', { timeout: 60_000 }, () => {
  it('worktree tại sha có submodule (đệ quy) → nội dung submodule có trong worktree', async () => {
    const { git, ws } = kit;
    const root = tmp();
    const sub = path.join(root, 'thư viện con');
    await initRepo(git, sub, { 'lib.ts': 'export const lib = 1;\n' });
    const main = path.join(root, 'repo');
    await initRepo(git, main);
    await git.run(main, ['submodule', 'add', '-q', sub, 'vendor/lib']);
    await git.run(main, ['commit', '-q', '-m', 'add submodule']);
    const base = await git.out(main, ['rev-parse', 'HEAD']);
    const wt = path.join(root, 'wt sub');
    await ws.addWorktree({ repo: main, path: wt, branch: 'aidev/s6/sub', startSha: base, submodules: true });
    expect(fs.readFileSync(path.join(wt, 'vendor', 'lib', 'lib.ts'), 'utf8')).toContain('lib = 1');
    // gitdir của submodule nằm trong .git/worktrees/<wt>/modules — tách khỏi worktree khác.
    const subGitDir = await git.out(path.join(wt, 'vendor', 'lib'), ['rev-parse', '--absolute-git-dir']);
    expect(subGitDir.replace(/\\/g, '/')).toMatch(/\/worktrees\/[^/]+\/modules\/vendor\/lib$/);
  });

  it('sparse cone ở worktree: chỉ thư mục đã chọn + file gốc; repo chính vẫn đầy đủ', async () => {
    const { git, ws } = kit;
    const root = tmp();
    const repo = path.join(root, 'repo');
    const base = await initRepo(git, repo, { 'package.json': '{}', 'apps/web/a.ts': 'a', 'libs/core/b.ts': 'b', 'docs/c.md': 'c' });
    const wt = path.join(root, 'wt sparse');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/sparse', startSha: base, sparse: ['apps/web'] });
    expect(fs.existsSync(path.join(wt, 'apps', 'web', 'a.ts'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(wt, 'libs'))).toBe(false);
    expect(fs.existsSync(path.join(wt, 'docs'))).toBe(false);
    expect(await git.out(wt, ['status', '--porcelain'])).toBe('');
    // Repo chính không bị sparse; git bật extensions.worktreeConfig ở config chung (hệ quả ghi trong ADR-006).
    expect(fs.existsSync(path.join(repo, 'libs', 'core', 'b.ts'))).toBe(true);
    expect(await git.out(repo, ['config', '--get', 'core.sparseCheckout']).catch(() => '')).not.toBe('true');
    expect(await git.out(repo, ['config', '--get', 'extensions.worktreeConfig'])).toBe('true');
    // Commit trong worktree sparse không xoá file ngoài cone khỏi commit.
    write(wt, { 'apps/web/new.ts': 'n' });
    const sha = (await ws.commitAll({ worktree: wt, message: 'sparse commit' })).sha ?? '';
    expect(await git.out(wt, ['ls-tree', '-r', '--name-only', sha])).toContain('libs/core/b.ts');
  });
});

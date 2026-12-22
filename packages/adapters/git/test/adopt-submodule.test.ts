// T-10-08: nhận lại worktree của session khi repo có submodule (`adoptSessionWorktree`).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adoptSessionWorktree, createSessionWorktree, sessionWorktreePath } from '../src/index.ts';
import { initRepo, makeKit, tmp } from './helpers.ts';

/** Repo có hai submodule, và worktree của session vừa tạo (như engine dừng trước khi lõi ghi workspace). */
async function setup() {
  const { git, ws } = makeKit();
  const root = tmp('adopt sub ');
  const repo = path.join(root, 'repo chính');
  await initRepo(git, repo, { 'a.ts': 'a\n' });
  for (const name of ['một', 'hai']) {
    const lib = path.join(root, `thư viện ${name}`);
    await initRepo(git, lib, { 'lib.ts': `${name}\n` });
    await git.run(repo, ['submodule', 'add', '-q', lib, `vendor/${name}`]);
  }
  await git.run(repo, ['commit', '-q', '-m', 'submodule']);
  const startSha = await git.out(repo, ['rev-parse', 'HEAD']);
  const branch = 'aidev/dev/1-adopt';
  const base = { repo, aidevHome: path.join(root, 'home'), sessionId: 'ses_adopt', startSha };
  const made = await createSessionWorktree(git, ws, { ...base, branch });
  const dir = sessionWorktreePath(base.aidevHome, base.sessionId);
  return { git, dir, made, adopt: () => adoptSessionWorktree(git, ws, { ...base, branchBase: branch }), sub: (name: string) => path.join(dir, 'vendor', name) };
}

describe('adapters/git — nhận lại worktree có submodule (F10 R1)', { timeout: 60_000 }, () => {
  it('worktree vừa tạo, mọi submodule đúng commit → nhận lại được', async () => {
    const { made, adopt } = await setup();
    expect(await adopt()).toMatchObject({ path: made.path, gitDir: made.gitDir, branch: 'aidev/dev/1-adopt', submodules: true });
  });

  it.each([['một'], ['hai']])('submodule %s chưa khởi tạo → không nhận lại, nêu đúng submodule', async (name) => {
    const { git, dir, adopt, sub } = await setup();
    await git.run(dir, ['submodule', 'deinit', '-q', '-f', `vendor/${name}`]);
    expect(fs.readdirSync(sub(name))).toEqual([]);
    await expect(adopt()).rejects.toThrow(`vendor/${name}`);
  });

  it('submodule ở commit khác → không nhận lại', async () => {
    const { git, adopt, sub } = await setup();
    await git.run(sub('hai'), ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'khác']);
    await expect(adopt()).rejects.toThrow('không nhận lại được');
  });
});

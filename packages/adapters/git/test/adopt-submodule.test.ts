// T-10-08: nhận lại worktree của session khi repo có submodule (`adoptSessionWorktree`).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adoptSessionWorktree, createSessionWorktree, sessionWorktreePath } from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, refresh, tmp } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
const NAMES = ['một', 'hai'];
const [BRANCH, SESSION] = ['aidev/dev/1-adopt', 'ses_adopt'];
const at = (root: string) => ({ repo: path.join(root, 'repo chính'), aidevHome: path.join(root, 'home'), sessionId: SESSION });
/** Repo nguồn của submodule, dùng chung, chỉ đọc. */
const libraries = once(async () => {
  const root = tmp('adopt lib ');
  for (const name of NAMES) await initRepo(git, path.join(root, `thư viện ${name}`), { 'lib.ts': `${name}\n` });
  return root;
});
const template = once(async () => {
  const root = tmp('adopt sub ');
  const { repo } = at(root);
  await initRepo(git, repo, { 'a.ts': 'a\n' });
  for (const name of NAMES) await git.run(repo, ['submodule', 'add', '-q', path.join(await libraries(''), `thư viện ${name}`), `vendor/${name}`]);
  await git.run(repo, ['commit', '-q', '-m', 'submodule']);
  await createSessionWorktree(git, ws, { ...at(root), startSha: await git.out(repo, ['rev-parse', 'HEAD']), branch: BRANCH });
  return root;
});

/** Bản chép riêng của repo có hai submodule, và worktree của session vừa tạo (như engine dừng trước khi lõi ghi workspace). */
async function setup() {
  const root = copyTemplate(await template(''));
  const base = { ...at(root), startSha: await git.out(at(root).repo, ['rev-parse', 'HEAD']) };
  const dir = sessionWorktreePath(base.aidevHome, SESSION);
  const sub = (name: string) => path.join(dir, 'vendor', name);
  await refresh(git, dir, ...NAMES.map(sub));
  return { git, dir, made: { path: fs.realpathSync.native(dir), gitDir: path.normalize(gitDirOf(dir)) }, adopt: () => adoptSessionWorktree(git, ws, { ...base, branchPrefix: 'aidev/dev/1-' }), sub };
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

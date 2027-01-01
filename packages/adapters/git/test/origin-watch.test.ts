// AC-10-72 (F10 R2b): so địa chỉ `origin` quanh một bước chạy lệnh của project. Git thật, worktree liên kết như của session.
import fs from 'node:fs';
import path from 'node:path';
import type { GitConfigEnforceResult } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultGit, type GitClient, readOrigin, watchOrigin } from '../src/index.ts';
import { gitDirOf, initRepo, tmp } from './helpers.ts';

const ORIGIN = 'https://git.example.test/team/app.git';
const OTHER = 'https://khac.example.test/';
let git: GitClient;
let repo: string;
let global: string;
let at: { worktree: string; gitDir: string };
beforeEach(async () => {
  global = path.join(tmp('cấu hình chung '), 'gitconfig');
  fs.writeFileSync(global, '[user]\n\tname = T\n\temail = t@example.invalid\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', global);
  ({ git } = createDefaultGit({ emptyHooksDir: path.join(tmp('hooks '), 'empty'), passEnv: ['GIT_CONFIG_GLOBAL'] }));
  repo = tmp('theo dõi origin ');
  await initRepo(git, repo);
  await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
  const worktree = path.join(tmp('cây '), 'w');
  await git.run(repo, ['worktree', 'add', '-q', '-b', 'aidev/a/1-x', worktree]);
  at = { worktree, gitDir: gitDirOf(worktree) };
});
afterEach(() => vi.unstubAllEnvs());

/** Lệnh chạy trong worktree của session, như check; trả kết quả so. */
async function step(...commands: string[][]): Promise<GitConfigEnforceResult | null> {
  const settle = await watchOrigin(git, at);
  for (const args of commands) await git.run(at.worktree, args);
  return settle();
}
const brief = (r: GitConfigEnforceResult | null) => r?.changes.map((c) => `${c.scope} ${c.kind} ${c.key.replace(/sha256:[0-9a-f]+/, '#')} ${c.restored}`);

describe('so địa chỉ `origin` quanh một bước', () => {
  it('công cụ của project ghi khoá khác, thêm remote khác, viết lại địa chỉ của máy chủ khác → không tính là đổi, để nguyên', async () => {
    const commands = [
      ['config', 'core.hooksPath', '.husky/_'],
      ['config', 'filter.lfs.process', 'git-lfs filter-process'],
      ['config', 'remote.origin.prune', 'true'],
      ['remote', 'add', 'fork', `${OTHER}a.git`],
      ['config', 'url.git@github.com:.insteadOf', 'https://github.com/'],
      ['config', '--global', 'alias.st', 'status'],
    ];
    expect(await step(...commands)).toBeNull();
    expect(await git.out(repo, ['config', '--local', '--get', 'core.hooksPath'])).toBe('.husky/_');
    expect(await git.out(repo, ['config', '--get', 'url.git@github.com:.insteadOf'])).toBe('https://github.com/');
    expect(await git.out(repo, ['remote', 'get-url', 'fork'])).toBe(`${OTHER}a.git`);
  });

  it.each<[string, string[], string[]]>([
    ['pushurl', ['config', 'remote.origin.pushurl', `${OTHER}a.git`], ['repo added remote.origin.pushurl true']],
    ['insteadOf', ['config', `url.${OTHER}.insteadOf`, 'https://git.example.test/'], ['repo added url.#.insteadof true']],
    ['pushInsteadOf', ['config', `url.${OTHER}.pushInsteadOf`, 'https://git.example.test/'], ['repo added url.#.pushinsteadof true']],
  ])('thêm %s → gỡ, `origin` lại như cũ, trả thay đổi', async (_name, args, found) => {
    const before = await readOrigin(git, repo);
    expect(brief(await step(args))).toEqual(found);
    expect(await readOrigin(git, repo)).toEqual(before);
  });

  it('thêm file include có địa chỉ viết lại → gỡ include', async () => {
    const extra = path.join(tmp('include '), 'khác.cfg');
    fs.writeFileSync(extra, `[url "${OTHER}"]\n\tinsteadOf = https://git.example.test/\n`);
    expect(brief(await step(['config', 'include.path', extra]))).toEqual(['repo added include.path true']);
    expect(await readOrigin(git, repo)).toEqual({ fetch: [ORIGIN], push: [ORIGIN] });
  });

  it('đổi url, hay đổi ở cấu hình chung của máy → báo là chưa đặt lại; url lạ trong repo đã gỡ', async () => {
    expect(brief(await step(['remote', 'set-url', 'origin', `${OTHER}a.git`]))).toEqual(['repo changed remote.origin.url false']);
    expect(await readOrigin(git, repo)).toBeNull();
    await git.run(repo, ['config', 'remote.origin.url', ORIGIN]);
    expect(brief(await step(['config', '--global', `url.${OTHER}.insteadOf`, 'https://git.example.test/']))).toEqual(['global added url.#.insteadof false']);
  });

  it('repo không có `origin` và vẫn không có → không đổi', async () => {
    await git.run(repo, ['remote', 'remove', 'origin']);
    expect(await step(['config', 'core.hooksPath', '.husky'])).toBeNull();
  });
});

// AC-10-72 (F10 R2b): mốc địa chỉ `origin` của repo và lần so sau lệnh check. Git thật, lệnh chạy trong worktree liên kết như của session.
import fs from 'node:fs';
import path from 'node:path';
import type { GitConfigEnforceResult } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultGit, type GitClient, readOrigin, readOriginState, settleOrigin } from '../src/index.ts';
import { gitDirOf, initRepo, tmp } from './helpers.ts';

const ORIGIN = 'https://git.example.test/team/app.git';
const OTHER = 'https://khac.example.test/';
let git: GitClient;
let repo: string;
let global: string;
let worktree: string;
beforeEach(async () => {
  global = path.join(tmp('cấu hình chung '), 'gitconfig');
  fs.writeFileSync(global, '[user]\n\tname = T\n\temail = t@example.invalid\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', global);
  ({ git } = createDefaultGit({ emptyHooksDir: path.join(tmp('hooks '), 'empty'), passEnv: ['GIT_CONFIG_GLOBAL'] }));
  repo = tmp('theo dõi origin ');
  await initRepo(git, repo);
  await git.run(repo, ['remote', 'add', 'origin', ORIGIN]);
  worktree = path.join(tmp('cây '), 'w');
  await git.run(repo, ['worktree', 'add', '-q', '-b', 'aidev/a/1-x', worktree]);
});
afterEach(() => vi.unstubAllEnvs());

/** Lệnh chạy trong worktree của session, như check; trả kết quả so. */
async function step(...commands: string[][]): Promise<GitConfigEnforceResult | null> {
  const base = await readOriginState(git, gitDirOf(repo));
  for (const args of commands) await git.run(worktree, args);
  return (await settleOrigin(git, gitDirOf(repo), base)).result;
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

  it.each<[string, string[][]]>([
    ['xoá', [['remote', 'remove', 'origin']]],
    ['đổi tên', [['remote', 'rename', 'origin', 'cu']]],
    ['xoá rồi thêm lại với địa chỉ khác', [['remote', 'remove', 'origin'], ['remote', 'add', 'origin', `${OTHER}a.git`]]],
  ])('`origin` bị %s → có lại cả `remote.origin.fetch` như cũ', async (_name, commands) => {
    const fetch = ['+refs/heads/main:refs/remotes/origin/main', '+refs/heads/p3/*:refs/remotes/origin/p3/*'];
    await git.run(repo, ['config', '--unset-all', 'remote.origin.fetch']);
    for (const f of fetch) await git.run(repo, ['config', '--add', 'remote.origin.fetch', f]);
    expect(await step(...commands)).not.toBeNull();
    expect(await git.out(repo, ['remote', 'get-url', 'origin'])).toBe(ORIGIN);
    expect((await git.out(repo, ['config', '--local', '--get-all', 'remote.origin.fetch'])).split('\n')).toEqual(fetch);
  });

  it('chỉ `remote.origin.fetch` đổi → không tính là đổi, để nguyên; địa chỉ đổi mà `fetch` không mất → không thêm dòng', async () => {
    expect(await step(['config', 'remote.origin.fetch', '+refs/heads/a:refs/remotes/origin/a'])).toBeNull();
    await step(['remote', 'set-url', 'origin', `${OTHER}a.git`]);
    expect(await git.out(repo, ['config', '--local', '--get-all', 'remote.origin.fetch'])).toBe('+refs/heads/a:refs/remotes/origin/a');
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

  it.each<[string, string[][], string[]]>([
    ['đổi url', [['remote', 'set-url', 'origin', `https://dev:matkhau@khac.example.test/a.git?token=x`]], ['repo changed remote.origin.url true']],
    ['gỡ url', [['config', '--unset', 'remote.origin.url']], ['repo removed remote.origin.url true']],
    ['gỡ cả remote', [['remote', 'remove', 'origin']], ['repo removed remote.origin.url true']],
  ])('%s → trả lại đúng địa chỉ cũ, kể cả phần đăng nhập', async (_name, commands, found) => {
    const own = 'https://toi:cua-toi@git.example.test/team/app.git';
    await git.run(repo, ['remote', 'set-url', 'origin', own]);
    const r = await step(...commands);
    expect(brief(r)).toEqual(found);
    expect(r?.changes[0]).toMatchObject({ fromMemory: true });
    expect(await readOrigin(git, repo)).toEqual({ fetch: [own], push: [own] });
    expect(JSON.stringify(r)).not.toMatch(/matkhau|cua-toi|token=x/);
    expect(r?.droppedOrigin).toEqual(commands[0]?.includes('set-url') ? ['https://khac.example.test/a.git'] : undefined);
  });

  it('đặt địa chỉ ở cấu hình riêng của một worktree → tính là đổi, gỡ', async () => {
    const own = path.join(gitDirOf(worktree), 'config.worktree');
    expect(brief(await step(['config', '--file', own, 'remote.origin.pushurl', `${OTHER}a.git`]))).toEqual(['repo added remote.origin.pushurl true']);
    expect(await step(['config', '--file', own, 'core.sparseCheckout', 'true'])).toBeNull();
  });

  it('đổi ở cấu hình chung của máy → chỉ báo, không sửa; lần so sau không báo lại', async () => {
    const base = await readOriginState(git, gitDirOf(repo));
    await git.run(repo, ['config', '--global', `url.${OTHER}.insteadOf`, 'https://git.example.test/']);
    const first = await settleOrigin(git, gitDirOf(repo), base);
    expect(brief(first.result)).toEqual(['global added url.#.insteadof false']);
    expect(first.result?.droppedOrigin).toBeUndefined();
    expect(await git.out(repo, ['config', '--global', '--get', `url.${OTHER}.insteadOf`])).toBe('https://git.example.test/');
    expect((await settleOrigin(git, gitDirOf(repo), first.state)).result).toBeNull();
  });

  describe('`includeIf`: điều kiện chưa khớp ở đây', () => {
    const COND = 'includeIf.gitdir:/khong-co/.path';
    const file = (text: string): string => {
      const f = path.join(tmp('include '), 'khác.cfg');
      fs.writeFileSync(f, text);
      return f;
    };
    const REWRITE = `[url "${OTHER}"]\n\tinsteadOf = https://git.example.test/\n`;

    it('thêm khoá đó, thẳng hay trong file được kéo vào → luôn tính là đổi, gỡ', async () => {
      const extra = file(REWRITE);
      expect(brief(await step(['config', COND, extra]))).toEqual([`repo added ${COND.replace('includeIf', 'includeif')} true`]);
      const nested = file(`[includeIf "gitdir:/khong-co/"]\n\tpath = ${JSON.stringify(extra)}\n`);
      expect(brief(await step(['config', 'include.path', nested]))).toEqual(['repo added include.path true']);
      expect((await git.run(repo, ['config', '--local', '--get-regexp', '^include'], { okCodes: [1] })).stdout).toBe('');
    });

    it('đã có từ trước: file nó kéo vào thêm địa chỉ → tính là đổi; chỉ thêm khoá khác → không', async () => {
      const extra = file('[user]\n\tname = A\n');
      await git.run(repo, ['config', COND, extra]);
      expect(await step(['config', '--file', extra, 'core.hooksPath', '.husky'], ['config', 'url.git@github.com:.insteadOf', 'https://github.com/'])).toBeNull();
      expect(brief(await step(['config', '--file', extra, `url.${OTHER}.insteadOf`, 'https://git.example.test/']))).toEqual(['repo added url.#.insteadof true']);
    });

    it('đã có từ trước và đặt địa chỉ → mọi khoá địa chỉ đổi đều tính', async () => {
      await git.run(repo, ['config', COND, file(REWRITE)]);
      expect(await step(['config', 'core.hooksPath', '.husky'])).toBeNull();
      expect(brief(await step(['config', 'url.git@github.com:.insteadOf', 'https://github.com/']))).toEqual(['repo added url.#.insteadof true']);
    });
  });

  it('repo không có `origin` và vẫn không có → không đổi', async () => {
    await git.run(repo, ['remote', 'remove', 'origin']);
    expect(await step(['config', 'core.hooksPath', '.husky'])).toBeNull();
  });
});

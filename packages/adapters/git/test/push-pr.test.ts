import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkspaceError, createGitWorkspace, type GitClient } from '../src/index.ts';
import { makeKit, repoWithRemote, write } from './helpers.ts';

const reason = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

/** Repo có remote bare, một worktree `aidev/dev/1-x` có commit; đếm số lần `git push`. */
async function setup() {
  const { git: raw } = makeKit();
  let pushes = 0;
  const git: GitClient = {
    run: (cwd, args, opts) => {
      if (args.includes('push')) pushes++;
      return raw.run(cwd, args, opts);
    },
    out: (cwd, args, opts) => raw.out(cwd, args, opts),
  };
  const r = await repoWithRemote(git);
  await git.run(r.repo, ['push', '-q', 'origin', 'main']);
  pushes = 0;
  const ws = createGitWorkspace({ git });
  const wt = path.join(r.root, 'wt dev');
  await ws.addWorktree({ repo: r.repo, path: wt, branch: 'aidev/dev/1-x', startSha: r.base });
  write(wt, { 'a.ts': 'a\n' });
  const sha = (await ws.commitAll({ worktree: wt, message: 'a' })).sha ?? '';
  return { ...r, git, ws, wt, sha, pushes: () => pushes };
}

const remoteRefs = (git: GitClient, remote: string) => git.out(remote, ['for-each-ref', '--format=%(refname)', 'refs/heads/aidev']);

describe('adapters/git — push chỉ trong namespace của dev (F10 R7)', () => {
  it('AC-10-07, AC-10-14: từ chối main / master / develop, namespace khác, thiếu user, sai dạng — kể cả gọi trực tiếp', async () => {
    const t = await setup();
    const push = (branch: string, user?: string) =>
      t.ws.pushChecked({ worktree: t.wt, remote: 'origin', checkedSha: t.sha, branch, lfs: false, ...(user !== undefined ? { user } : {}) });
    for (const b of ['main', 'master', 'develop', 'aidev/b/7-sua-loi', 'aidev/dev', 'aidev/dev/x', 'aidev/dev/1-x/../../main']) {
      expect(await reason(push(b, 'dev'))).toBe('namespace_violation');
    }
    expect(await reason(push('aidev/dev/1-x'))).toBe('namespace_violation');
    expect(await reason(push('aidev/dev/1-x', ''))).toBe('namespace_violation');
    expect(t.pushes()).toBe(0);
    expect(await t.git.out(t.remote, ['rev-parse', 'main'])).toBe(t.base);
    expect(await remoteRefs(t.git, t.remote)).toBe('');

    expect(await push('aidev/dev/7-sua-loi', 'dev')).toEqual({ pushedSha: t.sha });
    expect(await remoteRefs(t.git, t.remote)).toBe('refs/heads/aidev/dev/7-sua-loi');
  }, 120_000);
});

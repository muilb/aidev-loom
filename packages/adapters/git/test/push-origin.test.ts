// F10 R5: ngay trước khi đẩy, `origin` phải còn đúng địa chỉ app đã ghi nhận. Cùng một chỗ cho commit của session (`pushChecked`, `pushContinued`)
// và commit PR bài học (`pushCommit`).
import path from 'node:path';
import type { ExpectedOrigin } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { readOrigin } from '../src/index.ts';
import { makeKit, repoWithRemote } from './helpers.ts';

const BRANCH = 'aidev/t/memory-1';

async function setup() {
  const { git, ws } = makeKit();
  const r = await repoWithRemote(git);
  const sha = await git.out(r.repo, ['rev-parse', 'HEAD']);
  const other = path.join(r.root, 'repo khac.git');
  await git.run(r.root, ['init', '-q', '--bare', other]);
  /** Như app: ghi nhận địa chỉ lúc này. */
  const kept = await readOrigin(git, r.repo);
  const expectOrigin: ExpectedOrigin = { matches: (at) => JSON.stringify([at.fetch, at.push]) === JSON.stringify([kept?.fetch, kept?.push]), fix: 'Cách sửa.' };
  const refs = (bare: string) => git.out(bare, ['for-each-ref', '--format=%(refname)']);
  return { git, ws, ...r, sha, other, expectOrigin, refs };
}

describe('kiểm origin trước khi đẩy (F10 R5)', () => {
  it.each<[string, string[]]>([
    ['thêm một địa chỉ', ['--add', 'remote.origin.url']],
    ['đổi địa chỉ đẩy lên', ['remote.origin.pushurl']],
    ['đổi địa chỉ', ['remote.origin.url']],
  ])('%s → không đẩy gì lên repo nào, lỗi remote_changed có cách sửa; trả lại như cũ thì đẩy được', async (_name, args) => {
    const s = await setup();
    await s.ws.createBranchAt({ repo: s.repo, branch: BRANCH, sha: s.sha });
    await s.git.run(s.repo, ['config', ...args, s.other]);
    const push = () => s.ws.pushCommit({ repo: s.repo, remote: 'origin', branch: BRANCH, user: 't', checkedSha: s.sha, expectOrigin: s.expectOrigin });
    await expect(push()).rejects.toMatchObject({ reason: 'remote_changed', message: expect.stringContaining('Cách sửa.') as string });
    expect([await s.refs(s.other), await s.refs(s.remote)]).toEqual(['', '']);
    await s.git.run(s.repo, ['config', '--unset-all', args.at(-1) === 'remote.origin.url' ? 'remote.origin.url' : args[0] ?? '']);
    await s.git.run(s.repo, ['config', 'remote.origin.url', s.remote]);
    await push();
    expect(await s.refs(s.remote)).toBe(`refs/heads/${BRANCH}`);
    expect(await s.refs(s.other)).toBe('');
  });

  it('commit của session cũng vậy; không có gì để so thì đẩy như trước', async () => {
    const s = await setup();
    const branch = 'aidev/t/1-sua';
    await s.git.run(s.repo, ['config', '--add', 'remote.origin.url', s.other]);
    const push = (expectOrigin?: ExpectedOrigin) => s.ws.pushChecked({ worktree: s.repo, remote: 'origin', checkedSha: s.sha, branch, lfs: false, user: 't', expectOrigin });
    await expect(push(s.expectOrigin)).rejects.toMatchObject({ reason: 'remote_changed' });
    expect([await s.refs(s.other), await s.refs(s.remote)]).toEqual(['', '']);
    const cont = s.ws.pushContinued({ worktree: s.repo, continues: { prUrl: 'https://github.com/o/r/pull/1', branch, sha: s.sha }, checkedSha: s.sha, user: 't', lfs: false, expectOrigin: s.expectOrigin });
    await expect(cont).rejects.toMatchObject({ reason: 'remote_changed' });
    await push();
    expect(await s.refs(s.other)).toBe(`refs/heads/${branch}`);
  });

  it('AC-10-71, F10 R9: xoá branch trên remote: nơi đẩy lên đổi sang repo khác → không xoá gì ở repo nào, remote_changed; trả lại thì xoá được', async () => {
    const s = await setup();
    const branch = 'aidev/t/2-cu';
    for (const bare of [s.remote, s.other]) await s.git.run(s.repo, ['push', '-q', bare, `${s.sha}:refs/heads/${branch}`]);
    await s.git.run(s.repo, ['config', 'remote.origin.pushurl', s.other]);
    const del = () => s.ws.deleteRemoteBranches({ repo: s.repo, user: 't', branches: [branch], expectOrigin: s.expectOrigin });
    await expect(del()).rejects.toMatchObject({ reason: 'remote_changed', message: expect.stringContaining('Cách sửa.') as string });
    expect([await s.refs(s.remote), await s.refs(s.other)]).toEqual([`refs/heads/${branch}`, `refs/heads/${branch}`]);
    await s.git.run(s.repo, ['config', '--unset', 'remote.origin.pushurl']);
    expect(await del()).toEqual({ deleted: [branch], failed: [] });
    expect([await s.refs(s.remote), await s.refs(s.other)]).toEqual(['', `refs/heads/${branch}`]);
  });
});

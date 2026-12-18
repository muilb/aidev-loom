// Review #261 follow-up: bản nhóm đọc ở `refs/remotes/origin/<b>` (02 §3.9). Git thật:
// - `rev-parse` DWIM: thiếu `refs/remotes/origin/<b>` thì tìm tiếp `refs/heads/refs/remotes/origin/<b>` / tag cùng tên,
//   tức branch / tag local mà agent tạo được → `commitOf` phải đọc đúng tên (`show-ref --verify`).
// - Symref `refs/remotes/origin/HEAD` trỏ sang branch local → không phải bản nhóm.
// - `git replace <commit nhóm> <commit tự do>` đổi nội dung mọi lần đọc → engine luôn đặt `core.useReplaceRefs=false`.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitOf, readFileAt, treeHasPath } from '../src/index.ts';
import { initRepo, makeKit, tmp } from './helpers.ts';

const FILE = '.aidev/project.yaml';

/** Repo có commit nhóm (có file ràng buộc) và commit tự do (xoá file); `refs/remotes/origin/main` = commit nhóm. */
async function setup() {
  const { git } = makeKit();
  const repo = path.join(tmp(), 'repo');
  const team = await initRepo(git, repo, { [FILE]: 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n' });
  await git.run(repo, ['rm', '-q', FILE]);
  await git.run(repo, ['commit', '-q', '-m', 'xoá ràng buộc']);
  const free = await git.out(repo, ['rev-parse', 'HEAD']);
  await git.run(repo, ['update-ref', 'refs/remotes/origin/main', team]);
  return { git, repo, team, free };
}

describe('commitOf đọc đúng tên ref đầy đủ (review #261 follow-up)', () => {
  it.each(['branch', 'tag'] as const)('%s local tên refs/remotes/origin/feature khi origin/feature vắng → null, không đọc nhầm', async (kind) => {
    const { git, repo, free } = await setup();
    await git.run(repo, [kind, 'refs/remotes/origin/feature', free]);
    // DWIM của rev-parse tìm ra ref local (lỗ thật).
    expect(await git.out(repo, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/feature^{commit}'])).toBe(free);
    expect(await commitOf(git, repo, 'refs/remotes/origin/feature')).toBeNull();
    // Branch local cũng vậy: thiếu refs/heads/x thì không lấy refs/heads/refs/heads/x.
    await git.run(repo, ['branch', 'refs/heads/ghost', free]);
    expect(await commitOf(git, repo, 'refs/heads/ghost')).toBeNull();
  }, 60_000);

  it('ref có thật vẫn đọc được (cả symref origin/HEAD trỏ trong refs/remotes/origin/)', async () => {
    const { git, repo, team } = await setup();
    expect(await commitOf(git, repo, 'refs/remotes/origin/main')).toBe(team);
    expect(await commitOf(git, repo, 'refs/heads/main')).not.toBeNull();
    await git.run(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    expect(await commitOf(git, repo, 'refs/remotes/origin/HEAD')).toBe(team);
    expect(await commitOf(git, repo, team)).toBe(team);
    expect(await commitOf(git, repo, 'HEAD')).not.toBeNull();
  }, 60_000);

  it('symref refs/remotes/origin/HEAD trỏ sang branch local → null', async () => {
    const { git, repo, free } = await setup();
    await git.run(repo, ['branch', 'free', free]);
    await git.run(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/free']);
    expect(await commitOf(git, repo, 'refs/remotes/origin/HEAD')).toBeNull();
  }, 60_000);

  it('git replace commit nhóm bằng commit tự do → engine vẫn đọc cây thật của commit nhóm', async () => {
    const { git, repo, team, free } = await setup();
    await git.run(repo, ['replace', team, free]);
    // git không có core.useReplaceRefs=false thì đọc ra cây của commit tự do (lỗ thật).
    const plain = await git.run(repo, ['-c', 'core.useReplaceRefs=true', 'ls-tree', '--name-only', '-r', team], { okCodes: [0] });
    expect(plain.stdout).not.toContain(FILE);
    expect(await treeHasPath(git, repo, team, FILE)).toBe(true);
    expect(await readFileAt(git, repo, team, FILE)).toEqual({ text: expect.stringContaining('decisions: deny') });
  }, 60_000);
});

// Lấy commit của một PR về để tạo worktree (F10 R18; T-10-57), git thật với remote bare: `refs/pull/<số>/head` như GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { type GitClient, createSessionWorktree, resumeSessionWorktree, WorkspaceError } from '../src/index.ts';
import { initRepo, type Kit, makeKit, repoWithRemote, tmp, write } from './helpers.ts';

/** PR #7 (một commit) nhắm tới `release`; sau đó `release` có thêm commit của người khác. Repo của dev chưa biết gì về cả hai. */
async function withPr(git: GitClient, files: Record<string, string> = { 'pr.txt': 'của PR\n' }, links = false) {
  const r = await repoWithRemote(git, { 'a.txt': 'gốc\n' });
  const at = (args: string[]) => git.run(r.repo, args);
  await at(['push', '-q', 'origin', 'main', 'main:release']);
  const other = path.join(r.root, 'người khác');
  await git.run(r.root, ['clone', '-q', '-b', 'release', r.remote, other]);
  await git.run(other, ['config', 'user.name', 'O']);
  await git.run(other, ['config', 'user.email', 'o@example.invalid']);
  const commit = async (changed: Record<string, string>, ref: string) => {
    write(other, changed);
    await git.run(other, ['add', '-A']);
    await git.run(other, ['commit', '-q', '-m', 'c']);
    await git.run(other, ['push', '-q', '--recurse-submodules=no', '--no-verify', 'origin', `HEAD:${ref}`]);
    return git.out(other, ['rev-parse', 'HEAD']);
  };
  if (links) {
    const lib = path.join(r.root, 'lib');
    await initRepo(git, lib);
    await git.run(other, ['submodule', 'add', '-q', lib, 'sub']);
  }
  const headSha = await commit(files, 'refs/pull/7/head');
  await git.run(other, ['checkout', '-q', '-B', 'release', r.base]);
  await commit({ 'khac.txt': 'của người khác\n' }, 'refs/heads/release');
  const refs = () => git.out(r.repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/aidev']);
  return { ...r, other, commit, headSha, refs, req: { repo: r.repo, number: 7, headSha, targetBranch: 'release' } };
}

const reason = (p: Promise<unknown>) => p.then(() => 'xong', (e: unknown) => (e instanceof WorkspaceError ? e.reason : String(e)));
const kit = (): Kit => makeKit();

it('AC-10-45: lấy đúng commit cuối của PR, so với điểm rẽ khỏi branch nó nhắm tới dù branch đó đã đi tiếp; ref của app giữ commit', async () => {
  const { git, ws } = kit();
  const t = await withPr(git);
  expect(await ws.fetchPrHead(t.req)).toEqual({ baseSha: t.base });
  expect(await t.refs()).toBe(`refs/aidev/pr/${t.headSha} ${t.headSha}`);
  expect(await git.out(t.repo, ['diff', '--name-only', t.base, t.headSha])).toBe('pr.txt');
  // Repo của dev giữ nguyên branch đang mở.
  expect(await git.out(t.repo, ['for-each-ref', '--format=%(refname)', 'refs/heads'])).toBe('refs/heads/main');
}, 60_000);

it('AC-10-48: PR đã có commit mới → `moved`, không giữ gì; ref giữ cho session trước còn nguyên', async () => {
  const { git, ws } = kit();
  const t = await withPr(git);
  await ws.fetchPrHead(t.req);
  await git.run(t.other, ['checkout', '-q', '--detach', t.headSha]);
  const next = await t.commit({ 'pr.txt': 'bản hai\n' }, 'refs/pull/7/head');
  expect(await ws.fetchPrHead(t.req)).toEqual({ moved: true });
  expect(await t.refs()).toBe(`refs/aidev/pr/${t.headSha} ${t.headSha}`);
  expect(await ws.fetchPrHead({ ...t.req, headSha: next })).toEqual({ baseSha: t.base });
  await ws.dropPrHeads({ repo: t.repo, keep: new Set([next]) });
  expect(await t.refs()).toBe(`refs/aidev/pr/${next} ${next}`);
  await ws.dropPrHeads({ repo: t.repo, keep: new Set() });
  expect(await t.refs()).toBe('');
}, 60_000);

it('PR không có, branch đích không có → fetch_failed; không có điểm rẽ, tham số sai → git_failed; không để lại ref', async () => {
  const { git, ws } = kit();
  const t = await withPr(git);
  expect(await reason(ws.fetchPrHead({ ...t.req, number: 8 }))).toBe('fetch_failed');
  expect(await reason(ws.fetchPrHead({ ...t.req, targetBranch: 'khong-co' }))).toBe('fetch_failed');
  for (const bad of [{ number: 0 }, { number: 1.5 }, { headSha: 'HEAD' }, { targetBranch: '--upload-pack=x' }]) expect(await reason(ws.fetchPrHead({ ...t.req, ...bad }))).toBe('git_failed');
  await git.run(t.other, ['checkout', '-q', '--orphan', 'le']);
  const orphan = await t.commit({ 'le.txt': 'x' }, 'refs/pull/9/head');
  expect(await reason(ws.fetchPrHead({ ...t.req, number: 9, headSha: orphan }))).toBe('git_failed');
  expect(await t.refs()).toBe('');
}, 60_000);

it('R18: worktree từ PR không tải submodule và file LFS, không đòi máy có git lfs; nhận lại được khi chạy lại', async () => {
  const { git, ws } = kit();
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 12\n`;
  const t = await withPr(git, { '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n*.ghi filter=ghi\n', 'x.bin': pointer, 'y.ghi': 'y\n' }, true);
  await ws.fetchPrHead(t.req);
  // Bộ lọc của git nhận đúng biến mà git lfs đọc để biết có tải hay không.
  const seen = path.join(t.root, 'smudge.txt').replaceAll('\\', '/');
  await git.run(t.repo, ['config', 'filter.ghi.smudge', `echo "$GIT_LFS_SKIP_SMUDGE" > '${seen}'; cat`]);
  const home = tmp('home ');
  const at = { repo: t.repo, aidevHome: home, sessionId: 'S1', startSha: t.headSha, noExtras: true };
  const wt = await createSessionWorktree(git, ws, { ...at, branch: 'aidev/dev/1-x' });
  expect(wt).toMatchObject({ headSha: t.headSha, lfs: false, submodules: false });
  expect(fs.readFileSync(path.join(wt.path, 'x.bin'), 'utf8')).toBe(pointer);
  expect(fs.readFileSync(seen, 'utf8').trim()).toBe('1');
  expect(fs.readdirSync(path.join(wt.path, 'sub'))).toEqual([]);
  expect(await resumeSessionWorktree(git, ws, { ...at, branchPrefix: 'aidev/dev/1-' })).toMatchObject({ headSha: t.headSha, lfs: false, submodules: false, branch: 'aidev/dev/1-x' });
}, 60_000);

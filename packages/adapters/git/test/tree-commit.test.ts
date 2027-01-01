// F15 R39: commit dựng thẳng trong kho git, branch PR bài học, và tìm PR đã có của một commit.
import fs from 'node:fs';
import path from 'node:path';
import { isOwnBranch, isOwnMemoryBranch } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { existingPrOf, type GitClient, memoryBranchName } from '../src/index.ts';
import { initRepo, makeKit, repoWithRemote, tmp, write } from './helpers.ts';

const identity = { name: 'Lê Bá', email: 'le@example.invalid' };
const MD = '.aidev/memory/bai.md';

async function setup(files: Record<string, string> = { 'a.ts': '1\n' }) {
  const { git, ws } = makeKit();
  const repo = tmp();
  const baseSha = await initRepo(git, repo, files);
  const commit = (path_: string, content: string, base = baseSha) => ws.commitFiles({ repo, baseSha: base, files: [{ path: path_, content }], message: 'Bài học', identity });
  return { git, ws, repo, baseSha, commit };
}

describe('commitFiles (F15 R39)', () => {
  it('AC-15-17: đúng từng byte dù máy đổi xuống dòng; không đụng thư mục, index và branch đang mở', async () => {
    const { git, ws, repo, baseSha, commit } = await setup({ 'a.ts': '1\n', '.gitattributes': '* text=auto\n' });
    write(repo, { 'a.ts': 'đang sửa\n', 'moi.ts': 'x\n' });
    await git.run(repo, ['add', 'moi.ts']);
    await git.run(repo, ['config', 'core.autocrlf', 'true']);
    const before = await git.out(repo, ['status', '--porcelain=v2', '--branch']);
    const text = '---\r\ntitle: 教訓\n---\nđoạn\r\n';
    const sha = await commit(MD, text);
    await ws.createBranchAt({ repo, branch: 'aidev/t/memory-1', sha });
    expect(await git.out(repo, ['status', '--porcelain=v2', '--branch'])).toBe(before);
    expect(fs.existsSync(path.join(repo, '.aidev'))).toBe(false);
    expect((await git.run(repo, ['show', `${sha}:${MD}`])).stdout).toBe(text);
    expect(await git.out(repo, ['diff', '--name-status', baseSha, sha])).toBe(`A\t${MD}`);
    expect(await git.out(repo, ['log', '-1', '--format=%an|%cn|%P|%B', sha])).toBe(`Lê Bá|Lê Bá|${baseSha}|Bài học`);
    await expect(ws.createBranchAt({ repo, branch: 'aidev/t/memory-1', sha: baseSha })).rejects.toThrow();
    expect(await git.out(repo, ['rev-parse', 'aidev/t/memory-1'])).toBe(sha);
  });

  it('thư mục trong repo là liên kết, hay tên khác mỗi chữ hoa → từ chối, không có commit', async () => {
    const { git, repo, commit } = await setup();
    const withEntry = async (mode: string, at: string) => {
      const oid = await git.out(repo, ['hash-object', '-w', '--stdin'], { stdin: '../ngoai' });
      await git.run(repo, ['update-index', '--add', '--cacheinfo', `${mode},${oid},${at}`]);
      await git.run(repo, ['commit', '-q', '-m', 'x']);
      const sha = await git.out(repo, ['rev-parse', 'HEAD']);
      await git.run(repo, ['rm', '-q', '--cached', at]);
      await git.run(repo, ['commit', '-q', '-m', 'bỏ']);
      return sha;
    };
    for (const [mode, at] of [['120000', '.aidev'], ['120000', '.aidev/memory'], ['120000', MD], ['100644', '.AIDEV'], ['100644', '.aidev/memory/BAI.md'],
      ['100644', '.AIDEV/memory/khac.md'], ['100644', '.aidev/Memory/khac.md'], ['100644', '.aidev/Memory/sau/khac.md'], ['100644', `${MD}/x.md`]] as const) {
      await expect(withEntry(mode, at).then((base) => commit(MD, 'x\n', base)), at).rejects.toThrow('Không ghi được');
    }
    for (const bad of ['../x.md', '/x.md', 'a//b.md', 'a/./b.md', 'a\\b.md']) await expect(commit(bad, 'x\n'), bad).rejects.toThrow('không hợp lệ');
  });
});

describe('branch PR bài học', () => {
  it('số nhỏ nhất chưa dùng ở local và trên origin; không lẫn với branch của session', async () => {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const sha = await git.out(repo, ['rev-parse', 'HEAD']);
    await ws.createBranchAt({ repo, branch: 'aidev/t/memory-2', sha });
    await git.run(repo, ['push', '-q', 'origin', `${sha}:refs/heads/aidev/t/memory-3`]);
    expect(await memoryBranchName(git, { repo, user: 't', from: 1 })).toBe('aidev/t/memory-1');
    expect(await memoryBranchName(git, { repo, user: 't', from: 2 })).toBe('aidev/t/memory-4');
    expect([isOwnMemoryBranch('aidev/t/memory-4', 't'), isOwnMemoryBranch('aidev/t/memory-4', 'khac'), isOwnBranch('aidev/t/memory-4', 't')]).toEqual([true, false, false]);
  });

  it('pushCommit: branch local đã bị đổi, hay branch của người khác → không đẩy', async () => {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const sha = await git.out(repo, ['rev-parse', 'HEAD']);
    const push = (branch: string, user: string) => ws.pushCommit({ repo, remote: 'origin', branch, user, checkedSha: sha });
    await expect(push('aidev/t/memory-1', 't')).rejects.toMatchObject({ reason: 'head_mismatch' });
    await ws.createBranchAt({ repo, branch: 'aidev/t/memory-1', sha });
    await expect(push('aidev/t/memory-1', 'khac')).rejects.toMatchObject({ reason: 'namespace_violation' });
    await push('aidev/t/memory-1', 't');
    await push('aidev/t/memory-1', 't');
    expect(await git.out(repo, ['ls-remote', 'origin', 'refs/heads/aidev/t/memory-1'])).toContain(sha);
  });
});

describe('existingPrOf', () => {
  const sha = 'a'.repeat(40);
  const client = (url: string, list: string): { git: GitClient; asked: string[] } => {
    const asked: string[] = [];
    const out = (_cwd: string, args: readonly string[]) => (asked.push(args.join(' ')), Promise.resolve(args[0] === 'remote' ? url : list));
    return { git: { out, run: () => Promise.reject(new Error('không gọi')) }, asked };
  };

  it('GitHub, GitLab: link PR của đúng commit; commit khác, host khác → null', async () => {
    const gh = client('git@github.example:o/r.git', `${'b'.repeat(40)}\trefs/pull/7/head\n${sha}\trefs/pull/12/head`);
    expect(await existingPrOf(gh.git, { repo: '.', sha })).toBe('https://github.example/o/r/pull/12');
    expect(await existingPrOf(gh.git, { repo: '.', sha: 'c'.repeat(40) })).toBeNull();
    const gl = client('https://gitlab.example/nhom/con/r.git', `${sha}\trefs/merge-requests/3/head`);
    expect(await existingPrOf(gl.git, { repo: '.', sha })).toBe('https://gitlab.example/nhom/con/r/-/merge_requests/3');
    const other = client('https://git.example/o/r', `${sha}\trefs/pull/1/head`);
    expect(await existingPrOf(other.git, { repo: '.', sha, host: 'other' })).toBeNull();
    expect(other.asked).toHaveLength(1);
  });
});

describe('dropUnusedBranch (F15 R39)', () => {
  const B = 'aidev/t/memory-1';
  async function made() {
    const { git, ws } = makeKit();
    const { repo } = await repoWithRemote(git);
    const baseSha = await git.out(repo, ['rev-parse', 'HEAD']);
    const sha = await ws.commitFiles({ repo, baseSha, files: [{ path: MD, content: 'x\n' }], message: 'Bài học', identity });
    await ws.createBranchAt({ repo, branch: B, sha });
    const has = async () => (await git.out(repo, ['for-each-ref', '--format=%(refname:short)', `refs/heads/${B}`])) === B;
    return { git, ws, repo, baseSha, sha, has, drop: () => ws.dropUnusedBranch({ repo, branch: B, sha }) };
  }

  it('chưa ai dùng → xoá đúng branch đó; gọi lại vẫn coi là xong', async () => {
    const t = await made();
    await t.ws.createBranchAt({ repo: t.repo, branch: 'aidev/t/memory-2', sha: t.baseSha });
    expect([await t.drop(), await t.has(), await t.drop()]).toEqual([true, false, true]);
    expect(await t.git.out(t.repo, ['rev-parse', 'aidev/t/memory-2'])).toBe(t.baseSha);
  });

  type Made = Awaited<ReturnType<typeof made>>;
  it.each<[string, (t: Made) => Promise<unknown>]>([
    ['có commit mới trên branch', async ({ git, repo, sha }) => {
      const next = await git.out(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit-tree', `${sha}^{tree}`, '-p', sha, '-m', 'thêm']);
      return git.run(repo, ['update-ref', `refs/heads/${B}`, next]);
    }],
    ['branch đã trỏ về chỗ khác', ({ git, repo, baseSha }) => git.run(repo, ['update-ref', `refs/heads/${B}`, baseSha])],
    ['có branch khác tách từ đó', ({ git, repo, sha }) => git.run(repo, ['update-ref', 'refs/heads/cua-toi', sha])],
    ['có tag ở commit đó', ({ git, repo, sha }) => git.run(repo, ['update-ref', 'refs/tags/giu', sha])],
    ['đang mở ở worktree khác', ({ git, repo }) => git.run(repo, ['worktree', 'add', '-q', `${tmp()}/wt`, B])],
    ['worktree đang đứng ở commit đó, không theo branch', ({ git, repo }) => git.run(repo, ['worktree', 'add', '-q', '--detach', `${tmp()}/wt`, B])],
    ['lần đẩy báo hỏng nhưng đã tới origin', async ({ git, repo, sha }) => {
      await git.run(repo, ['push', '-q', 'origin', `${sha}:refs/heads/${B}`]);
      await git.run(repo, ['update-ref', '-d', `refs/remotes/origin/${B}`]);
    }],
    ['không hỏi được origin', ({ git, repo }) => git.run(repo, ['remote', 'set-url', 'origin', `${tmp()}/khong-co`])],
  ])('%s → giữ nguyên', async (_why, use) => {
    const t = await made();
    await use(t);
    const before = await t.git.out(t.repo, ['rev-parse', B]);
    expect([await t.drop(), await t.has(), await t.git.out(t.repo, ['rev-parse', B])]).toEqual([false, true, before]);
  });
});

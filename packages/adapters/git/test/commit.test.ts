import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WorkspaceError, commitMessage, type GitClient, type GitWorkspace } from '../src/index.ts';
import { makeKit, repoWithRemote, write } from './helpers.ts';

const identity = { name: 'Lê Văn Dev', email: 'dev@example.invalid' };
const trailers = [
  { key: 'Aidev-Session', value: 'ses_01' },
  { key: 'Aidev-Workflow', value: 'implement@1a2b3c4d' },
  { key: 'AI-Agent', value: 'claude/claude-opus' },
  { key: 'AI-Agent', value: 'openai/gpt' },
] as const;

async function session(git: GitClient, ws: GitWorkspace, branch: string) {
  const { root, repo, base } = await repoWithRemote(git);
  const wt = path.join(root, 'wt phiên');
  await ws.addWorktree({ repo, path: wt, branch, startSha: base });
  return { root, repo, base, wt };
}

const reasonOf = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

describe('adapters/git — git.commit của session (F10 R4)', () => {
  it('AC-10-16 (adapter): commit có tác giả là dev và đủ trailer, mỗi agent một dòng; không hook, không ký', async () => {
    const { git, ws } = makeKit();
    const { root, base, wt } = await session(git, ws, 'aidev/dev/1-them-a');
    // Hook do agent cài không được chạy (R2): nếu chạy sẽ ghi file đánh dấu và chặn commit.
    const marker = path.join(root, 'hook-ran.txt').replace(/\\/g, '/');
    const hooks = path.join(await git.out(wt, ['rev-parse', '--git-common-dir']), 'hooks');
    write(path.resolve(wt, hooks), { 'pre-commit': `#!/bin/sh\necho ran > "${marker}"\nexit 1\n` });
    write(wt, { 'src/a.ts': 'export const a = 1;\n' });

    const { sha } = await ws.commit({ worktree: wt, message: 'feat: thêm a\n\n# không phải comment\n', identity, trailers, baseSha: base });
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await git.out(wt, ['log', '-1', '--format=%an <%ae>|%cn <%ce>'])).toBe(
      'Lê Văn Dev <dev@example.invalid>|Lê Văn Dev <dev@example.invalid>',
    );
    const parsed = await git.out(wt, ['log', '-1', '--format=%(trailers:only,unfold)']);
    expect(parsed.split('\n')).toEqual([
      'Aidev-Session: ses_01',
      'Aidev-Workflow: implement@1a2b3c4d',
      'AI-Agent: claude/claude-opus',
      'AI-Agent: openai/gpt',
    ]);
    expect(await git.out(wt, ['log', '-1', '--format=%B'])).toContain('# không phải comment');
    expect(await git.out(wt, ['log', '-1', '--format=%G?'])).toBe('N');
    expect(fs.existsSync(marker)).toBe(false);
  }, 60_000);

  it('R4: không có thay đổi → sha null; danh tính thiếu / sai → lỗi, không có danh tính dự phòng', async () => {
    const { git, ws } = makeKit();
    const { base, wt } = await session(git, ws, 'aidev/dev/2-rong');
    expect(await ws.commit({ worktree: wt, message: 'x', identity, trailers: [], baseSha: base })).toEqual({ sha: null });
    write(wt, { 'b.txt': 'b' });
    for (const bad of [
      { name: '', email: 'a@b' },
      { name: 'A', email: ' ' },
      { name: 'A\nB', email: 'a@b' },
      { name: 'A', email: '<a@b>' },
    ]) {
      expect(await reasonOf(ws.commit({ worktree: wt, message: 'x', identity: bad, trailers: [], baseSha: base }))).toBe('git_failed');
    }
    expect(await git.out(wt, ['rev-parse', 'HEAD'])).toBe(base);
  }, 60_000);

  it('AC-10-04: agent chạy git reset --hard <base~1> → commit kế tiếp base_not_ancestor', async () => {
    const { git, ws } = makeKit();
    const { repo, wt } = await session(git, ws, 'aidev/dev/3-reset');
    // base có cha để reset về base~1
    write(wt, { 'c.txt': 'c' });
    const base2 = (await ws.commit({ worktree: wt, message: 'c', identity, trailers: [], baseSha: await git.out(repo, ['rev-parse', 'main']) })).sha ?? '';
    await git.run(wt, ['reset', '-q', '--hard', `${base2}~1`]);
    write(wt, { 'd.txt': 'd' });
    expect(await reasonOf(ws.commit({ worktree: wt, message: 'd', identity, trailers: [], baseSha: base2 }))).toBe('base_not_ancestor');
    expect(await reasonOf(ws.commit({ worktree: wt, message: 'd', identity, trailers: [], baseSha: 'e'.repeat(40) }))).toBe('base_not_ancestor');
  }, 60_000);

  it('AC-10-11: index.lock của process ngoài → thử lại 3 lần rồi lock_busy; file .lock vẫn còn nguyên', async () => {
    const retries: number[] = [];
    const { git, ws } = makeKit({ lockRetryDelaysMs: [10, 20, 40], onLockRetry: (n) => retries.push(n) });
    const { base, wt } = await session(git, ws, 'aidev/dev/4-lock');
    const lock = path.join(await git.out(wt, ['rev-parse', '--absolute-git-dir']), 'index.lock');
    fs.writeFileSync(lock, 'process ngoài');
    write(wt, { 'e.txt': 'e' });
    expect(await reasonOf(ws.commit({ worktree: wt, message: 'e', identity, trailers, baseSha: base }))).toBe('lock_busy');
    expect(retries).toEqual([1, 2, 3]);
    expect(fs.readFileSync(lock, 'utf8')).toBe('process ngoài');
  }, 60_000);

  it('commitMessage: một khối trailer cuối; trailer xuống dòng hoặc message rỗng → lỗi', () => {
    expect(commitMessage('feat: a  \n\n', [{ key: 'Aidev-Session', value: ' s1 ' }])).toBe('feat: a\n\nAidev-Session: s1\n');
    expect(commitMessage('feat: a', [])).toBe('feat: a\n');
    expect(() => commitMessage('a', [{ key: 'AI-Agent', value: 'x\nAidev-Session: giả' }])).toThrow(WorkspaceError);
    expect(() => commitMessage('a', [{ key: 'Khác' as 'AI-Agent', value: 'x' }])).toThrow(WorkspaceError);
    expect(() => commitMessage(' \n', [])).toThrow(WorkspaceError);
  });
});

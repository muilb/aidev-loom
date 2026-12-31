// T-10-35 (F10 R8b, R11, R12): một lần đọc PR gồm góp ý, commit không do app đẩy và số lượt còn lại, trên remote thật (bare).
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type GhClient, createGitWorkspace } from '../src/index.ts';
import { makeKit, repoWithRemote, tmp, write } from './helpers.ts';

const BRANCH = 'aidev/an/12-sua';
const page = { pageInfo: { hasPreviousPage: false }, nodes: [] };

async function kit() {
  const { git } = makeKit();
  const { repo, remote } = await repoWithRemote(git);
  await git.run(repo, ['push', '-q', 'origin', 'main']);
  await git.run(repo, ['checkout', '-q', '-b', BRANCH]);
  write(repo, { 'src/a.ts': '1' });
  await git.run(repo, ['add', '-A']);
  await git.run(repo, ['commit', '-q', '-m', 'app']);
  await git.run(repo, ['push', '-q', 'origin', BRANCH]);
  const pushedSha = await git.out(repo, ['rev-parse', 'HEAD']);
  // `origin` phải là địa chỉ GitHub thì mới đọc PR; git vẫn ra repo bare ở máy.
  await git.run(repo, ['config', 'remote.origin.url', 'https://github.com/team/app.git']);
  await git.run(repo, ['config', `url.${remote.replaceAll('\\', '/')}.insteadOf`, 'https://github.com/team/app.git']);
  const pr = { state: 'OPEN', isCrossRepository: false, headRefName: BRANCH, headRefOid: pushedSha, updatedAt: '2026-12-30T01:00:00Z', author: null, latestOpinionatedReviews: null, reviews: page, comments: page, reviewThreads: page };
  const seen: unknown[] = [];
  const gh: GhClient = {
    run: async (_cwd, _args, o) => {
      seen.push(o?.signal);
      const rateLimit = { cost: 1, remaining: 10, limit: 5000, resetAt: '2026-12-30T02:00:00Z' };
      return { outcome: 'exited', exitCode: 0, stdout: JSON.stringify({ data: { rateLimit, repository: { pullRequest: pr } } }), stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' } satisfies ProcessResult;
    },
  };
  const signal = new AbortController().signal;
  const ws = createGitWorkspace({ git, gh });
  return { git, remote, repo, pr, pushedSha, seen, signal, read: () => ws.watchPr({ repo, prUrl: 'https://github.com/team/app/pull/7', pushedSha, baseBranch: 'main', signal }) };
}

/** Người khác đẩy thêm vào branch của PR từ máy của họ. */
async function reviewerPushes(k: Awaited<ReturnType<typeof kit>>): Promise<string> {
  const other = path.join(tmp(), 'máy người review');
  await k.git.run(k.repo, ['clone', '-q', k.remote, other]);
  await k.git.run(other, ['checkout', '-q', BRANCH]);
  write(other, { 'package.json': '{}' });
  await k.git.run(other, ['add', '-A']);
  await k.git.run(other, ['-c', 'user.name=Bình', '-c', 'user.email=b@example.invalid', 'commit', '-q', '-m', 'gợi ý']);
  await k.git.run(other, ['push', '-q', 'origin', BRANCH]);
  return k.git.out(other, ['rev-parse', 'HEAD']);
}

describe('adapters/git — watchPr (T-10-35)', () => {
  it('AC-10-43: commit của người review chưa có trong kho → tự lấy về rồi tính; trả kèm số lượt còn lại', async () => {
    const k = await kit();
    expect(await k.read()).toMatchObject({ reading: { headSha: k.pushedSha }, foreign: null, newPrReason: null, rate: { remaining: 10 } });
    k.pr.headRefOid = await reviewerPushes(k);
    expect(await k.read()).toMatchObject({ foreign: { count: 1, authors: [{ name: 'Bình', bot: false }], files: [{ path: 'package.json', flagged: true }] }, newPrReason: null });
    expect(k.seen).toEqual([k.signal, k.signal]);
  }, 60_000);

  it('PR đã đóng → không hỏi commit; không lấy được commit về → vẫn trả góp ý, chỉ khoá "Sửa tiếp"', async () => {
    const k = await kit();
    k.pr.headRefOid = 'b'.repeat(40);
    k.pr.state = 'CLOSED';
    expect(await k.read()).toMatchObject({ reading: { state: 'closed' }, foreign: null });
    k.pr.state = 'OPEN';
    expect(await k.read()).toMatchObject({ reading: { state: 'open' }, newPrReason: 'pr_commit_missing' });
    k.pr.headRefName = 'aidev/an/khong-co';
    expect(await k.read()).toMatchObject({ reading: { state: 'open', headSha: 'b'.repeat(40) }, foreign: null, newPrReason: 'pr_commit_missing', rate: { remaining: 10 } });
  }, 60_000);
});

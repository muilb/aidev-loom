// T-10-38 (F10 R8b, R7; INV-06): đẩy tiếp vào PR đang review với git thật và remote bare; `gh` giả chỉ trả trạng thái PR.
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createGitWorkspace, type GhClient, WorkspaceError } from '../src/index.ts';
import { makeKit, repoWithRemote, write } from './helpers.ts';

const BRANCH = 'aidev/dev/1-x';
const URL_PR = 'https://github.com/team/app/pull/7';

/** PR ở `BRANCH` có một commit của app; session sửa có worktree và branch riêng, tách từ commit đó, đã thêm một commit. */
async function setup() {
  const { git } = makeKit();
  const r = await repoWithRemote(git);
  await git.run(r.repo, ['push', '-q', 'origin', 'main']);
  const pr: { state: string; headRefName: string; isCrossRepository: boolean; answer?: Partial<ProcessResult>; onRead?: () => Promise<void> } = { state: 'OPEN', headRefName: BRANCH, isCrossRepository: false };
  const calls: (readonly string[])[] = [];
  const gh: GhClient = {
    run: async (_cwd, args) => {
      calls.push(args);
      await pr.onRead?.();
      return { outcome: 'exited', exitCode: 0, stdout: JSON.stringify({ state: pr.state, headRefName: pr.headRefName, isCrossRepository: pr.isCrossRepository }), stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...pr.answer };
    },
  };
  const ws = createGitWorkspace({ git, gh });
  const tree = async (name: string, branch: string, startSha: string) => {
    const wt = path.join(r.root, name);
    await ws.addWorktree({ repo: r.repo, path: wt, branch, startSha });
    write(wt, { [`${name}.txt`]: 'x\n' });
    return { wt, sha: (await ws.commitAll({ worktree: wt, message: name })).sha ?? '' };
  };
  const old = await tree('cu', BRANCH, r.base);
  await ws.pushChecked({ worktree: old.wt, remote: 'origin', checkedSha: old.sha, branch: BRANCH, user: 'dev', lfs: false });
  const fix = await tree('sua', 'aidev/dev/2-sua', old.sha);
  /** Người khác đẩy thêm một commit vào branch của PR. */
  const someonePushes = async () => {
    write(old.wt, { 'khac.txt': 'x\n' });
    const sha = (await ws.commitAll({ worktree: old.wt, message: 'khác' })).sha ?? '';
    await git.run(old.wt, ['push', '-q', 'origin', `${sha}:refs/heads/${BRANCH}`]);
    return sha;
  };
  const refs = () => git.out(r.remote, ['for-each-ref', '--format=%(objectname) %(refname:short)', 'refs/heads/aidev']);
  const push = (over: { user?: string; branch?: string } = {}) =>
    ws.pushContinued({ worktree: fix.wt, continues: { prUrl: URL_PR, branch: over.branch ?? BRANCH, sha: old.sha }, checkedSha: fix.sha, user: over.user ?? 'dev', lfs: false });
  const refused = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(WorkspaceError);
    return (e as WorkspaceError).reason;
  };
  return { git, remote: r.remote, pr, calls, old, fix, someonePushes, refs, push, refused };
}

describe('adapters/git — pushContinued (T-10-38)', () => {
  it('AC-10-29, 31: đẩy vào đúng branch của PR, không lên branch riêng; chạy lại khi đã đẩy → không hỏi PR, không đẩy lần hai', async () => {
    const k = await setup();
    await k.push();
    expect(await k.refs()).toBe(`${k.fix.sha} ${BRANCH}`);
    expect(k.calls).toEqual([['pr', 'view', URL_PR, '--json', 'state,headRefName,isCrossRepository']]);
    // Trong lúc engine tắt PR đã được gộp: phần đã đẩy vẫn tính là đã đẩy.
    k.pr.state = 'MERGED';
    await k.push();
    expect(k.calls).toHaveLength(1);
  }, 120_000);

  it('AC-10-30: PR đã đóng, đã gộp, không đọc được → đúng lý do, không đẩy gì', async () => {
    const k = await setup();
    for (const state of ['CLOSED', 'MERGED']) {
      k.pr.state = state;
      expect(await k.refused(k.push())).toBe('pr_not_open');
    }
    for (const answer of [{ exitCode: 1 }, { stdout: '{hỏng' }, { stdout: '{}' }, { stdout: 'null' }, { stdout: '{"state":"OPEN"}' }, { outcome: 'timeout', exitCode: null }] satisfies Partial<ProcessResult>[]) {
      k.pr.answer = answer;
      expect(await k.refused(k.push())).toBe('pr_unreadable');
    }
    expect(await k.refs()).toBe(`${k.old.sha} ${BRANCH}`);
  }, 120_000);

  it('AC-10-30: link là PR của branch khác, hoặc PR đến từ repo khác → pr_branch_mismatch, không đẩy gì', async () => {
    const k = await setup();
    k.pr.headRefName = 'aidev/dev/9-khac';
    expect(await k.refused(k.push())).toBe('pr_branch_mismatch');
    Object.assign(k.pr, { headRefName: BRANCH, isCrossRepository: true });
    expect(await k.refused(k.push())).toBe('pr_branch_mismatch');
    expect(await k.refs()).toBe(`${k.old.sha} ${BRANCH}`);
  }, 120_000);

  it('AC-10-30: branch của PR có commit khác, kể cả ngay lúc đang hỏi PR, hoặc đã bị xoá → pr_head_moved, commit của họ còn nguyên', async () => {
    const k = await setup();
    let theirs = '';
    k.pr.onRead = async () => void (theirs ||= await k.someonePushes());
    expect(await k.refused(k.push())).toBe('pr_head_moved');
    expect(await k.refused(k.push())).toBe('pr_head_moved');
    expect(await k.refs()).toBe(`${theirs} ${BRANCH}`);
    await k.git.run(k.remote, ['update-ref', '-d', `refs/heads/${BRANCH}`]);
    expect(await k.refused(k.push())).toBe('pr_head_moved');
    expect(await k.refs()).toBe('');
  }, 120_000);

  it('R7: branch không phải của chính dev → từ chối trước khi hỏi PR', async () => {
    const k = await setup();
    expect(await k.refused(k.push({ user: 'nguoi-khac' }))).toBe('namespace_violation');
    expect(await k.refused(k.push({ branch: 'main' }))).toBe('namespace_violation');
    expect(k.calls).toEqual([]);
  }, 120_000);
});

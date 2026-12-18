// Bước `git.commit` (T-10-10, F10 R4, 02 §4, F10 §6) + bộ test contract step type (02 §4: abort ≤ 5 s, output đúng
// schema, không ghi ngoài workspace — bước chỉ gọi `ctx.git`). `ctx.git` là gateway giả; gateway thật + git thật ở
// `kernel/test/runner-git-gateway.test.ts`, `engine-host/test/session-git.test.ts`, `adapters/git/test/commit.test.ts`.
import { type GitCommitWith, GitCommitOutputSchema } from '@aidev/contracts';
import { GitGatewayError, type SessionWorkspace, type StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { BUILTIN_STEP_TYPES, gitCommitStep } from '../src/index.ts';

const SHA = 'c'.repeat(40);
const WS: SessionWorkspace = {
  path: 'C:/wt/S', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40), head: () => Promise.resolve(SHA), changedFiles: () => Promise.resolve([]),
};

/** `WorkspaceError` của `adapters/git` (steps không phụ thuộc adapter: chỉ cần `code` + `reason`). */
class FakeWorkspaceError extends Error {
  readonly code = 'workspace_error';
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

type Commit = (message: string, signal: AbortSignal) => Promise<{ sha: string | null }>;

function setup(commit: Commit, o: { ws?: SessionWorkspace | null; signal?: AbortSignal; message?: string } = {}) {
  const calls: string[] = [];
  const signal = o.signal ?? new AbortController().signal;
  const c: StepContext<GitCommitWith> = {
    ...NO_GATEWAYS,
    git: {
      ...NO_GATEWAYS.git,
      commit: (m) => {
        calls.push(m);
        return commit(m, signal);
      },
    },
    ...(o.ws === null ? {} : { workspace: o.ws ?? WS }),
    config: { message: o.message ?? 'Thêm validate email' },
    step: { id: 'commit', uses: 'git.commit', with: { message: '{{session.title}}' } } as unknown as StepContext['step'],
    session: { id: 'S', seq: 7, title: 'Thêm validate email', request: 'r', params: {}, iteration: 1, projectId: 'P' },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: { run: () => Promise.reject(new Error('không gọi agent')), noteRateLimited: () => {} },
    signal,
    sleep: () => Promise.resolve(),
  };
  return { c, calls };
}

/** Output của bước passed khớp `GitCommitOutputSchema` (02 §4 test contract); bước failed không có output. */
function assertContract(r: Awaited<ReturnType<typeof gitCommitStep.run>>): void {
  if (r.status === 'waiting') throw new Error('git.commit không chờ');
  if (r.status === 'passed') GitCommitOutputSchema.parse(r.output);
  else expect(r.output).toBeUndefined();
  expect(r.findings).toEqual([]);
}

describe('steps/git-commit (T-10-10)', () => {
  it('đăng ký: id git.commit, parseConfig theo GitCommitWithSchema (strict, cần message), resume được, lõi ghi head_before / head_after', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'git.commit')).toBe(gitCommitStep);
    expect(gitCommitStep.parseConfig({ message: 'feat: x' })).toEqual({ message: 'feat: x' });
    expect(() => gitCommitStep.parseConfig({})).toThrow();
    expect(() => gitCommitStep.parseConfig({ message: '' })).toThrow();
    expect(() => gitCommitStep.parseConfig({ message: 'x', amend: true })).toThrow();
    expect(gitCommitStep.defaults).toMatchObject({ resumable: true, writes: false, recordHead: true });
  });

  it('R4: commit với message đã render → passed, output {sha, empty: false}', async () => {
    const { c, calls } = setup(() => Promise.resolve({ sha: SHA }));
    const r = await gitCommitStep.run(c);
    assertContract(r);
    expect(r).toEqual({ status: 'passed', output: { sha: SHA, empty: false }, findings: [] });
    expect(calls).toEqual(['Thêm validate email']);
  });

  it('R4: không có thay đổi → passed, output {sha: null, empty: true}', async () => {
    const { c } = setup(() => Promise.resolve({ sha: null }));
    const r = await gitCommitStep.run(c);
    assertContract(r);
    expect(r).toEqual({ status: 'passed', output: { sha: null, empty: true }, findings: [] });
  });

  it('AC-10-04: baseSha không còn là tổ tiên HEAD (agent reset --hard base~1) → failed: workspace_error kèm lý do', async () => {
    const { c } = setup(() => Promise.reject(new FakeWorkspaceError('base_not_ancestor', 'baseSha không còn là tổ tiên của HEAD')));
    const r = await gitCommitStep.run(c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'workspace_error' });
    expect(r.status === 'failed' && r.message).toBe('[base_not_ancestor] baseSha không còn là tổ tiên của HEAD');
  });

  it('AC-10-16: thiếu danh tính dev (GitGatewayError config_error identity_missing) → failed: config_error; workspace_error của gateway giữ lý do', async () => {
    const a = setup(() => Promise.reject(new GitGatewayError('config_error', 'identity_missing', 'Thiếu danh tính git')));
    const r = await gitCommitStep.run(a.c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'config_error', message: '[identity_missing] Thiếu danh tính git' });
    const b = setup(() => Promise.reject(new GitGatewayError('workspace_error', 'pin_missing', 'workspace_json thiếu gitDir')));
    expect(await gitCommitStep.run(b.c)).toMatchObject({ status: 'failed', reason: 'workspace_error', message: '[pin_missing] workspace_json thiếu gitDir' });
  });

  it('lỗi lạ của gateway → internal_error; gateway trả sha sai dạng → internal_error', async () => {
    const a = setup(() => Promise.reject(new Error('boom')));
    expect(await gitCommitStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'internal_error', message: 'boom' });
    const b = setup(() => Promise.resolve({ sha: 'HEAD' }));
    const r = await gitCommitStep.run(b.c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'internal_error' });
  });

  it('session không có worktree → failed: config_error, không gọi ctx.git', async () => {
    const { c, calls } = setup(() => Promise.resolve({ sha: SHA }), { ws: null });
    expect(await gitCommitStep.run(c)).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(calls).toEqual([]);
  });

  it('02 §4 contract: huỷ trước khi chạy → interrupted, không commit; huỷ giữa lúc commit → interrupted trong ≤ 5 s', async () => {
    const pre = new AbortController();
    pre.abort();
    const a = setup(() => Promise.resolve({ sha: SHA }), { signal: pre.signal });
    expect(await gitCommitStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(a.calls).toEqual([]);

    const ac = new AbortController();
    // Gateway thật truyền signal tới adapter: lệnh git bị giết → promise reject.
    const b = setup((_m, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new FakeWorkspaceError('git_failed', 'killed')))), { signal: ac.signal });
    const started = Date.now();
    const p = gitCommitStep.run(b.c);
    ac.abort();
    const r = await p;
    expect(Date.now() - started).toBeLessThan(5000);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });
});

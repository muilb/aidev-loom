// Bước `git.pr` (T-10-11, F10 R5, R5b, R6; 02 §4, F10 §6) + bộ test contract step type (02 §4: abort ≤ 5 s, output đúng
// schema, không ghi ngoài workspace — bước chỉ gọi `ctx.git`). `ctx.git` là gateway giả; gateway thật ở
// `kernel/test/runner-git-gateway.test.ts`, engine thật + git thật + remote bare ở `engine-host/test/git-pr-flow.test.ts`.
import { type GitPrOutput, GitPrOutputSchema, type GitPrWith, PR_PUSH_BLOCKS } from '@aidev/contracts';
import { GitGatewayError, type SessionWorkspace, type StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { BUILTIN_STEP_TYPES, gitPrStep } from '../src/index.ts';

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

type PushAndPr = (signal: AbortSignal) => Promise<unknown>;

function setup(pushAndPr: PushAndPr, o: { ws?: SessionWorkspace | null; signal?: AbortSignal } = {}) {
  let calls = 0;
  const signal = o.signal ?? new AbortController().signal;
  const c: StepContext<GitPrWith> = {
    ...NO_GATEWAYS,
    git: {
      ...NO_GATEWAYS.git,
      pushAndPr: () => {
        calls++;
        return pushAndPr(signal);
      },
    },
    ...(o.ws === null ? {} : { workspace: o.ws ?? WS }),
    config: {},
    step: { id: 'pr', uses: 'git.pr' } as unknown as StepContext['step'],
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
  return { c, calls: () => calls };
}

/** Output của bước passed khớp `GitPrOutputSchema` (02 §4 test contract); bước failed không có output. */
function assertContract(r: Awaited<ReturnType<typeof gitPrStep.run>>): void {
  if (r.status === 'waiting') throw new Error('git.pr không chờ');
  if (r.status === 'passed') GitPrOutputSchema.parse(r.output);
  else expect(r.output).toBeUndefined();
  expect(r.findings).toEqual([]);
}

describe('steps/git-pr (T-10-11)', () => {
  it('đăng ký: id git.pr, parseConfig theo GitPrWithSchema (strict, vắng with = {}), resume được, không ghi file', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'git.pr')).toBe(gitPrStep);
    expect(gitPrStep.parseConfig(undefined)).toEqual({});
    expect(gitPrStep.parseConfig({})).toEqual({});
    expect(() => gitPrStep.parseConfig({ force: true })).toThrow();
    expect(gitPrStep.defaults).toMatchObject({ resumable: true, writes: false });
  });

  it('R5, R6: PR qua gh → passed, output = kết quả gateway (pushedSha = checkedSha); compare / local cũng passed', async () => {
    const outputs: GitPrOutput[] = [
      { kind: 'pr', url: 'https://github.com/o/r/pull/9', pushedSha: SHA, baseStatus: { aheadBy: 1, conflicts: ['a.ts'] } },
      { kind: 'compare', url: 'https://github.com/o/r/compare/main...aidev/u/1-x?expand=1', pushedSha: SHA },
      { kind: 'local', pushedSha: SHA },
    ];
    for (const out of outputs) {
      const { c, calls } = setup(() => Promise.resolve(out));
      const r = await gitPrStep.run(c);
      assertContract(r);
      expect(r).toEqual({ status: 'passed', output: out, findings: [] });
      expect(calls()).toBe(1);
    }
  });

  it('INV-08: chưa có policy passed ngay trước (checked_sha_missing) → failed: workspace_error kèm lý do, không có output', async () => {
    const { c } = setup(() => Promise.reject(new GitGatewayError('workspace_error', 'checked_sha_missing', 'Bước policy ngay trước PR chưa pass')));
    const r = await gitPrStep.run(c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'workspace_error', message: '[checked_sha_missing] Bước policy ngay trước PR chưa pass' });
  });

  it('INV-06, AC-10-02: HEAD khác checkedSha (head_mismatch) → failed: workspace_error; push bị từ chối của adapter giữ lý do', async () => {
    const a = setup(() => Promise.reject(new GitGatewayError('workspace_error', 'head_mismatch', 'HEAD x khác checkedSha y')));
    const r = await gitPrStep.run(a.c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'workspace_error', message: '[head_mismatch] HEAD x khác checkedSha y' });
    const b = setup(() => Promise.reject(new FakeWorkspaceError('push_rejected', 'non-fast-forward')));
    expect(await gitPrStep.run(b.c)).toMatchObject({ status: 'failed', reason: 'workspace_error', message: '[push_rejected] non-fast-forward' });
    const p = setup(() => Promise.reject(new GitGatewayError('workspace_error', 'pin_missing', 'Session thiếu workspace_pin_json')));
    expect(await gitPrStep.run(p.c)).toMatchObject({ status: 'failed', reason: 'workspace_error', message: '[pin_missing] Session thiếu workspace_pin_json' });
  });

  it('AC-10-30, F10 R5: PR cũ không đẩy tiếp được, hay origin đã đổi → giữ mã lý do ở output; lỗi git khác, kể cả chưa đọc được PR, thì không có', async () => {
    const output = async (err: Error) => {
      const r = await gitPrStep.run(setup(() => Promise.reject(err)).c);
      expect(r.status).toBe('failed');
      return 'output' in r ? r.output : undefined;
    };
    for (const pushBlocked of PR_PUSH_BLOCKS) expect(await output(new FakeWorkspaceError(pushBlocked, 'x'))).toEqual({ pushBlocked });
    expect(await output(new FakeWorkspaceError('remote_changed', 'Địa chỉ của origin lúc này khác'))).toEqual({ remoteChanged: true });
    for (const err of [new FakeWorkspaceError('pr_unreadable', 'x'), new FakeWorkspaceError('lock_busy', '[pr_not_open] x'), Object.assign(new Error('x'), { code: 'config_error', reason: 'pr_not_open' }), new Error('pr_not_open')]) expect(await output(err)).toBeUndefined();
  });

  it('config_error của gateway → failed: config_error; lỗi lạ → internal_error; output sai dạng → internal_error', async () => {
    const a = setup(() => Promise.reject(new GitGatewayError('config_error', 'identity_missing', 'Thiếu danh tính git')));
    expect(await gitPrStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'config_error', message: '[identity_missing] Thiếu danh tính git' });
    const b = setup(() => Promise.reject(new Error('boom')));
    expect(await gitPrStep.run(b.c)).toMatchObject({ status: 'failed', reason: 'internal_error', message: 'boom' });
    for (const bad of [{ kind: 'pr', pushedSha: SHA }, { kind: 'local', url: 'https://x.invalid/p', pushedSha: SHA }, { kind: 'local', pushedSha: 'HEAD' }, null]) {
      const r = await gitPrStep.run(setup(() => Promise.resolve(bad)).c);
      assertContract(r);
      expect(r, JSON.stringify(bad)).toMatchObject({ status: 'failed', reason: 'internal_error' });
    }
  });

  it('session không có worktree → failed: config_error, không gọi ctx.git', async () => {
    const { c, calls } = setup(() => Promise.resolve({ kind: 'local', pushedSha: SHA }), { ws: null });
    expect(await gitPrStep.run(c)).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(calls()).toBe(0);
  });

  it('02 §4 contract: huỷ trước khi chạy → interrupted, không push; huỷ giữa lúc push → interrupted trong ≤ 5 s', async () => {
    const pre = new AbortController();
    pre.abort();
    const a = setup(() => Promise.resolve({ kind: 'local', pushedSha: SHA }), { signal: pre.signal });
    expect(await gitPrStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(a.calls()).toBe(0);

    const ac = new AbortController();
    // Gateway thật truyền signal tới adapter: lệnh git / gh bị giết → promise reject.
    const b = setup((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new FakeWorkspaceError('git_failed', 'killed')))), { signal: ac.signal });
    const started = Date.now();
    const p = gitPrStep.run(b.c);
    ac.abort();
    const r = await p;
    expect(Date.now() - started).toBeLessThan(5000);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });
});

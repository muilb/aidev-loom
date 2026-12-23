// Bước `policy` (T-08-08, F08 R8, R10, R11 theo Q-F08-2; 02 §8.2) + test contract step type (02 §4: output đúng schema,
// không ghi gì). `ctx.checks.policy` là cổng giả: policy của snapshot, `checkedSha` của check cuối, commit, diff, nội dung.
import {
  DEFAULT_POLICY, PolicyStepOutputSchema, type HumanGateway, type PolicyFile, type StepWaiting,
} from '@aidev/contracts';
import type { SessionWorkspace, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STEP_TYPES, policyStep, type PolicyDiffEntry, type PolicyPort } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const BASE = 'b'.repeat(40);
const C1 = '1'.repeat(40);
const HEAD = 'a'.repeat(40);
const MEM = 'e'.repeat(40);

const entry = (path: string, over: Partial<PolicyDiffEntry> = {}): PolicyDiffEntry => ({
  status: 'A', path, oldPath: null, oldMode: '000000', newMode: '100644', added: 1, deleted: 0, ...over,
});

interface Script {
  slot?: unknown;
  last?: string | null;
  commits?: { sha: string; files: string[] }[];
  memory?: Map<string, string>;
  diff?: PolicyDiffEntry[] | Error;
  files?: Record<string, string | null>;
  head?: string;
  noPort?: boolean;
  ws?: null;
  signal?: AbortSignal;
  /** HEAD chứa `last` không (mặc định có). */
  ancestor?: boolean;
}

function setup(s: Script = {}) {
  const calls: string[] = [];
  const approvals: Parameters<HumanGateway['requestApproval']>[0][] = [];
  const port: PolicyPort = {
    snapshotPolicy: () => s.slot,
    lastCheckedSha: () => (s.last === undefined ? null : s.last),
    approvedMemory: () => s.memory ?? new Map(),
    diff: (from, to) => (calls.push(`diff ${from.slice(0, 1)}..${to.slice(0, 1)}`), s.diff instanceof Error ? Promise.reject(s.diff) : Promise.resolve(s.diff ?? [])),
    show: (sha, path) => (calls.push(`show ${sha.slice(0, 1)}:${path}`), Promise.resolve(s.files?.[`${sha.slice(0, 1)}:${path}`] ?? null)),
    isAncestor: () => Promise.resolve(s.ancestor ?? true),
    commits: (from, to) => (calls.push(`commits ${from.slice(0, 1)}..${to.slice(0, 1)}`), Promise.resolve(s.commits ?? [])),
  };
  const ws: SessionWorkspace = { path: 'C:/wt/S', branch: 'aidev/u/1-x', baseSha: BASE, head: () => Promise.resolve(s.head ?? HEAD), changedFiles: () => Promise.resolve([]) };
  const human: HumanGateway = {
    requestApproval: (req): StepWaiting => (approvals.push(req), { status: 'waiting', waitFor: 'approval', token: 'AP1' }),
    requestInput: () => { throw new Error('không hỏi input'); },
    outcome: () => null,
  };
  const c: StepContext<Record<string, never>> = {
    ...NO_GATEWAYS,
    checks: { run: () => Promise.reject(new Error('không chạy check')), ...(s.noPort ? {} : { policy: port }) } as StepContext['checks'],
    human,
    ...(s.ws === null ? {} : { workspace: ws }),
    config: {},
    step: { id: 'policy', uses: 'policy', with: {} } as unknown as StepContext['step'],
    session: { id: 'S', seq: 7, title: 't', request: 'r', params: {}, iteration: 1, projectId: 'P' },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    agents: { run: () => Promise.reject(new Error('không gọi agent')), noteRateLimited: () => {} },
    signal: s.signal ?? new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
  return { run: () => policyStep.run(c), calls, approvals };
}

describe('steps/policy (T-08-08)', () => {
  it('đăng ký: id policy, with rỗng (lõi chèn), resume được, không ghi workspace', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'policy')).toBe(policyStep);
    expect(policyStep.parseConfig({})).toEqual({});
    expect(() => policyStep.parseConfig({ x: 1 })).toThrow();
    expect(policyStep.defaults).toMatchObject({ resumable: true, writes: false });
  });

  it('R8: không vi phạm → passed, output đúng schema, checkedSha = HEAD đã qua check, diff base..checkedSha; finding policy cũ được xét resolved', async () => {
    const { run, calls } = setup({ last: HEAD, diff: [entry('src/a.ts')] });
    const r = await run();
    expect(r).toEqual({ status: 'passed', output: { checkedSha: HEAD, violations: [], overridden: false }, findings: [], coveredSources: ['policy'] });
    if (r.status === 'passed') PolicyStepOutputSchema.parse(r.output);
    expect(calls).toEqual(['diff b..a']);
  });

  it('AC-08-02, R10: commit npm.cmd → approval policy_override kèm checkedSha + vi phạm (không goto, bước chờ người)', async () => {
    const { run, approvals } = setup({ last: HEAD, diff: [entry('npm.cmd')] });
    expect(await run()).toEqual({ status: 'waiting', waitFor: 'approval', token: 'AP1' });
    expect(approvals).toEqual([{
      kind: 'policy_override', title: 'Policy: 1 vi phạm cần duyệt',
      payload: { checkedSha: HEAD, violations: [{ rule: 'executables.deny_new', file: 'npm.cmd', detail: 'Thêm file chạy được npm.cmd', heuristic: false }] },
    }]);
  });

  it('AC-08-03: diff có .github/workflows/x.yml → vi phạm protected_paths', async () => {
    const { run, approvals } = setup({ diff: [entry('.github/workflows/x.yml')] });
    await run();
    expect((approvals[0]?.payload as { violations: { rule: string }[] }).violations.map((v) => v.rule)).toEqual(['protected_paths']);
  });

  it('AC-08-06, R11 (Q-F08-2): commit mới sau checkedSha của check (không phải commit memory đã duyệt) → failed: unchecked_commit, không đọc diff', async () => {
    const { run, calls } = setup({ last: C1, commits: [{ sha: HEAD, files: ['src/a.ts'] }] });
    const r = await run();
    expect(r).toMatchObject({ status: 'failed', reason: 'unchecked_commit', findings: [] });
    expect(r.status === 'failed' && r.message).toContain('aaaaaaaaaaaa');
    expect(calls).toEqual(['commits 1..a']);
  });

  it('R11 (Q-F08-2): sau checkedSha chỉ có commit memory đã duyệt → policy chạy trên HEAD mới; HEAD lùi / lệch nhánh (không có commit nào sau) → unchecked_commit', async () => {
    const ok = setup({ last: C1, head: MEM, commits: [{ sha: MEM, files: ['.aidev/memory/a.md'] }], memory: new Map([[MEM, 'h']]) });
    expect(await ok.run()).toMatchObject({ status: 'passed', output: { checkedSha: MEM } });
    expect(ok.calls).toEqual(['commits 1..e', 'diff b..e']);
    const back = setup({ last: C1, commits: [] });
    expect(await back.run()).toMatchObject({ status: 'failed', reason: 'unchecked_commit' });
    // Commit sau đều đã duyệt, nhưng HEAD không chứa commit đã qua check.
    const aside = setup({ last: C1, head: MEM, ancestor: false, commits: [{ sha: MEM, files: ['.aidev/memory/a.md'] }], memory: new Map([[MEM, 'h']]) });
    expect(await aside.run()).toMatchObject({ status: 'failed', reason: 'unchecked_commit' });
    expect(aside.calls).toEqual([]);
  });

  it('workflow chỉ có review (chưa có check passed) → policy kiểm trên HEAD', async () => {
    const { run, calls } = setup({ last: null });
    expect(await run()).toMatchObject({ status: 'passed', output: { checkedSha: HEAD } });
    expect(calls).toEqual(['diff b..a']);
  });

  it('policy của snapshot: vắng → mặc định; có → hợp với mặc định (chỉ thêm); sai schema → config_error', async () => {
    const extra: PolicyFile = { ...DEFAULT_POLICY, protected_paths: ['infra/**'] };
    const added = setup({ slot: extra, diff: [entry('infra/main.tf'), entry('.github/x.yml')] });
    await added.run();
    expect((added.approvals[0]?.payload as { violations: { file: string }[] }).violations.map((v) => v.file)).toEqual(['infra/main.tf', '.github/x.yml']);
    expect(await setup({ slot: { schema: 'aidev/policy@1', bogus: 1 } }).run()).toMatchObject({ status: 'failed', reason: 'config_error' });
  });

  it('nội dung file cần cho runner_config: đọc ở base (đường dẫn cũ) và checkedSha; đọc không được → coi như đã sửa (fail closed)', async () => {
    const pkg = entry('package.json', { status: 'M', oldMode: '100644' });
    const same = '{"scripts":{"test":"vitest"},"version":"1.0.0"}';
    const bumped = '{"scripts":{"test":"vitest"},"version":"1.0.1"}';
    const ok = setup({ last: HEAD, diff: [pkg], files: { 'b:package.json': same, 'a:package.json': bumped } });
    expect(await ok.run()).toMatchObject({ status: 'passed' });
    expect(ok.calls).toEqual(['diff b..a', 'show b:package.json', 'show a:package.json']);
    const unread = setup({ last: HEAD, diff: [pkg], files: { 'b:package.json': same } });
    await unread.run();
    expect((unread.approvals[0]?.payload as { violations: { rule: string }[] }).violations.map((v) => v.rule)).toEqual(['runner_config']);
    // Bản ở base không đọc được (vd. > 1 MB) mà bản sau không có `scripts`: không coi là "không có file" → vẫn vi phạm.
    const noBase = setup({ last: HEAD, diff: [pkg], files: { 'a:package.json': '{"version":"2"}' } });
    await noBase.run();
    expect((noBase.approvals[0]?.payload as { violations: { rule: string }[] }).violations.map((v) => v.rule)).toEqual(['runner_config']);
  });

  it('lỗi: không worktree → config_error; chưa nối cổng → internal_error; git lỗi → workspace_error; huỷ → interrupted', async () => {
    expect(await setup({ ws: null }).run()).toMatchObject({ status: 'failed', reason: 'config_error' });
    expect(await setup({ noPort: true }).run()).toMatchObject({ status: 'failed', reason: 'internal_error' });
    expect(await setup({ diff: new Error('git hỏng') }).run()).toMatchObject({ status: 'failed', reason: 'workspace_error' });
    const ac = new AbortController();
    ac.abort();
    expect(await setup({ diff: new Error('aborted'), signal: ac.signal }).run()).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(await setup({ signal: ac.signal }).run()).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });
});

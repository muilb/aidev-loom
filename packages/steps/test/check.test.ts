// Bước `check` (T-08-05, F08 R1–R5, 02 §6, §10.3) + bộ test contract step type (02 §4: abort ≤ 5 s, output đúng schema,
// không ghi ngoài workspace). `ctx.checks` là gateway giả: định nghĩa check + kết quả từng lần chạy.
import {
  type CheckDef, type CheckRunRequest, type CheckRunResult, CheckStepOutputSchema, type CheckWith, FindingSchema, UNTRUSTED_COMMAND,
} from '@aidev/contracts';
import type { SessionWorkspace, StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { NO_GATEWAYS } from './helpers/gateways.ts';
import { BUILTIN_STEP_TYPES, type CheckGateway, type CheckPrepared, checkStep } from '../src/index.ts';

const HEAD = 'a'.repeat(40);
const PROJECT = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const def = (name: string, over: Partial<CheckDef> = {}): CheckDef => ({ name, run: `npm run ${name}`, timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0, ...over });
const result = (name: string, over: Partial<CheckRunResult> = {}): CheckRunResult => ({
  name, status: 'passed', exitCode: 0, durationMs: 5, summary: null, findings: [], outputPath: `C:/s/${name}-1.log`, cached: false, flaky: false, ...over,
});
const DIFF = {
  projectId: PROJECT,
  added: [{ kind: 'check.run' as const, name: 'unit', run: 'npm test', file: '.aidev/checks.yaml' }],
  changed: [],
  removed: [],
};

type Outcome = CheckRunResult | Error | ((req: CheckRunRequest, signal?: AbortSignal) => Promise<CheckRunResult>);

function setup(defs: CheckDef[], outcomes: Record<string, Outcome>, o: { prepared?: CheckPrepared; ws?: SessionWorkspace | null; signal?: AbortSignal } = {}) {
  const calls: CheckRunRequest[] = [];
  const checks: CheckGateway = {
    prepare: () => Promise.resolve(o.prepared ?? { ok: true, defs, cacheDirs: ['node_modules'], sharedCache: { npm_config_cache: 'npm' } }),
    run: (req, signal) => {
      calls.push(req);
      const out = outcomes[req.def.name] ?? result(req.def.name);
      if (out instanceof Error) return Promise.reject(out);
      return typeof out === 'function' ? out(req, signal as AbortSignal) : Promise.resolve(out);
    },
  };
  const ws: SessionWorkspace = { path: 'C:/wt/S', branch: 'aidev/u/1-x', baseSha: 'b'.repeat(40), head: () => Promise.resolve(HEAD), changedFiles: () => Promise.resolve([]) };
  const c: StepContext<CheckWith> = {
    ...NO_GATEWAYS,
    checks,
    ...(o.ws === null ? {} : { workspace: o.ws ?? ws }),
    config: { checks: defs.map((d) => d.name) },
    step: { id: 'check', uses: 'check', with: { checks: defs.map((d) => d.name) } } as unknown as StepContext['step'],
    session: { id: 'S', seq: 7, title: 't', request: 'r', params: {}, iteration: 1, projectId: PROJECT },
    project: null,
    stepRunId: 'R',
    attempt: 1,
    iteration: 1,
    cause: 'start',
    turn: { index: 1, input: null },
    agents: { run: () => Promise.reject(new Error('không gọi agent')), noteRateLimited: () => {} },
    signal: o.signal ?? new AbortController().signal,
    sleep: () => Promise.resolve(),
  };
  return { c, calls };
}

/** Output của bước (passed hay failed) khớp `CheckStepOutputSchema`; findings khớp `FindingSchema` (02 §4 test contract). */
function assertContract(r: Awaited<ReturnType<typeof checkStep.run>>): void {
  if (r.status === 'waiting') throw new Error('check không chờ');
  CheckStepOutputSchema.parse(r.output);
  for (const f of r.findings ?? []) FindingSchema.parse(f);
}

describe('steps/check (T-08-05)', () => {
  it('đăng ký: id check, parseConfig theo CheckWithSchema, resume được (chạy lại idempotent)', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'check')).toBe(checkStep);
    expect(checkStep.parseConfig({ checks: ['lint', 'unit'] })).toEqual({ checks: ['lint', 'unit'] });
    expect(() => checkStep.parseConfig({ checks: ['lint', 'lint'] })).toThrow();
    expect(() => checkStep.parseConfig({ checks: [] })).toThrow();
    expect(checkStep.defaults).toMatchObject({ resumable: true, writes: false });
  });

  it('INV-06 R3: mọi check pass → passed, checkedSha = HEAD, request đủ trường, coveredSources = mọi check', async () => {
    const { c, calls } = setup([def('lint'), def('unit', { setup: 'npm ci' })], {});
    const r = await checkStep.run(c);
    assertContract(r);
    expect(r).toMatchObject({ status: 'passed', output: { checkedSha: HEAD }, findings: [], coveredSources: ['check:lint', 'check:unit'] });
    expect(calls.map((q) => q.def.name)).toEqual(['lint', 'unit']);
    expect(calls[1]).toEqual({
      projectId: PROJECT, sessionSeq: 7, worktree: 'C:/wt/S', def: def('unit', { setup: 'npm ci' }), cacheDirs: ['node_modules'], sharedCache: { npm_config_cache: 'npm' },
    });
  });

  it('R2: check đầu fail → dừng, không chạy check sau; finding nguồn check:<tên>; coveredSources chỉ check đã chạy (02 §10.3)', async () => {
    const lint = result('lint', { status: 'failed', exitCode: 1, findings: [{ file: 'a.ts', line: 3, severity: 'major', message: 'no-unused' }] });
    const { c, calls } = setup([def('lint'), def('unit')], { lint });
    const r = await checkStep.run(c);
    assertContract(r);
    expect(calls.map((q) => q.def.name)).toEqual(['lint']);
    expect(r).toMatchObject({
      status: 'failed', reason: 'step_failed', coveredSources: ['check:lint'],
      findings: [{ file: 'a.ts', line: 3, severity: 'major', message: 'no-unused', source: 'check:lint' }],
    });
  });

  it('R2 continue_on_fail: check fail vẫn chạy check sau; bước vẫn failed, coveredSources gồm cả hai', async () => {
    const lint = result('lint', { status: 'failed', exitCode: 1 });
    const { c, calls } = setup([def('lint', { continueOnFail: true }), def('unit')], { lint });
    const r = await checkStep.run(c);
    expect(calls.map((q) => q.def.name)).toEqual(['lint', 'unit']);
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed', coveredSources: ['check:lint', 'check:unit'] });
  });

  it('AC-08-08: summary "412 passed" nhưng runner báo failed (exit 1) → bước failed', async () => {
    const unit = result('unit', { status: 'failed', exitCode: 1, summary: '412 passed' });
    const r = await checkStep.run(setup([def('unit')], { unit }).c);
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed' });
  });

  it('INV-07 R1: cây bẩn (WorkspaceError dirty_tree từ cleanTree) → failed: dirty_tree, không chạy check sau', async () => {
    const dirty = Object.assign(new Error('File đã track bị sửa'), { code: 'workspace_error', reason: 'dirty_tree' });
    const { c, calls } = setup([def('lint'), def('unit')], { lint: dirty });
    const r = await checkStep.run(c);
    assertContract(r);
    expect(calls).toHaveLength(1);
    expect(r).toMatchObject({ status: 'failed', reason: 'dirty_tree', coveredSources: [] });
    const other = Object.assign(new Error('git hỏng'), { code: 'workspace_error', reason: 'git_failed' });
    expect(await checkStep.run(setup([def('lint')], { lint: other }).c)).toMatchObject({ status: 'failed', reason: 'workspace_error' });
  });

  it('INV-21 R1c: lệnh chưa tin cậy → failed: config_error, diff ở output.untrustedCommand, check trước vẫn ở results', async () => {
    const untrusted = Object.assign(new Error('chưa tin cậy'), { code: UNTRUSTED_COMMAND, diff: DIFF });
    const { c, calls } = setup([def('lint'), def('unit'), def('e2e')], { unit: untrusted });
    const r = await checkStep.run(c);
    assertContract(r);
    expect(calls.map((q) => q.def.name)).toEqual(['lint', 'unit']);
    expect(r).toMatchObject({ status: 'failed', reason: 'config_error', coveredSources: ['check:lint'] });
    expect(r.status === 'failed' && r.output).toEqual({ checkedSha: HEAD, results: [result('lint')], untrustedCommand: DIFF });
    // `code` đúng mà diff sai dạng → không coi là untrusted_command (isUntrustedCommand của contracts).
    const fake = Object.assign(new Error('x'), { code: UNTRUSTED_COMMAND, diff: { ...DIFF, added: [] } });
    const r2 = await checkStep.run(setup([def('unit')], { unit: fake }).c);
    expect(r2).toMatchObject({ status: 'failed', reason: 'internal_error' });
    expect(r2.status === 'failed' && r2.output).not.toHaveProperty('untrustedCommand');
  });

  it('lỗi cấu hình từ runner (code config_error, vd setup mà cache_dirs rỗng) → failed: config_error', async () => {
    const cfg = Object.assign(new Error('setup cần cache_dirs'), { code: 'config_error' });
    expect(await checkStep.run(setup([def('unit', { setup: 'npm ci' })], { unit: cfg }).c)).toMatchObject({ status: 'failed', reason: 'config_error' });
  });

  it('AC-08-04 R4: check env_error (exit 2 hết lượt) → failed: env_error, dừng, check đó không tính là chạy xong', async () => {
    const lint = result('lint', { status: 'env_error', exitCode: 2 });
    const { c, calls } = setup([def('lint', { continueOnFail: true }), def('unit')], { lint });
    const r = await checkStep.run(c);
    expect(calls).toHaveLength(1);
    expect(r).toMatchObject({ status: 'failed', reason: 'env_error', coveredSources: [] });
  });

  it('timeout / output_limit: fail nhưng chưa chạy xong → không vào coveredSources', async () => {
    const lint = result('lint', { status: 'failed', exitCode: null, reason: 'timeout' });
    const unit = result('unit', { status: 'failed', exitCode: null, reason: 'output_limit' });
    const r = await checkStep.run(setup([def('lint', { continueOnFail: true }), def('unit')], { lint, unit }).c);
    expect(r).toMatchObject({ status: 'failed', reason: 'step_failed', coveredSources: [] });
  });

  it('R5: kết quả cache (cached: true) → bước passed, giữ nhãn cached trong output', async () => {
    const r = await checkStep.run(setup([def('unit')], { unit: result('unit', { cached: true, durationMs: 0 }) }).c);
    expect(r).toMatchObject({ status: 'passed', output: { results: [{ name: 'unit', cached: true }] }, coveredSources: ['check:unit'] });
  });

  it('finding message > 4000 ký tự bị cắt theo FindingSchema', async () => {
    const unit = result('unit', { status: 'failed', exitCode: 1, findings: [{ file: null, line: null, severity: 'major', message: 'x'.repeat(9000) }] });
    const r = await checkStep.run(setup([def('unit')], { unit }).c);
    assertContract(r);
    expect(r.status === 'failed' && r.findings[0]?.message.length).toBe(4000);
  });

  it('không có worktree / prepare lỗi → failed: config_error, không chạy lệnh nào', async () => {
    const a = setup([def('unit')], {}, { ws: null });
    expect(await checkStep.run(a.c)).toMatchObject({ status: 'failed', reason: 'config_error' });
    const b = setup([def('unit')], {}, { prepared: { ok: false, message: 'check_unknown: unit' } });
    expect(await checkStep.run(b.c)).toMatchObject({ status: 'failed', reason: 'config_error', message: 'check_unknown: unit' });
    expect([...a.calls, ...b.calls]).toHaveLength(0);
    // Gateway chưa nối (`run` của bản rỗng, không có `prepare`) → internal_error.
    const g = setup([def('unit')], {});
    g.c.checks = { run: () => Promise.reject(new Error('unsupported')) };
    expect(await checkStep.run(g.c)).toMatchObject({ status: 'failed', reason: 'internal_error' });
  });

  it('test contract 02 §4: abort khi check đang chạy → dừng ≤ 5 s, failed: interrupted, không chạy check sau', async () => {
    const ac = new AbortController();
    const waitAbort = (req: CheckRunRequest, signal?: AbortSignal) =>
      new Promise<CheckRunResult>((resolve) => signal?.addEventListener('abort', () => resolve(result(req.def.name, { status: 'cancelled', exitCode: null }))));
    const { c, calls } = setup([def('unit'), def('e2e')], { unit: waitAbort }, { signal: ac.signal });
    const started = Date.now();
    const p = checkStep.run(c);
    setTimeout(() => ac.abort(), 10);
    const r = await p;
    expect(Date.now() - started).toBeLessThan(5000);
    assertContract(r);
    expect(r).toMatchObject({ status: 'failed', reason: 'interrupted', coveredSources: [] });
    expect(calls).toHaveLength(1);
    // Đã huỷ trước khi bắt đầu → không gọi runner.
    const done = new AbortController();
    done.abort();
    const s = setup([def('unit')], {}, { signal: done.signal });
    expect(await checkStep.run(s.c)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(s.calls).toHaveLength(0);
  });

  it('test contract 02 §4: bước không ghi gì ngoài workspace (không gọi artifacts / git / human / agent)', async () => {
    // NO_GATEWAYS ném khi bị gọi; bước chỉ dùng ctx.checks + ctx.workspace.head().
    const r = await checkStep.run(setup([def('lint')], {}).c);
    expect(r.status).toBe('passed');
  });
});

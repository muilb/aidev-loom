import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AgentStepWithSchema,
  CHECK_UNKNOWN,
  CheckRunResultSchema,
  CheckStepOutputSchema,
  CheckWithSchema,
  ChecksFileSchema,
  DEFAULT_POLICY,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  PolicyFileSchema,
  PolicyStepOutputSchema,
  PolicyWithSchema,
  ProjectChecksOutputSchema,
  ProjectSelfTestChecksInputSchema,
  StepRunReasonSchema,
  UNTRUSTED_COMMAND,
  UntrustedCommandDiffSchema,
  UntrustedCommandOutputSchema,
  UntrustedCommandSchema,
  checkDefs,
  isUntrustedCommand,
  mergePolicy,
  planChecks,
  validateWorkflow,
  type CheckGateway,
  type PolicyDiffEntry,
  type PolicyFile,
  type PolicyPort,
  type StepContextPorts,
} from '../src/index.ts';
import { PARAMS_WORKFLOW } from '@aidev/contracts/testing';

const SHA = 'a'.repeat(40);
const PID = '01J0000000000000000000000P';

describe('checks.yaml (aidev/checks@1, 02 §6.1, Q-F08-1)', () => {
  const file = {
    schema: 'aidev/checks@1',
    checks: {
      unit: { run: 'npm test', timeout: 900, setup: 'npm ci', retry_on_flaky: 1 },
      lint: { run: 'npm run lint', timeout: 120 },
      e2e: { run: 'npm run e2e', timeout: 1800, exclusive: 'db', continue_on_fail: true },
      smoke: { run: 'npm run smoke', timeout: 60, exclusive: true },
    },
    shared_cache: { npm_config_cache: 'npm' },
    cache_dirs: ['node_modules'],
  };

  it('ví dụ 02 §6.1 hợp lệ; mặc định continue_on_fail=false, retry_on_flaky=0', () => {
    const f = ChecksFileSchema.parse(file);
    expect(f.checks['lint']).toEqual({ run: 'npm run lint', timeout: 120, continue_on_fail: false, retry_on_flaky: 0 });
    expect(ChecksFileSchema.parse({ schema: 'aidev/checks@1', checks: { a: { run: 'x', timeout: 1 } } })).toMatchObject({ shared_cache: {}, cache_dirs: [] });
  });

  it('checkDefs chuẩn hoá: exclusive true → nhóm default, thứ tự khai báo giữ nguyên', () => {
    const defs = checkDefs(ChecksFileSchema.parse(file));
    expect(defs.map((d) => d.name)).toEqual(['unit', 'lint', 'e2e', 'smoke']);
    expect(defs[0]).toEqual({ name: 'unit', run: 'npm test', setup: 'npm ci', timeoutSec: 900, continueOnFail: false, retryOnFlaky: 1 });
    expect(defs[2]).toMatchObject({ exclusive: 'db', continueOnFail: true });
    expect(defs[3]).toMatchObject({ exclusive: 'default' });
    expect(defs[1]).not.toHaveProperty('exclusive');
  });

  it('F08 R1, R1b: planChecks (ctx.checks.prepare) theo thứ tự with.checks, kèm cache_dirs / shared_cache; tên lạ → check_unknown', () => {
    const f = ChecksFileSchema.parse(file);
    const plan = planChecks(f, ['smoke', 'unit']);
    expect(plan).toEqual({
      ok: true,
      defs: [checkDefs(f)[3], checkDefs(f)[0]],
      cacheDirs: ['node_modules'],
      sharedCache: { npm_config_cache: 'npm' },
    });
    expect(planChecks(f, ['unit', 'x', 'y'])).toEqual({ ok: false, message: `${CHECK_UNKNOWN}: x` });
    expect(planChecks(f, [])).toEqual({ ok: true, defs: [], cacheDirs: ['node_modules'], sharedCache: { npm_config_cache: 'npm' } });
    // Gateway của bước check: `prepare` tuỳ chọn, gán được vào `ctx.checks` (`CheckRunner`) của `StepContextPorts`.
    const gw: CheckGateway = {
      run: () => Promise.reject(new Error('không chạy')),
      prepare: (names) => Promise.resolve(planChecks(f, names)),
    };
    const ports: Pick<StepContextPorts, 'checks'> = { checks: gw };
    const bare: CheckGateway = { run: gw.run };
    expect(ports.checks).toBe(gw);
    expect(bare.prepare).toBeUndefined();
  });

  it('strict: khoá lạ (ở file và ở check) bị từ chối', () => {
    expect(ChecksFileSchema.safeParse({ ...file, extra: 1 }).success).toBe(false);
    expect(ChecksFileSchema.safeParse({ ...file, checks: { a: { run: 'x', timeout: 1, cache_dirs: ['x'] } } }).success).toBe(false);
  });

  it('giới hạn: timeout, retry_on_flaky, tên check, số check, schema, cache_dirs', () => {
    const one = (d: object) => ChecksFileSchema.safeParse({ schema: 'aidev/checks@1', checks: { a: d } }).success;
    expect(one({ run: 'x', timeout: 0 })).toBe(false);
    expect(one({ run: 'x', timeout: 1, retry_on_flaky: 6 })).toBe(false);
    expect(one({ run: '  ', timeout: 1 })).toBe(false);
    expect(one({ run: 'x', timeout: 1, exclusive: false })).toBe(false);
    expect(ChecksFileSchema.safeParse({ schema: 'aidev/checks@1', checks: { 'Bad Name': { run: 'x', timeout: 1 } } }).success).toBe(false);
    expect(ChecksFileSchema.safeParse({ schema: 'aidev/checks@1', checks: {} }).success).toBe(false);
    expect(ChecksFileSchema.safeParse({ ...file, schema: 'aidev/checks@2' }).success).toBe(false);
    for (const d of ['../x', '/abs', 'C:\\x', 'a/../b']) expect(ChecksFileSchema.safeParse({ ...file, cache_dirs: [d] }).success).toBe(false);
    expect(ChecksFileSchema.safeParse({ ...file, shared_cache: { '1bad': 'npm' } }).success).toBe(false);
  });
});

describe('step check / policy (F08 §4, §6)', () => {
  it('with.checks: 1–20 tên, không trùng', () => {
    expect(CheckWithSchema.safeParse({ checks: ['lint', 'unit'] }).success).toBe(true);
    expect(CheckWithSchema.safeParse({ checks: [] }).success).toBe(false);
    expect(CheckWithSchema.safeParse({ checks: ['a', 'a'] }).success).toBe(false);
    expect(CheckWithSchema.safeParse({ checks: Array.from({ length: 21 }, (_, i) => `c${i}`) }).success).toBe(false);
    expect(PolicyWithSchema.safeParse({ x: 1 }).success).toBe(false);
  });

  it('output check theo F08 §6; flaky mặc định false', () => {
    const r = { name: 'unit', status: 'passed', exitCode: 0, durationMs: 10, summary: '412 passed', findings: [], outputPath: 'out/unit.log', cached: false };
    expect(CheckStepOutputSchema.parse({ checkedSha: SHA, results: [r] }).results[0]?.flaky).toBe(false);
    expect(CheckRunResultSchema.safeParse({ ...r, status: 'ok' }).success).toBe(false);
    expect(CheckRunResultSchema.safeParse({ ...r, reason: 'output_limit', status: 'failed', exitCode: null }).success).toBe(true);
    const finding = { file: 'a.ts', line: 3, severity: 'major', message: 'x' };
    expect(CheckRunResultSchema.safeParse({ ...r, findings: Array.from({ length: 201 }, () => finding) }).success).toBe(false);
    expect(CheckRunResultSchema.safeParse({ ...r, findings: [{ ...finding, severity: 'high' }] }).success).toBe(false);
    // 20 KB tính theo byte UTF-8: 7 000 chữ "ệ" (3 byte) vượt, 20 480 chữ ASCII vừa.
    expect(CheckRunResultSchema.safeParse({ ...r, findings: [{ ...finding, message: 'ệ'.repeat(7000) }] }).success).toBe(false);
    expect(CheckRunResultSchema.safeParse({ ...r, findings: [{ ...finding, message: 'a'.repeat(20 * 1024) }] }).success).toBe(true);
    expect(CheckStepOutputSchema.safeParse({ checkedSha: 'HEAD', results: [] }).success).toBe(false);
  });

  it('output policy', () => {
    const v = { rule: 'executables.deny_new', file: 'npm.cmd', detail: 'file thực thi mới', heuristic: false };
    expect(PolicyStepOutputSchema.safeParse({ checkedSha: SHA, violations: [v], overridden: false }).success).toBe(true);
    expect(PolicyStepOutputSchema.safeParse({ checkedSha: SHA, violations: [{ ...v, rule: 'secrets' }], overridden: false }).success).toBe(false);
  });

  it('F08 R8, R11: PolicyPort gắn vào CheckGateway.policy (tuỳ chọn), gán được vào ctx.checks của StepContextPorts', async () => {
    const entry: PolicyDiffEntry = { status: 'A', path: 'npm.cmd', oldPath: null, oldMode: '000000', newMode: '100644', added: 1, deleted: 0 };
    const port: PolicyPort = {
      snapshotPolicy: () => undefined,
      lastCheckedSha: () => SHA,
      approvedMemory: () => new Map(),
      diff: () => Promise.resolve([entry]),
      show: () => Promise.resolve(null),
      isAncestor: () => Promise.resolve(true),
      commits: () => Promise.resolve([]),
    };
    const gw: CheckGateway = { run: () => Promise.reject(new Error('không chạy')), policy: port };
    const ports: Pick<StepContextPorts, 'checks'> = { checks: gw };
    expect(ports.checks).toBe(gw);
    expect(await gw.policy?.diff(SHA, SHA)).toEqual([entry]);
    const bare: CheckGateway = { run: gw.run };
    expect(bare.policy).toBeUndefined();
  });

  it('INV-21 lúc chạy: lỗi untrusted_command (F08 R1c) dùng TrustDiff, chỉ added / changed, removed rỗng', () => {
    const cmd = { kind: 'check.run', name: 'unit', run: 'npm test', file: '.aidev/checks.yaml' } as const;
    const diff = { projectId: PID, added: [cmd], changed: [], removed: [] };
    expect(UntrustedCommandSchema.safeParse({ code: 'untrusted_command', diff }).success).toBe(true);
    expect(UntrustedCommandSchema.safeParse({ code: 'trust_required', diff }).success).toBe(false);
    expect(UntrustedCommandSchema.safeParse({ code: 'untrusted_command', diff: { ...diff, removed: [cmd] } }).success).toBe(false);
    expect(UntrustedCommandSchema.safeParse({ code: 'untrusted_command', diff: { ...diff, added: [] } }).success).toBe(false);
    const changed = { ...diff, added: [], changed: [{ before: cmd, after: { ...cmd, run: 'npm t' } }] };
    expect(UntrustedCommandDiffSchema.safeParse(changed).success).toBe(true);
    // Lỗi ném ra là `Error` mang thêm `code` / `diff` (service-config); bước nhận theo hình dạng, không theo lớp.
    const err = Object.assign(new Error('chưa tin cậy'), { code: UNTRUSTED_COMMAND, diff });
    expect(isUntrustedCommand(err)).toBe(true);
    expect(isUntrustedCommand(Object.assign(new Error('x'), { code: 'trust_required', diff }))).toBe(false);
    expect(isUntrustedCommand(Object.assign(new Error('x'), { code: UNTRUSTED_COMMAND }))).toBe(false);
    expect(isUntrustedCommand(Object.assign(new Error('x'), { code: UNTRUSTED_COMMAND, diff: { ...diff, added: [] } }))).toBe(false);
    expect(isUntrustedCommand(null)).toBe(false);
    expect(isUntrustedCommand('untrusted_command')).toBe(false);
  });

  it('INV-21: bước failed config_error lưu diff ở output_json khoá untrustedCommand (check và bước khác)', () => {
    const diff = { projectId: PID, added: [{ kind: 'check.setup', name: 'unit', run: 'npm ci', file: '.aidev/checks.yaml' }], changed: [], removed: [] };
    expect(CheckStepOutputSchema.safeParse({ checkedSha: SHA, results: [], untrustedCommand: diff }).success).toBe(true);
    expect(CheckStepOutputSchema.safeParse({ checkedSha: SHA, results: [], untrustedCommand: { ...diff, added: [] } }).success).toBe(false);
    expect(UntrustedCommandOutputSchema.safeParse({ untrustedCommand: diff }).success).toBe(true);
    expect(UntrustedCommandOutputSchema.safeParse({ untrustedCommand: diff, x: 1 }).success).toBe(false);
    expect(StepRunReasonSchema.parse('config_error')).toBe('config_error');
  });

  it('lý do step dirty_tree, unchecked_commit', () => {
    expect(StepRunReasonSchema.parse('dirty_tree')).toBe('dirty_tree');
    expect(StepRunReasonSchema.parse('unchecked_commit')).toBe('unchecked_commit');
  });

  it('bước uses: policy khai báo tay → lỗi validate quy tắc 6 (AC-08-09 phần validate)', () => {
    const reg: Record<string, z.ZodType> = { agent: AgentStepWithSchema, policy: PolicyWithSchema, check: CheckWithSchema };
    const opts = { stepConfig: (uses: string) => reg[uses] };
    const gen = { id: 'gen', uses: 'agent', with: { role: 'coder', profile: 'workspace-write', prompt: 'làm' } };
    const ok = validateWorkflow({ ...PARAMS_WORKFLOW, steps: [gen, { id: 'test', uses: 'check', with: { checks: ['unit'] } }] }, opts);
    expect(ok.ok).toBe(true);
    const bad = validateWorkflow({ ...PARAMS_WORKFLOW, steps: [gen, { id: 'pol', uses: 'policy' }] }, opts);
    expect(bad).toMatchObject({ ok: false, issues: [{ rule: 6, code: 'policy_manual', path: ['steps', 1, 'uses'] }] });
  });
});

describe('policy (aidev/policy@1, 02 §8)', () => {
  it('DEFAULT_POLICY đúng schema và đúng ví dụ 02 §8.1', () => {
    expect(PolicyFileSchema.parse(DEFAULT_POLICY)).toEqual(DEFAULT_POLICY);
    expect(DEFAULT_POLICY.max_diff_lines).toBe(2000);
    expect(DEFAULT_POLICY.protected_paths).toContain('.aidev/**');
  });

  it('file tối thiểu chỉ có schema; strict', () => {
    expect(PolicyFileSchema.parse({ schema: 'aidev/policy@1' })).toEqual({
      schema: 'aidev/policy@1',
      protected_paths: [],
      runner_config: [],
      executables: { deny_new: [], allow: [] },
      tests: { forbid_new_skip: false, forbid_test_count_drop: false },
    });
    expect(PolicyFileSchema.safeParse({ schema: 'aidev/policy@1', ignore: ['x'] }).success).toBe(false);
    expect(PolicyFileSchema.safeParse({ schema: 'aidev/policy@1', tests: { off: true } }).success).toBe(false);
  });

  const p = (o: Partial<PolicyFile>): PolicyFile => ({ ...PolicyFileSchema.parse({ schema: 'aidev/policy@1' }), ...o });

  it('mergePolicy chỉ thêm: danh sách hợp, cờ bật giữ bật, max_diff_lines lấy nhỏ nhất', () => {
    const team = p({ protected_paths: ['infra/**'], tests: { forbid_new_skip: false, forbid_test_count_drop: false }, max_diff_lines: 5000 });
    const local = p({ protected_paths: ['.github/**', 'db/**'], max_diff_lines: 800 });
    const m = mergePolicy(DEFAULT_POLICY, team, local);
    expect(m.protected_paths).toEqual([...DEFAULT_POLICY.protected_paths, 'infra/**', 'db/**']);
    expect(m.tests).toEqual({ forbid_new_skip: true, forbid_test_count_drop: true });
    expect(m.max_diff_lines).toBe(800);
    expect(mergePolicy(DEFAULT_POLICY, p({ max_diff_lines: 100000 })).max_diff_lines).toBe(2000);
    expect(mergePolicy(p({}), p({})).max_diff_lines).toBeUndefined();
  });

  it('mergePolicy: executables.allow hợp qua mọi tầng như deny_new (Q-F08-3)', () => {
    expect(mergePolicy(DEFAULT_POLICY, p({ executables: { deny_new: [], allow: ['tools/*.ps1'] } })).executables).toEqual({
      deny_new: DEFAULT_POLICY.executables.deny_new,
      allow: ['scripts/**/*.sh', 'tools/*.ps1'],
    });
    expect(mergePolicy(DEFAULT_POLICY, p({})).executables.allow).toEqual(['scripts/**/*.sh']);
    expect(mergePolicy(p({}), p({})).executables).toEqual({ deny_new: [], allow: [] });
    const both = p({ executables: { deny_new: ['**/*.py'], allow: ['scripts/**/*.sh', 'x/**'] } });
    expect(mergePolicy(DEFAULT_POLICY, both).executables).toEqual({ deny_new: [...DEFAULT_POLICY.executables.deny_new, '**/*.py'], allow: ['scripts/**/*.sh', 'x/**'] });
  });

  it('mergePolicy thuần: không đổi đầu vào', () => {
    const before = JSON.parse(JSON.stringify(DEFAULT_POLICY)) as unknown;
    mergePolicy(DEFAULT_POLICY, p({ protected_paths: ['x/**'] }));
    expect(DEFAULT_POLICY).toEqual(before);
  });
});

describe('API project.checks / project.selfTestChecks', () => {
  it('đã đăng ký trong engine API', () => {
    expect(ENGINE_QUERIES['project.checks']).toBeDefined();
    expect(ENGINE_COMMANDS['project.selfTestChecks']).toBeDefined();
  });

  it('schema input / output', () => {
    expect(ProjectChecksOutputSchema.safeParse({ configSha: null, problem: 'missing', checks: [], sharedCache: {}, cacheDirs: [] }).success).toBe(true);
    expect(
      ProjectChecksOutputSchema.safeParse({
        configSha: SHA,
        problem: null,
        checks: [{ name: 'unit', run: 'npm test', timeoutSec: 900, continueOnFail: false, retryOnFlaky: 1 }],
        sharedCache: { npm_config_cache: 'npm' },
        cacheDirs: ['node_modules'],
      }).success,
    ).toBe(true);
    // T-08-13: câu lý do của `problem`, tuỳ chọn (engine cũ không trả vẫn hợp lệ, như hai ca trên), ≤ 1000 ký tự.
    const invalid = { configSha: SHA, problem: 'invalid', checks: [], sharedCache: {}, cacheDirs: [] };
    expect(ProjectChecksOutputSchema.safeParse({ ...invalid, message: 'checks.unit.run: Required' }).success).toBe(true);
    expect(ProjectChecksOutputSchema.safeParse({ ...invalid, problem: null, message: null }).success).toBe(true);
    expect(ProjectChecksOutputSchema.safeParse({ ...invalid, message: 'x'.repeat(1001) }).success).toBe(false);
    expect(ProjectChecksOutputSchema.safeParse({ ...invalid, message: 42 }).success).toBe(false);
    expect(ProjectSelfTestChecksInputSchema.safeParse({ projectId: '01J0000000000000000000000P' }).success).toBe(true);
    expect(ProjectSelfTestChecksInputSchema.safeParse({ projectId: '01J0000000000000000000000P', checks: [] }).success).toBe(false);
  });
});

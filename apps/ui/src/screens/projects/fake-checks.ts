// Dữ liệu giả cho tab Checks của project (F12 R23, F08 R1b, R7; T-12-31) trên engine giả: `project.checks` (engine thật:
// T-08-06, T-08-13) và `project.selfTestChecks` (engine thật: T-08-09, chưa có → `selfTest: 'unsupported'` mô phỏng
// router trả `unsupported` / `not_implemented`).
import { ApiFailure, apiError, type ApiErrorCode, type ApiOutput, type ApiParsedInput, type CheckRunResult } from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from './fake.ts';

export const FAKE_CHECKS_CONFIG_SHA = 'b'.repeat(40);
export const FAKE_HEAD_SHA = 'd'.repeat(40);

export const FAKE_CHECKS: ApiOutput<'project.checks'> = {
  configSha: FAKE_CHECKS_CONFIG_SHA,
  problem: null,
  message: null,
  checks: [
    { name: 'lint', run: 'pnpm.cmd lint', timeoutSec: 600, continueOnFail: true, retryOnFlaky: 0 },
    { name: 'unit', setup: 'pnpm.cmd install --frozen-lockfile', run: 'pnpm.cmd test', timeoutSec: 1200, continueOnFail: false, retryOnFlaky: 1, exclusive: 'db' },
  ],
  sharedCache: { npm_config_cache: 'npm' },
  cacheDirs: ['node_modules'],
};

/** Commit cấu hình chưa có `checks.yaml` (F08 R12). */
export const FAKE_CHECKS_MISSING: ApiOutput<'project.checks'> = { ...FAKE_CHECKS, problem: 'missing', checks: [], sharedCache: {}, cacheDirs: [], inWorkdir: false };

const INSTALL = 'setup: pnpm install --frozen-lockfile';
/** Đề xuất của một repo Node dùng pnpm (F08 R13). */
export const FAKE_PROPOSAL: ApiOutput<'project.proposeChecks'> = {
  configSha: FAKE_CHECKS_CONFIG_SHA,
  yaml: `schema: aidev/checks@1\nchecks:\n  unit:\n    ${INSTALL}\n    run: pnpm test\n    timeout: 900\n  lint:\n    ${INSTALL}\n    run: pnpm run lint\n    timeout: 900\ncache_dirs: [node_modules]\n`,
  sources: ['unit', 'lint'].flatMap((check) => [
    { check, field: 'setup' as const, file: 'pnpm-lock.yaml' },
    { check, field: 'run' as const, file: 'package.json', key: check === 'unit' ? 'scripts.test' : 'scripts.lint' },
  ]),
  notes: [], recognized: ['node'],
};

/** Nhãn "chạy file / script của repo" giả, đủ cho hai lệnh mẫu (F08 R15). */
const repoLabel = (command: string) => {
  if (command.startsWith('.\\')) return { repoFile: command.slice(2).split(' ')[0] ?? '' };
  return command === 'pnpm test' ? { repoScript: { file: 'package.json', name: 'test', text: 'vitest run' } } : {};
};

/** Kiểm bản nháp giả: chỉ hiểu YAML dạng khối như `FAKE_PROPOSAL`, đủ để thử lỗi theo dòng. */
export function fakeCheckDraft(yaml: string): ApiOutput<'project.checkDraft'> {
  const errors: { line: number; message: string }[] = [];
  const commands: ApiOutput<'project.checkDraft'>['commands'] = [];
  const file: NonNullable<ApiOutput<'project.checkDraft'>['file']> = { checks: [], sharedCache: {}, cacheDirs: [] };
  let check = 'unit';
  const flow = (key: string, open: string) => yaml.split(`\n${key}: ${open}`)[1]?.split(/[}\]]/)[0]?.split(',').map((x) => x.trim()) ?? [];
  file.cacheDirs = flow('cache_dirs', '[');
  file.sharedCache = Object.fromEntries(flow('shared_cache', '{').map((x) => x.split(': ')));
  yaml.split('\n').forEach((text, i) => {
    const fail = (message: string) => errors.push({ line: i + 1, message });
    const [, key, value = ''] = /^ {4}(\w+): (.+)$/.exec(text) ?? [];
    const def = file.checks.at(-1);
    if (def && key === 'timeout') def.timeoutSec = Number(value);
    if (def && key === 'exclusive') def.exclusive = value;
    if (def && key === 'continue_on_fail') def.continueOnFail = value === 'true';
    if (def && key === 'retry_on_flaky') def.retryOnFlaky = Number(value);
    if (def && (key === 'run' || key === 'setup')) def[key] = value;
    if (key === 'run' || key === 'setup') commands.push({ check, field: key, command: value, ...repoLabel(value) });
    else if (key === 'timeout' && !/^\d+$/.test(value)) fail(`checks.${check}.timeout: expected number`);
    else if (key !== undefined && !/^(timeout|exclusive|continue_on_fail|retry_on_flaky)$/.test(key)) fail(`checks.${check}: unrecognized key "${key}"`);
    else if (/^ {2}[\w-]+:$/.test(text)) {
      check = text.trim().slice(0, -1);
      file.checks.push({ name: check, run: '', timeoutSec: 600, continueOnFail: false, retryOnFlaky: 0 });
    }
    else if (key === undefined && /^ {2}\w/.test(text)) fail('YAML syntax error');
  });
  const ok = errors.length === 0 && commands.length > 0;
  return { commands: ok ? commands : [], draftHash: yaml.length.toString(16).padStart(64, 'e'), errors, ...(ok && { file }) };
}

const RESULTS: Record<string, CheckRunResult> = {
  lint: { name: 'lint', status: 'passed', exitCode: 0, durationMs: 4200, summary: null, findings: [], outputPath: 'self-test/lint.log', cached: false, flaky: false },
  unit: {
    name: 'unit',
    status: 'failed',
    exitCode: 1,
    durationMs: 61_000,
    summary: '1 test không đạt',
    findings: [{ severity: 'major', file: 'src/cart.test.ts', line: 12, message: 'expected 3, got 2' }],
    outputPath: 'self-test/unit.log',
    cached: false,
    flaky: false,
  },
};

export interface FakeChecksSeed {
  /** Kết quả `project.checks` theo project; không có → `FAKE_CHECKS`. */
  checks?: (projectId: string) => ApiOutput<'project.checks'>;
  /** `project.checks` ném lỗi mã này. */
  checksFail?: ApiErrorCode;
  /** `unsupported` = engine chưa có Self-test (T-08-09); mã khác = ném lỗi mã đó; hàm = tự trả (Promise cho ca đang chạy). */
  selfTest?: ApiErrorCode | ((input: ApiParsedInput<'project.selfTestChecks'>) => ApiOutput<'project.selfTestChecks'> | Promise<ApiOutput<'project.selfTestChecks'>>);
  /** `project.proposeChecks`: mã lỗi, hoặc hàm tự trả; không có → `FAKE_PROPOSAL`. */
  propose?: ApiErrorCode | (() => ApiOutput<'project.proposeChecks'> | Promise<ApiOutput<'project.proposeChecks'>>);
}

/** Self-test giả: chạy các check đã khai (hoặc đúng các tên được chọn), lint đạt, unit không đạt. */
export function fakeSelfTest({ checks, draft }: ApiParsedInput<'project.selfTestChecks'>): ApiOutput<'project.selfTestChecks'> {
  if (draft) return { headSha: draft.configSha, results: ['unit', 'lint'].flatMap((n) => (RESULTS[n] ? [RESULTS[n]] : [])) };
  const names = checks ?? FAKE_CHECKS.checks.map((c) => c.name);
  return { headSha: FAKE_HEAD_SHA, results: names.flatMap((n) => (RESULTS[n] ? [RESULTS[n]] : [])) };
}

export function createFakeChecks(seed: FakeChecksSeed = {}) {
  const written = new Set<string>();
  return {
    handlers: {
      'project.checks': ({ projectId }: ApiParsedInput<'project.checks'>): ApiOutput<'project.checks'> => {
        if (seed.checksFail) throw new ApiFailure(apiError(seed.checksFail, 'fake project.checks'));
        // Project `api` chưa có file, để xem phần đề xuất khi chạy `vite dev`.
        const out = seed.checks?.(projectId) ?? (projectId === FAKE_PROJECT_IDS.api ? FAKE_CHECKS_MISSING : FAKE_CHECKS);
        return written.has(projectId) ? { ...out, inWorkdir: true } : out;
      },
      'project.proposeChecks': () => {
        if (typeof seed.propose === 'string') throw new ApiFailure(apiError(seed.propose, 'fake project.proposeChecks'));
        return seed.propose?.() ?? FAKE_PROPOSAL;
      },
      'project.checkDraft': ({ yaml }: ApiParsedInput<'project.checkDraft'>) => fakeCheckDraft(yaml),
      'project.writeChecksDraft': ({ projectId }: ApiParsedInput<'project.writeChecksDraft'>): ApiOutput<'project.writeChecksDraft'> => (written.add(projectId), { path: '.aidev/checks.yaml' }),
      'project.cancelSelfTest': () => ({ cancelled: true }),
      'project.selfTestChecks': (input: ApiParsedInput<'project.selfTestChecks'>) => {
        const s = seed.selfTest;
        if (typeof s === 'function') return s(input);
        if (s === 'unsupported') throw new ApiFailure(apiError('unsupported', 'project.selfTestChecks chưa có ở bản này', { reason: 'not_implemented' }));
        if (s !== undefined) throw new ApiFailure(apiError(s, 'fake project.selfTestChecks'));
        return fakeSelfTest(input);
      },
    },
  };
}

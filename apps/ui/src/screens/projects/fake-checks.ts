// Dữ liệu giả cho tab Checks của project (F12 R23, F08 R1b, R7; T-12-31) trên engine giả: `project.checks` (engine thật:
// T-08-06, T-08-13) và `project.selfTestChecks` (engine thật: T-08-09, chưa có → `selfTest: 'unsupported'` mô phỏng
// router trả `unsupported` / `not_implemented`).
import { ApiFailure, apiError, type ApiErrorCode, type ApiOutput, type ApiParsedInput, type CheckRunResult } from '@aidev/contracts';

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
}

/** Self-test giả: chạy các check đã khai (hoặc đúng các tên được chọn), lint đạt, unit không đạt. */
export function fakeSelfTest({ checks }: ApiParsedInput<'project.selfTestChecks'>): ApiOutput<'project.selfTestChecks'> {
  const names = checks ?? FAKE_CHECKS.checks.map((c) => c.name);
  return { headSha: FAKE_HEAD_SHA, results: names.flatMap((n) => (RESULTS[n] ? [RESULTS[n]] : [])) };
}

export function createFakeChecks(seed: FakeChecksSeed = {}) {
  return {
    handlers: {
      'project.checks': ({ projectId }: ApiParsedInput<'project.checks'>): ApiOutput<'project.checks'> => {
        if (seed.checksFail) throw new ApiFailure(apiError(seed.checksFail, 'fake project.checks'));
        return seed.checks?.(projectId) ?? FAKE_CHECKS;
      },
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

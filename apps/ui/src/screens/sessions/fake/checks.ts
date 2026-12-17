// Dữ liệu giả của tab Kiểm tra (F03 R6) cho test / dev trên engine giả; engine thật: `service-views` (T-03-10).
import type { ApiOutput, ApiParsedInput, CheckResultView, CheckRunView, Id } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`, như `fake/steps.ts`). */
export interface ChecksHandlerHost {
  handle(name: 'session.checks', fn: (input: ApiParsedInput<'session.checks'>) => ApiOutput<'session.checks'>): void;
}

const SHA = 'c0ffee1'.padEnd(40, '0');
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

export function fakeCheckResult(name: string, patch: Partial<CheckResultView> = {}): CheckResultView {
  return { name, status: 'passed', exitCode: 0, durationMs: 12_000, summary: null, findings: [], cached: false, flaky: false, outputTail: null, outputTruncated: false, ...patch };
}

/** Lần chạy `check` giả; `run` = số thứ tự step run (khớp `fake/steps.ts`). */
export function fakeCheckRun(stepId: string, run: number, results: CheckResultView[] | null, patch: Partial<Omit<CheckRunView, 'uses' | 'output'>> = {}): CheckRunView {
  return {
    stepRunId: fakeId(run, '01R'),
    stepId,
    attempt: 1,
    state: results === null ? 'running' : results.every((r) => r.status === 'passed') ? 'passed' : 'failed',
    auto: false,
    startedAt: T0 + run * 60_000,
    endedAt: results === null ? null : T0 + run * 60_000 + 31_000,
    ...patch,
    uses: 'check',
    output: results === null ? null : { checkedSha: SHA, results },
  };
}

/** Workflow `implement` giả: lần 2 của `test` trượt (findings + output), lần 1 qua (cache), policy tự động có vi phạm. */
export function fakeImplementChecks(): CheckRunView[] {
  return [
    {
      stepRunId: fakeId(6, '01R'),
      stepId: 'policy',
      attempt: 1,
      state: 'failed',
      auto: true,
      startedAt: T0 + 360_000,
      endedAt: T0 + 362_000,
      uses: 'policy',
      output: {
        checkedSha: SHA,
        overridden: false,
        violations: [
          { rule: 'protected_paths', file: '.github/workflows/ci.yml', detail: 'File thuộc đường dẫn bảo vệ .github/**', heuristic: false },
          { rule: 'tests.forbid_new_skip', file: 'src/a.test.ts', detail: 'Thêm test bị bỏ qua', heuristic: true },
        ],
      },
    },
    fakeCheckRun(
      'test',
      5,
      [
        fakeCheckResult('lint', { cached: true, durationMs: 0 }),
        fakeCheckResult('unit', {
          status: 'failed',
          exitCode: 1,
          durationMs: 31_000,
          summary: '410 passed, 2 failed',
          findings: [
            { file: 'src/validate/email.test.ts', line: 12, severity: 'major', message: 'expected true, got false' },
            { file: null, line: null, severity: 'info', message: 'Chạy 412 test' },
          ],
          outputTail: 'FAIL src/validate/email.test.ts\n  ✕ rejects "a@"\n',
          outputTruncated: true,
        }),
      ],
      { attempt: 2 },
    ),
    fakeCheckRun('test', 3, [fakeCheckResult('lint'), fakeCheckResult('unit', { flaky: true })]),
  ];
}

/** Trang theo `limit`; cursor = vị trí bắt đầu (chuỗi số). Lọc `stepRunId` như engine thật. */
export function registerFakeChecks(engine: ChecksHandlerHost, store: Map<Id, CheckRunView[]>): void {
  engine.handle('session.checks', ({ sessionId, stepRunId, cursor, limit }) => {
    const all = (store.get(sessionId) ?? []).filter((r) => stepRunId === undefined || r.stepRunId === stepRunId);
    const from = cursor === undefined ? 0 : Number(cursor);
    const items = all.slice(from, from + limit);
    return { items, nextCursor: from + limit < all.length ? String(from + limit) : null };
  });
}

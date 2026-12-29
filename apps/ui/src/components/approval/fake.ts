// Dữ liệu giả cho thẻ duyệt (test và chế độ dev): payload plan / changes / policy, diff + checks tóm tắt, và
// `approval.decide` có luật như engine (comment bắt buộc, override ≥ 10, quyết định lần hai → `conflict`, R9).
import {
  ApiFailure,
  apiError,
  decisionInputSpec,
  validateInputValues,
  MIN_REASON_CHARS,
  type CheckRunView,
  type DiffFileView,
  type FindingView,
  type InputValues,
  type StepView,
} from '@aidev/contracts';
import type { FakeEngine } from '../../dev/fake-engine.ts';
import { fakeSession } from '../../screens/sessions/fake/sessions.ts';
import { fakeStep } from '../../screens/sessions/fake/steps.ts';
import { fakeId } from '../../screens/sessions/fake/transcript.ts';
import type { ApprovalCardInfo } from './ApprovalCard.tsx';
import type { DecisionPayload, InputPayload, PolicyPayload, ReviewPayload } from './model.ts';

const SHA = 'a'.repeat(40);

export const FAKE_APPROVAL: ApprovalCardInfo = { id: fakeId(9001), sessionId: fakeId(9002), title: 'Duyệt thay đổi ABC-123', createdAt: Date.parse('2026-12-17T01:00:00.000Z') };

export function fakeReviewPayload(patch: Partial<ReviewPayload> = {}): ReviewPayload {
  return {
    kind: 'changes',
    title: 'Duyệt thay đổi ABC-123',
    expiresAt: null,
    show: ['diff', 'checks'],
    onChanges: 'implement',
    headSha: SHA,
    baseStatus: null,
    scopeDrift: null,
    ...patch,
  };
}

export function fakePolicyPayload(patch: Partial<PolicyPayload> = {}): PolicyPayload {
  return {
    kind: 'policy_override',
    title: 'Vi phạm policy',
    expiresAt: null,
    checkedSha: SHA,
    violations: [
      { rule: 'protected_paths', file: 'src/auth/login.ts', detail: 'Sửa file được bảo vệ', heuristic: false },
      { rule: 'tests.forbid_new_skip', file: 'test/login.test.ts', detail: 'Thêm test bị skip', heuristic: true },
      { rule: 'max_diff_lines', file: null, detail: 'Diff 1 200 dòng, trần 800', heuristic: false },
    ],
    ...patch,
  };
}

const file = (path: string, added: number | null, deleted: number | null): DiffFileView => ({
  path,
  status: 'modified',
  added,
  deleted,
  protected: false,
  runnerConfig: false,
  binary: added === null,
});

export const FAKE_DIFF_FILES: DiffFileView[] = [file('src/a.ts', 200, 10), file('src/b.ts', 10, 2), file('logo.png', null, null)];

export const FAKE_CHECK_RUN: CheckRunView = {
  stepRunId: fakeId(9003),
  stepId: 'check',
  attempt: 1,
  state: 'passed',
  auto: false,
  uses: 'check',
  startedAt: Date.parse('2026-12-17T00:58:00.000Z'),
  endedAt: Date.parse('2026-12-17T00:59:00.000Z'),
  output: {
    checkedSha: SHA,
    results: (['unit', 'lint'] as const).map((name, i) => ({
      name,
      status: i === 0 ? 'passed' : 'failed',
      exitCode: i,
      durationMs: 1000,
      summary: null,
      findings: [],
      cached: false,
      flaky: false,
      outputTail: null,
      outputTruncated: false,
    })),
  },
};

/** Một bước `check` đã chạy và kết quả của nó, cho `registerFakeApproval({ checks })`. */
export function fakeCheckStep(stepId: string, n: number, results: Record<string, 'passed' | 'failed'>, opts: { sha?: string; state?: StepView['state'] } = {}): FakeStepRun {
  const base = FAKE_CHECK_RUN.uses === 'check' ? FAKE_CHECK_RUN.output?.results[0] : undefined;
  if (!base) throw new Error('FAKE_CHECK_RUN');
  const state = opts.state ?? (Object.values(results).includes('failed') ? 'failed' : 'passed');
  const step = { ...fakeStep(stepId, { uses: 'check', state, attempts: 1 }), lastStepRunId: fakeId(9200 + n) };
  const output = { checkedSha: opts.sha ?? SHA, results: Object.entries(results).map(([name, status]) => ({ ...base, name, status })) };
  return { step, run: { ...FAKE_CHECK_RUN, stepRunId: fakeId(9200 + n), stepId, state: state === 'failed' ? 'failed' : 'passed', uses: 'check', output } };
}

/** Bước `policy` đã chạy, có các vi phạm của `fakePolicyPayload`. */
export function fakePolicyStep(n: number): FakeStepRun {
  const step = { ...fakeStep('policy', { uses: 'policy', auto: true, state: 'passed', attempts: 1 }), lastStepRunId: fakeId(9200 + n) };
  const output = { checkedSha: SHA, violations: fakePolicyPayload().violations, overridden: true };
  return { step, run: { ...FAKE_CHECK_RUN, stepRunId: fakeId(9200 + n), stepId: 'policy', auto: true, uses: 'policy', output } };
}

export interface FakeStepRun {
  step: StepView;
  run: CheckRunView;
}

const DEFAULT_CHECKS: FakeStepRun[] = [{ step: { ...fakeStep('check', { uses: 'check', state: 'passed', attempts: 1 }), lastStepRunId: FAKE_CHECK_RUN.stepRunId }, run: FAKE_CHECK_RUN }];

/** `session.diff`, `session.steps`, `session.checks` tóm tắt và `approval.decide` cho engine giả; trả tập approval đã quyết. */
export function registerFakeApproval(engine: FakeEngine, opts: { moreFiles?: number; findings?: FindingView[]; checks?: FakeStepRun[] } = {}): Set<string> {
  const decided = new Set<string>();
  registerFakeFindings(engine, opts.findings ?? []);
  engine.handle('session.diff', () => ({ files: FAKE_DIFF_FILES, moreFiles: opts.moreFiles ?? 0 }));
  const checks = opts.checks ?? DEFAULT_CHECKS;
  engine.handle('session.steps', () => ({ items: checks.map((c) => c.step) }));
  engine.handle('session.checks', ({ stepRunId }) => ({ items: checks.map((c) => c.run).filter((r) => stepRunId === undefined || r.stepRunId === stepRunId), nextCursor: null }));
  engine.handle('approval.decide', (input) => {
    const len = input.comment?.trim().length ?? 0;
    if ((input.decision === 'request_changes' || input.decision === 'reject') && len === 0) {
      throw new ApiFailure(apiError('invalid_input', 'comment_required'));
    }
    if (input.decision === 'override' && len < MIN_REASON_CHARS) throw new ApiFailure(apiError('invalid_input', 'reason_too_short'));
    if (decided.has(input.approvalId)) throw new ApiFailure(apiError('conflict', 'approval_already_decided'));
    decided.add(input.approvalId);
    return { session: fakeSession() };
  });
  return decided;
}

export function fakeInputPayload(patch: Partial<InputPayload> = {}): InputPayload {
  return {
    kind: 'input',
    title: 'Chọn phạm vi test',
    expiresAt: null,
    question: 'Chạy bộ test nào trước khi mở PR?',
    schema: {
      scope: { type: 'enum', values: ['smoke', 'full'], label: 'Phạm vi' },
      note: { type: 'string', max_length: 20, label: 'Ghi chú' },
      retries: { type: 'integer', min: 0, max: 5, label: 'Số lần thử lại' },
      parallel: { type: 'boolean', label: 'Chạy song song' },
    },
    ...patch,
  };
}

export function fakeDecisionPayload(patch: Partial<DecisionPayload> = {}): DecisionPayload {
  return {
    kind: 'decision',
    title: 'Phân loại yêu cầu',
    expiresAt: null,
    decisionId: fakeId(9004),
    point: 'step:triage',
    question: 'Yêu cầu này thuộc loại nào?',
    options: [
      { label: 'bugfix', probability: 0.31 },
      { label: 'feature', probability: 0.62 },
      { label: 'other', probability: 0.07 },
    ],
    ...patch,
  };
}

/** `input.submit` dạng approval cho engine giả: kiểm bằng `validateInputValues` như engine, lần hai → `conflict`. */
export function registerFakeInput(engine: FakeEngine, payload: InputPayload | DecisionPayload): Map<string, InputValues> {
  const answered = new Map<string, InputValues>();
  engine.handle('input.submit', (input) => {
    if (!('approvalId' in input)) throw new ApiFailure(apiError('unsupported', 'fake_not_implemented'));
    if (answered.has(input.approvalId)) throw new ApiFailure(apiError('conflict', 'approval_already_decided'));
    const r = validateInputValues(payload.kind === 'decision' ? decisionInputSpec(payload) : payload.schema, input.values);
    if (!r.ok) throw new ApiFailure(apiError('invalid_input', 'input_values'));
    answered.set(input.approvalId, r.values);
    return { session: fakeSession() };
  });
  return answered;
}

export function fakeFinding(n: number, patch: Partial<FindingView> = {}): FindingView {
  return {
    id: fakeId(9100 + n),
    severity: 'major',
    file: 'src/auth/login.ts',
    line: 10 + n,
    message: `Thiếu kiểm tra null ${n}`,
    source: 'review',
    state: 'open',
    firstSeenIteration: 1,
    lastSeenIteration: 2,
    markedProbability: null,
    note: null,
    mergedInto: null,
    updatedAt: Date.parse('2026-12-17T00:59:00.000Z'),
    ...patch,
  };
}

/**
 * `session.findings` / `finding.dismiss` / `finding.reopen` cho engine giả, luật như engine (02 §10.3, F09 R12): bỏ qua
 * chỉ finding còn mở, lý do ≥ 10 (schema contracts đã kiểm), mở lại chỉ finding `dismissed` (khác → `conflict`),
 * mở lại xoá lý do. Trả kho finding theo `id` để test đổi trạng thái "ở nơi khác".
 */
export function registerFakeFindings(engine: FakeEngine, findings: readonly FindingView[]): Map<string, FindingView> {
  const store = new Map(findings.map((f) => [f.id, f]));
  const get = (id: string) => {
    const f = store.get(id);
    if (!f) throw new ApiFailure(apiError('not_found', 'finding_not_found'));
    return f;
  };
  engine.handle('session.findings', ({ states, cursor, limit }) => {
    const all = [...store.values()].filter((f) => (states === undefined || states.includes(f.state)) && (cursor === undefined || f.id > cursor));
    const items = all.slice(0, limit);
    return { items, nextCursor: all.length > limit ? (items.at(-1)?.id ?? null) : null };
  });
  engine.handle('finding.dismiss', ({ findingId, reason }) => {
    const f = get(findingId);
    if (f.state !== 'open' && f.state !== 'reopened' && f.state !== 'marked_resolved') throw new ApiFailure(apiError('conflict', 'finding_not_open'));
    store.set(findingId, { ...f, state: 'dismissed', note: reason, markedProbability: null });
    return { ok: true };
  });
  engine.handle('finding.reopen', ({ findingId }) => {
    const f = get(findingId);
    if (f.state !== 'dismissed') throw new ApiFailure(apiError('conflict', 'finding_not_dismissed'));
    store.set(findingId, { ...f, state: 'reopened', note: null });
    return { ok: true };
  });
  return store;
}

// Dữ liệu giả cho thẻ duyệt (test và chế độ dev): payload plan / changes / policy, diff + checks tóm tắt, và
// `approval.decide` có luật như engine (comment bắt buộc, override ≥ 10, quyết định lần hai → `conflict`, R9).
import { ApiFailure, apiError, MIN_REASON_CHARS, type CheckRunView, type DiffFileView } from '@aidev/contracts';
import type { FakeEngine } from '../../dev/fake-engine.ts';
import { fakeSession } from '../../screens/sessions/fake/sessions.ts';
import { fakeId } from '../../screens/sessions/fake/transcript.ts';
import type { ApprovalCardInfo } from './ApprovalCard.tsx';
import type { PolicyPayload, ReviewPayload } from './model.ts';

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

/** `session.diff`, `session.checks` tóm tắt và `approval.decide` cho engine giả; trả tập approval đã quyết. */
export function registerFakeApproval(engine: FakeEngine, opts: { moreFiles?: number } = {}): Set<string> {
  const decided = new Set<string>();
  engine.handle('session.diff', () => ({ files: FAKE_DIFF_FILES, moreFiles: opts.moreFiles ?? 0 }));
  engine.handle('session.checks', () => ({ items: [FAKE_CHECK_RUN], nextCursor: null }));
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

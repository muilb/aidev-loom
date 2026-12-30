// Session mẫu của bản dev (`vite dev`): workflow có hai bước `decide` — một bước Jev tự quyết, một bước Jev không chắc nên
// người chọn — cùng quyết định của điểm built-in. Event dựng từ chính các bản ghi như lõi làm khi ghi `decisions`.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type AuditEventView, type DecisionListItem, type DomainEventView, type Id } from '@aidev/contracts';
import { FAKE_PROJECT_IDS } from '../../projects/fake.ts';
import { FAKE_PR, registerFakePrFeedback, type PrFeedbackHandlerHost } from '../../pr-feedback/fake.ts';
import { SAMPLE_DECISIONS } from '../../settings/fake-jev.ts';
import { fakeImplementChecks, registerFakeChecks, type ChecksHandlerHost } from './checks.ts';
import { fakeGit, fakeImplementDiff, registerFakeDiff, type DiffHandlerHost } from './diff.ts';
import { fakeEvent, registerFakeEvents, type EventsHandlerHost } from './events.ts';
import { fakeReviewer, fakeReviewFinding, fakeReviewRun, registerFakeReviews, type ReviewsHandlerHost } from './reviews.ts';
import { fakeSession } from './sessions.ts';
import { fakeStep, registerFakeSteps, type StepsHandlerHost } from './steps.ts';
import { fakeId, fakeTranscript, registerFakeTranscript, type TranscriptHandlerHost } from './transcript.ts';
import { fakeNode, fakeTree } from './tree.ts';

const SESSION = fakeSession({ id: '01JFAKESES0000000000000001', title: 'Thêm validate email', projectId: FAKE_PROJECT_IDS.webShop, git: fakeGit({ prUrl: FAKE_PR }) });
const T0 = SESSION.createdAt;

/** Bản ghi `decisions` giả: Jev tự quyết, đủ số; `patch` cho các nguồn khác. */
export function fakeDecision(n: number, patch: Partial<DecisionListItem> = {}): DecisionListItem {
  return {
    id: fakeId(n, '01JFAKEDEC1'), sessionId: SESSION.id, stepRunId: null, point: 'step:triage', label: 'feature', probability: 0.86, threshold: 0.85, source: 'jev',
    cause: null, model: 'jev-1.14.0', error: null, latencyMs: 412, truncated: false, createdAt: T0 + n * 1000, ...patch,
  };
}

/** Event đúng dạng lõi phát cho một bản ghi: có `cause` → `decision_escalated`. */
export function fakeDecisionEvent(id: number, d: DecisionListItem): DomainEventView {
  const { id: decisionId, point, label, probability, threshold, source, model, cause } = d;
  const actor = source === 'human' ? 'user' : 'system';
  return cause !== null
    ? fakeEvent(d.sessionId ?? SESSION.id, id, 'decision_escalated', actor, { decisionId, point, cause })
    : fakeEvent(d.sessionId ?? SESSION.id, id, 'decision_made', actor, { decisionId, point, label: label ?? '', probability, threshold, source, model });
}

/** Câu hỏi đã gửi của bước `triage` (đã xáo phương án, có `other`) và của bước `risk`. */
const TRIAGE_Q = { type: 'choice', instructions: 'What kind of change does this task require?', criteria: { bugfix: 'Fixes existing behaviour', feature: 'Adds new behaviour', docs: null, other: null } } as const;
const RISK_Q = { type: 'choice', instructions: 'How risky is this change?', criteria: { 'needs-review': null, safe: null, other: null } } as const;
const RESOLVED_Q = { type: 'noul', instructions: 'Does the new diff resolve the finding?' } as const;

const OF_SESSION = [
  fakeDecision(1, { stepRunId: fakeId(1, '01R'), question: TRIAGE_Q, probabilities: { feature: 0.86, bugfix: 0.11, docs: 0.02, other: 0.01 }, confidence: 0.9, hasState: true }),
  fakeDecision(2, {
    stepRunId: fakeId(2, '01R'), point: 'step:risk', label: null, probability: null, threshold: 0.8, cause: 'uncertain', latencyMs: 655, truncated: true,
    question: RISK_Q, probabilities: { 'needs-review': 0.55, safe: 0.4, other: 0.05 }, confidence: 0.6, hasState: true,
  }),
  fakeDecision(3, {
    stepRunId: fakeId(2, '01R'), point: 'step:risk', label: 'needs-review', probability: null, threshold: null, source: 'human', model: null, latencyMs: null,
    question: RISK_Q, probabilities: null, confidence: null, hasState: false,
  }),
  fakeDecision(4, {
    stepRunId: fakeId(3, '01R'), point: 'review.finding_resolved', label: 'yes', probability: 0.9375, threshold: 0.9, latencyMs: 812,
    question: RESOLVED_Q, probabilities: { yes: 0.9375, no: 0.0625 }, confidence: null, hasState: true,
  }),
  fakeDecision(5, {
    stepRunId: fakeId(3, '01R'), point: 'review.same_finding', label: 'no', probability: null, threshold: 0.85, source: 'default', cause: 'error', model: null, latencyMs: 9120,
    error: { code: 'rate_limited', status: 429, requestId: 'req_01fake', message: 'Too many requests' },
  }),
];
export const DEV_DECISIONS: readonly DecisionListItem[] = [...SAMPLE_DECISIONS, ...OF_SESSION];

const STEPS = [
  fakeStep('triage', { run: 1, uses: 'decide', state: 'passed', attempts: 1, durationMs: 1_000, decision: { label: 'feature', probability: 0.86 } }),
  fakeStep('risk', { run: 2, uses: 'decide', state: 'passed', attempts: 1, durationMs: 64_000, decision: { label: 'needs-review', probability: null } }),
  fakeStep('review', { run: 3, state: 'running', attempts: 1 }),
  fakeStep('policy', { uses: 'policy', auto: true }),
  fakeStep('pr', { uses: 'git.pr' }),
];

const REVIEW = fakeReviewRun(7, [
  fakeReviewer(1, [
    fakeReviewFinding(1, 'Chưa có validate email theo yêu cầu.', { file: null, line: null }), fakeReviewFinding(2, 'Biểu thức cho qua email thiếu tên miền cấp cao.', { file: 'src/validate/email.ts' }),
    fakeReviewFinding(3, 'Tên biến khó hiểu.', { file: 'src/khac.ts', severity: 'minor', state: 'dismissed' }),
  ]),
  fakeReviewer(2, [], { provider: 'codex', model: 'gpt-x' }),
], {}, [{ kind: 'text', chars: 1200, inlined: true }, { kind: 'file', path: 'docs/yeu-cau.md', chars: 4300, inlined: true }, { kind: 'file', path: 'docs/lich-su.md', chars: 91_000, inlined: false }]);

/** Id event tính chung mọi session (như bảng `events`): đánh số tiếp sau event mẫu của màn Audit (`audit/fake.ts`). */
const FIRST_EVENT_ID = 11;
const EVENTS: readonly DomainEventView[] = [
  fakeEvent(SESSION.id, FIRST_EVENT_ID, 'session_created', 'user', { workflowId: SESSION.workflow.id, title: SESSION.title }),
  ...OF_SESSION.map((d, i) => fakeDecisionEvent(FIRST_EVENT_ID + 1 + i, d)),
];
/** Cùng các event đó ở màn Audit: bấm là tới đúng hàng trong tab Sự kiện (F13 R5). */
export const DEV_AUDIT_EVENTS: readonly AuditEventView[] = EVENTS.map((e) => ({ ...e, session: { seq: SESSION.seq, title: SESSION.title, projectId: SESSION.projectId } }));

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`: file đó gọi hàm này). */
interface TreeHandlerHost {
  handle<N extends 'session.tree' | 'session.get'>(name: N, fn: (input: ApiParsedInput<N>) => ApiOutput<N>): void;
}

export function registerDevSession(engine: TreeHandlerHost & TranscriptHandlerHost & StepsHandlerHost & EventsHandlerHost & PrFeedbackHandlerHost & ChecksHandlerHost & ReviewsHandlerHost & DiffHandlerHost): void {
  const of = <T>(v: T): Map<Id, T> => new Map([[SESSION.id, v]]);
  engine.handle('session.tree', () =>
    fakeTree({ projects: [{ project: { id: FAKE_PROJECT_IDS.webShop, name: 'web-shop', path: 'D:\\repos\\web shop' }, roots: [fakeNode(1, { id: SESSION.id, title: SESSION.title, state: SESSION.state })] }] }),
  );
  engine.handle('session.get', ({ sessionId }) => {
    if (sessionId !== SESSION.id) throw new ApiFailure(apiError('not_found', `session ${sessionId}`));
    return SESSION;
  });
  registerFakeTranscript(engine, of(fakeTranscript(SESSION.id, 1)));
  registerFakeSteps(engine, of(STEPS));
  registerFakeEvents(engine, of([...EVENTS]));
  registerFakeChecks(engine, of(fakeImplementChecks()));
  registerFakeReviews(engine, of([REVIEW]));
  registerFakeDiff(engine, of(fakeImplementDiff()));
  registerFakePrFeedback(engine, SESSION);
}

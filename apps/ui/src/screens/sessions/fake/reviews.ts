// Dữ liệu giả của các lần chạy bước `review` (F07 §5) cho test / dev trên engine giả; engine thật: `service-findings` (T-07-12).
import type { ApiOutput, ApiParsedInput, Id, ReviewerView, ReviewFindingView, ReviewRunView } from '@aidev/contracts';
import { fakeId } from './transcript.ts';

/** Phần của engine giả cần ở đây (không import `dev/fake-engine.ts`, như `fake/checks.ts`). */
export interface ReviewsHandlerHost {
  handle(name: 'session.reviews', fn: (input: ApiParsedInput<'session.reviews'>) => ApiOutput<'session.reviews'>): void;
}

export const fakeReviewFinding = (n: number, message: string, patch: Partial<ReviewFindingView> = {}): ReviewFindingView =>
  ({ id: fakeId(n, '01F'), severity: 'major', file: 'src/a.ts', line: n, message, state: 'open', ...patch });

export const fakeReviewer = (n: number, findings: ReviewFindingView[], patch: Partial<ReviewerView> = {}): ReviewerView =>
  ({ reporter: `review#${n}`, provider: 'claude', model: 'claude-sonnet-x', verdict: findings.length > 0 ? 'fail' : 'pass', findings, ...patch });

/** `run` = số thứ tự step run (khớp `fake/steps.ts`); `reviewers` null = chưa có kết quả. */
export function fakeReviewRun(run: number, reviewers: ReviewerView[] | null, patch: Partial<ReviewRunView> = {}, context: NonNullable<ReviewRunView['output']>['context'] = []): ReviewRunView {
  const verdict = reviewers?.some((r) => r.verdict === 'fail') ? 'fail' : 'pass';
  return {
    stepRunId: fakeId(run, '01R'), stepId: 'review', attempt: 1, iteration: 1, state: reviewers === null ? 'running' : verdict === 'fail' ? 'failed' : 'passed', reason: null,
    startedAt: null, endedAt: null, output: reviewers && { checkedSha: 'c0ffee1'.padEnd(40, '0'), verdict, reviewers, context }, ...patch,
  };
}

/** Trang theo `limit`; cursor = vị trí bắt đầu (chuỗi số). Lọc `stepRunId` như engine thật. */
export function registerFakeReviews(engine: ReviewsHandlerHost, store: Map<Id, ReviewRunView[]>): void {
  engine.handle('session.reviews', ({ sessionId, stepRunId, cursor, limit }) => {
    const all = (store.get(sessionId) ?? []).filter((r) => stepRunId === undefined || r.stepRunId === stepRunId);
    const from = cursor === undefined ? 0 : Number(cursor);
    return { items: all.slice(from, from + limit), nextCursor: from + limit < all.length ? String(from + limit) : null };
  });
}

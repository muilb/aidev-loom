// T-07-12: hợp đồng query `session.reviews` (F07 §5, §6; 02 §11).
import { expect, it } from 'vitest';
import { apiKind, ENGINE_QUERIES, REVIEW_LIMITS, REVIEWERS_MAX, type ReviewRunView } from '../src/index.ts';

const SID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D3';
const RUN = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D6';
const finding = { id: '01JBZ8Q3W5V6X7Y8Z9A0B1C2D7', severity: 'major', file: null, line: null, message: 'thiếu AC-2', state: 'open' } as const;
const reviewer = (n: number, findings: readonly unknown[] = [finding]) => ({ reporter: `soat#${n}`, provider: 'fake', model: 'fake-b', verdict: 'fail', findings });
const output = (over: object = {}) => ({ checkedSha: 'a'.repeat(40), verdict: 'fail', reviewers: [reviewer(1)], context: [{ kind: 'file', path: 'docs/plan.md', chars: 10, inlined: true }], ...over });
const run = (over: object = {}) => ({ stepRunId: RUN, stepId: 'soat', attempt: 1, iteration: 1, state: 'failed', reason: 'step_failed', startedAt: 1, endedAt: 2, output: output(), ...over });
const { input, output: page } = ENGINE_QUERIES['session.reviews'];
const ok = (item: object) => page.safeParse({ items: [item], nextCursor: null }).success;

it('INV-11: là query, trang mặc định 5 và tối đa 20 lần chạy, lọc được một lần chạy', () => {
  expect(apiKind('session.reviews')).toBe('query');
  expect(input.parse({ sessionId: SID })).toEqual({ sessionId: SID, limit: 5 });
  expect(input.safeParse({ sessionId: SID, stepRunId: RUN, limit: 20 }).success).toBe(true);
  expect(input.safeParse({ sessionId: SID, limit: 21 }).success).toBe(false);
});

it('mỗi reviewer có finding riêng, finding không có file hợp lệ; lần chạy chưa có kết quả thì output null kèm lý do', () => {
  const full: ReviewRunView = page.parse({ items: [run()], nextCursor: null }).items[0] as ReviewRunView;
  expect(full.output?.reviewers[0]?.findings).toEqual([finding]);
  expect(full.output?.unseen).toBeUndefined();
  expect(ok(run({ output: output({ unseen: { count: 1, total: 3, files: ['a.ts'] } }) }))).toBe(true);
  expect(ok(run({ output: null, reason: 'review_invalid' }))).toBe(true);
  expect(ok(run({ output: null, state: 'running', reason: null, endedAt: null }))).toBe(true);
});

it('quá số reviewer, quá số finding, khoá reviewer sai dạng, trường lạ → không nhận', () => {
  expect(ok(run({ output: output({ reviewers: Array.from({ length: REVIEWERS_MAX + 1 }, (_, i) => reviewer(i + 1)) }) }))).toBe(false);
  expect(ok(run({ output: output({ reviewers: [reviewer(1, Array(REVIEW_LIMITS.findings + 1).fill(finding))] }) }))).toBe(false);
  expect(ok(run({ output: output({ reviewers: [{ ...reviewer(1), reporter: 'soat' }] }) }))).toBe(false);
  expect(ok(run({ output: output({ reviews: [] }) }))).toBe(false);
});

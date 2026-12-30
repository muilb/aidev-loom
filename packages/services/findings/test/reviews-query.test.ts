// T-07-12: query `session.reviews` (F07 §5, §6; 02 §11) trên bảng thật.
import { ApiFailure, type Db, ENGINE_QUERIES, type FindingSeverity } from '@aidev/contracts';
import type { FindingsPort, StepRunRow } from '@aidev/kernel';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createFindingsPort, type ReportedFinding, sessionReviews } from '../src/index.ts';
import { openDb } from './helpers/db.ts';

const S = '01JF0000000000000000000S01';
const OTHER = '01JF0000000000000000000S02';
const PLAIN = '01JF0000000000000000000S03';
const SHA = 'a'.repeat(40);
const { input, output: page } = ENGINE_QUERIES['session.reviews'];
let db: Db;
let port: FindingsPort;
let seq = 0;

beforeEach(() => {
  db = openDb();
  port = createFindingsPort({ db, now: () => 1_000 + seq });
  seq = 0;
  const code = { id: 'code', uses: 'agent', with: { role: 'implementer', profile: 'workspace-write', prompt: 'sửa' } };
  const flow = (...more: object[]) => JSON.stringify({ workflow: { schema: 'aidev/workflow@1', id: 'soat', title: 'soat', workspace: 'worktree', steps: [code, ...more] } });
  db.prepare("INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', ?, 1), ('h0', ?, 1)")
    .run(flow({ id: 'soat', uses: 'review', with: {} }, { id: 'test', uses: 'check', with: { checks: ['unit'] } }), flow());
  for (const [id, n, hash] of [[S, 1, 'h'], [OTHER, 2, 'h'], [PLAIN, 3, 'h0']] as const) {
    db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES (?, ?, ?, 't', '{}', 'running', 1, 1)`).run(id, n, hash);
  }
});
afterEach(() => db.close());

/** Một lần chạy đã ghi. `out` vắng = lần chạy không có kết quả. */
function run(stepId: string, iteration: number, o: { out?: unknown; findings?: ReportedFinding[]; reason?: string } = {}): string {
  const id = `01JF00000000000000000R${String(++seq).padStart(4, '0')}`;
  db.prepare("INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, reason, output_json) VALUES (?, ?, ?, ?, ?, 'failed', ?, ?)")
    .run(id, S, stepId, iteration, iteration, o.reason ?? 'step_failed', o.out === undefined ? null : JSON.stringify(o.out));
  const sr: StepRunRow = { id, sessionId: S, stepId, attempt: iteration, iteration, cause: null, state: 'running', outputJson: null, reason: null };
  port.applyFindings(sr, o.findings ?? [], 'full')(db, () => {
    throw new Error('không phát event');
  });
  return id;
}
const out = (reviewers = 1) => ({
  checkedSha: SHA, verdict: 'fail', context: [{ kind: 'file', path: 'docs/plan.md', chars: 9, inlined: true }],
  reviews: Array.from({ length: reviewers }, (_, i) => ({ reporter: `soat#${i + 1}`, provider: 'fake', model: `m${i + 1}`, verdict: 'fail' })),
});
const f = (n: number, severity: FindingSeverity, message: string, over: Partial<ReportedFinding> = {}): ReportedFinding =>
  ({ reporter: `soat#${n}`, source: 'review', file: 'a.ts', line: 1, severity, message, ...over });
/** Đi qua schema của API như router. */
const ask = (q: object = {}) => page.parse(sessionReviews(db, input.parse({ sessionId: S, ...q })));

it('mỗi reviewer có finding riêng, mức của chính lần báo, nặng đứng trước; trạng thái là trạng thái hiện tại', () => {
  run('soat', 1, { out: out(2), findings: [f(1, 'minor', 'thiếu test'), f(1, 'major', 'thiếu AC-2', { file: null, line: null }), f(2, 'critical', 'thiếu test', { line: 7 })] });
  const [first] = ask().items;
  expect(first).toMatchObject({ stepId: 'soat', attempt: 1, iteration: 1, state: 'failed', reason: 'step_failed', output: { checkedSha: SHA, verdict: 'fail', context: [{ path: 'docs/plan.md' }] } });
  const seen = () => ask().items[0]?.output?.reviewers.map((r) => [r.model, r.findings.map((x) => [x.severity, x.message, x.file, x.line, x.state])]);
  expect(seen()).toEqual([
    ['m1', [['major', 'thiếu AC-2', null, null, 'open'], ['minor', 'thiếu test', 'a.ts', 1, 'open']]],
    ['m2', [['critical', 'thiếu test', 'a.ts', 7, 'open']]],
  ]);
  const [a, b] = ask().items[0]?.output?.reviewers.map((r) => r.findings.at(-1)?.id) ?? [];
  expect(a).toBe(b);
  run('soat', 2, { out: out(2) });
  expect(ask({ stepRunId: first?.stepRunId }).items[0]?.output?.reviewers.flatMap((r) => r.findings.map((x) => x.state))).toEqual(['resolved', 'resolved', 'resolved']);
  expect(ask().items[0]?.output?.reviewers.map((r) => r.findings)).toEqual([[], []]);
});

it('báo lại bằng ref với lời khác → mỗi lần chạy giữ lời của lần đó; bản ghi thô hỏng → dùng lời của finding', () => {
  const one = run('soat', 1, { out: out(), findings: [f(1, 'major', 'thiếu kiểm số âm')] });
  const id = ask().items[0]?.output?.reviewers[0]?.findings[0]?.id as string;
  const two = run('soat', 2, { out: out(), findings: [f(1, 'major', 'vẫn chưa chặn số âm', { id })] });
  const said = (stepRunId: string) => ask({ stepRunId }).items[0]?.output?.reviewers[0]?.findings.map((x) => [x.id, x.message]);
  expect([said(one), said(two)]).toEqual([[[id, 'thiếu kiểm số âm']], [[id, 'vẫn chưa chặn số âm']]]);
  db.prepare("UPDATE finding_occurrences SET raw_json = '{' WHERE step_run_id = ?").run(two);
  expect(said(two)).toEqual([[id, 'thiếu kiểm số âm']]);
});

it('chỉ bước review, mới nhất trước, có trang; lần chạy không có kết quả → output null kèm lý do', () => {
  const ids = [run('soat', 1, { out: out() }), run('soat', 2, { reason: 'review_invalid', out: { note: 'dở' } }), run('soat', 3, { reason: 'review_invalid' })];
  run('test', 3);
  run('code', 3);
  const one = ask({ limit: 2 });
  expect(one.items.map((r) => [r.stepRunId, r.output, r.reason])).toEqual([[ids[2], null, 'review_invalid'], [ids[1], null, 'review_invalid']]);
  const two = ask({ limit: 2, cursor: one.nextCursor });
  expect([two.items.map((r) => r.stepRunId), two.nextCursor]).toEqual([[ids[0]], null]);
});

it('session lạ → not_found; session không có bước review → rỗng; lần chạy của session khác không lộ ra', () => {
  const id = run('soat', 1, { out: out() });
  expect(() => ask({ sessionId: '01JF0000000000000000000S99' })).toThrow(ApiFailure);
  for (const sessionId of [PLAIN, OTHER]) expect(ask({ sessionId })).toEqual({ items: [], nextCursor: null });
  expect(ask({ sessionId: OTHER, stepRunId: id }).items).toEqual([]);
});

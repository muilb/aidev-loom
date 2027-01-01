// T-03-41: `session.iterations` trên dữ liệu ghi tay: cách đếm vấn đề theo vòng, trần, dữ liệu hỏng. Chạy thật: `engine-host/test/session-iterations.test.ts`.
import { ENGINE_QUERIES, ITERATION_MESSAGE_MAX, WorkflowSchema, type ApiOutput } from '@aidev/contracts';
import { harness, type Harness } from '@aidev/kernel/testing';
import { afterEach, expect, it } from 'vitest';
import { registerIterationsViewHandlers } from '../src/iterations.ts';

const SESSION = '01JF0000000000000000000S02';
const KEY = `ghp_${'a1B2'.repeat(9)}`;
const id = (kind: string, n: number) => `01JF00000000000000000${kind}${String(n).padStart(4, '0')}`;
let h: Harness | undefined;
afterEach(() => h?.db.close());

function seed(iteration: number) {
  const x = (h = harness());
  registerIterationsViewHandlers(x.router);
  const wf = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'code', uses: 'test.a' }, { id: 'soat', uses: 'review' }, { id: 'cham', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } }, fail_when: 'not output.structured.ok' }] });
  x.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)').run('snap-vong', JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }));
  x.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, iteration, created_at, updated_at) VALUES (?, 1, 'snap-vong', 't', '{}', 'running', ?, 1, 1)`).run(SESSION, iteration);
  let n = 0;
  const run = (stepId: string, round: number, o: { cause?: string; from?: string; output?: string; before?: string; after?: string } = {}) => {
    const runId = id('R', ++n);
    x.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, cause, cause_step_run_id, output_json, head_before, head_after)
      VALUES (?, ?, ?, ?, ?, 'passed', ?, ?, ?, ?, ?)`).run(runId, SESSION, stepId, n, round, o.cause ?? null, o.from ?? null, o.output ?? null, o.before ?? null, o.after ?? null);
    return runId;
  };
  const finding = (state: string, runs: string[], o: { closed?: string; message?: string } = {}) => {
    const findingId = id('F', ++n);
    x.db.prepare(`INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run, resolved_in_run, created_at, updated_at)
      VALUES (?, ?, ?, 'major', ?, 'review', ?, ?, ?, ?, 1, 1)`).run(findingId, SESSION, findingId, o.message ?? 'lỗi', state, runs[0], runs.at(-1), o.closed ?? null);
    for (const r of runs) x.db.prepare("INSERT INTO finding_occurrences (finding_id, step_run_id, reporter, severity) VALUES (?, ?, '', 'major')").run(findingId, r);
    return findingId;
  };
  const read = async () => ENGINE_QUERIES['session.iterations'].output.parse(await x.call<ApiOutput<'session.iterations'>>('session.iterations', { sessionId: SESSION })).items;
  return { db: x.db, run, finding, read, call: x.call };
}

it('AC-03-10: đếm theo vòng: báo lại thì vẫn còn mở ở cả hai vòng, đóng ở vòng nào tính vòng đó, bỏ qua tính vòng cuối, đã gộp thì không tính', async () => {
  const s = seed(2);
  const one = s.run('soat', 1);
  const two = s.run('soat', 2);
  s.finding('open', [one, two]);
  s.finding('resolved', [one], { closed: two });
  s.finding('dismissed', [one, two]);
  s.finding('merged_into', [one]);
  s.finding('open', [two]);
  expect((await s.read()).map((r) => r.findings)).toEqual([{ found: 1, resolved: 1, open: 2, dismissed: 1 }, { found: 3, resolved: 0, open: 2, dismissed: 0 }]);
});

it('vòng chưa chạy tới bước kiểm → `checked` là false', async () => {
  const s = seed(3);
  s.run('soat', 1);
  s.run('cham', 2);
  s.run('code', 3);
  expect((await s.read()).map((r) => r.checked)).toEqual([false, true, true]);
});

it('một vòng có nhiều commit → từ commit đầu tới commit cuối; commit không đổi → không có; lời dài thì che khoá rồi cắt; kết quả bước trước hỏng thì bỏ lời người', async () => {
  const s = seed(2);
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(40)) as [string, string, string];
  s.run('code', 1, { before: a, after: a });
  const ask = s.run('soat', 1, { output: '{hỏng' });
  const fix = s.run('code', 2, { cause: 'request_changes', from: ask, before: a, after: b });
  s.run('soat', 2, { before: b, after: c });
  s.db.prepare('INSERT INTO step_run_feedback (step_run_id, finding_id) VALUES (?, ?)').run(fix, s.finding('open', [ask], { message: `${KEY} ${'x'.repeat(4000)}` }));
  const [second, first] = await s.read();
  expect([second?.commits, first?.commits]).toEqual([{ from: a, to: c }, null]);
  expect(second?.opened).toEqual({ by: 'request_changes', stepId: 'soat', comment: null });
  expect(second?.feedback[0]?.message).toHaveLength(ITERATION_MESSAGE_MAX);
  expect(second?.feedback[0]?.message).not.toContain(KEY);
});

it('session không tồn tại → not_found; con trỏ trang sai → bị từ chối', async () => {
  const s = seed(1);
  await expect(s.call('session.iterations', { sessionId: '01JF0000000000000000000S99' })).rejects.toMatchObject({ error: { code: 'not_found' } });
  await expect(s.call('session.iterations', { sessionId: SESSION, cursor: '1 OR 1' })).rejects.toThrow();
});

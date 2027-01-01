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
  const wf = WorkflowSchema.parse({ schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' }, steps: [{ id: 'code', uses: 'test.a' }, { id: 'soat', uses: 'review' }, { id: 'unit', uses: 'check', with: { checks: ['lint', 'unit'] } }, { id: 'cham', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false } }, fail_when: 'not output.structured.ok' }] });
  x.db.prepare('INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, 1)').run('snap-vong', JSON.stringify({ isolationLevel: 'A', source: 'built-in', workflow: wf }));
  x.db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, iteration, created_at, updated_at) VALUES (?, 1, 'snap-vong', 't', '{}', 'running', ?, 1, 1)`).run(SESSION, iteration);
  let n = 0;
  const run = (stepId: string, round: number, o: { cause?: string; from?: string; output?: string | null; before?: string; after?: string; state?: string; reason?: string } = {}) => {
    const runId = id('R', ++n);
    x.db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, reason, started_at, ended_at, cause, cause_step_run_id, output_json, head_before, head_after)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(runId, SESSION, stepId, n, round, o.state ?? 'passed', o.reason ?? null, n * 10, n * 10 + 5, o.cause ?? null, o.from ?? null, o.output === undefined ? '{}' : o.output, o.before ?? null, o.after ?? null);
    return runId;
  };
  const finding = (state: string, runs: string[], o: { message?: string; source?: string } = {}) => {
    const findingId = id('F', ++n);
    x.db.prepare(`INSERT INTO findings (id, session_id, fingerprint, severity, message, source, state, first_seen_run, last_seen_run, resolved_in_run, created_at, updated_at)
      VALUES (?, ?, ?, 'major', ?, ?, ?, ?, ?, NULL, 1, 1)`).run(findingId, SESSION, findingId, o.message ?? 'lỗi', o.source ?? 'review', state, runs[0], runs.at(-1));
    for (const r of runs) x.db.prepare("INSERT INTO finding_occurrences (finding_id, step_run_id, reporter, severity) VALUES (?, ?, '', 'major')").run(findingId, r);
    return findingId;
  };
  const closedBy = (runId: string, ...ids: string[]) => ids.forEach((f) => x.db.prepare('UPDATE findings SET resolved_in_run = ? WHERE id = ?').run(runId, f));
  /** Người dùng bỏ qua / mở lại ngay sau lần chạy gần nhất. */
  const user = (type: 'finding_dismissed' | 'finding_reopened', findingId: string) =>
    x.db.prepare("INSERT INTO events (ts, session_id, type, actor, payload_json, key_id, hash_prev, hash, mac) VALUES (?, ?, ?, 'user', ?, 'k', '', '', '')").run(n * 10 + 7, SESSION, type, JSON.stringify({ findingId }));
  const read = async () => ENGINE_QUERIES['session.iterations'].output.parse(await x.call<ApiOutput<'session.iterations'>>('session.iterations', { sessionId: SESSION })).items;
  return { db: x.db, run, finding, closedBy, user, read, call: x.call };
}

const counts = (found: number, resolved: number, reopened: number, open: number, dismissed: number) => ({ found, resolved, reopened, open, dismissed });
const FAILED = { state: 'failed', reason: 'step_failed' };

it('AC-03-10: số của một vòng là lúc vòng đó kết thúc: đóng rồi mở lại thì vòng trước giữ "đã xử lý"; bỏ qua về sau không đổi vòng trước', async () => {
  const s = seed(4);
  const [one, two, three] = [1, 2, 3].map((n) => s.run('soat', n, FAILED)) as [string, string, string];
  const again = s.finding('resolved', [one, three]);
  const skipped = s.finding('dismissed', [one, two, three]);
  const once = s.finding('resolved', [two]);
  s.finding('merged_into', [one]);
  s.user('finding_dismissed', skipped);
  s.closedBy(three, once);
  s.closedBy(s.run('soat', 4), again);
  expect((await s.read()).map((r) => r.findings)).toEqual([counts(0, 1, 0, 0, 0), counts(0, 1, 1, 1, 1), counts(1, 1, 0, 2, 0), counts(2, 0, 0, 2, 0)]);
  // Mở lại sau khi session đã xong: tính vào vòng cuối.
  s.user('finding_reopened', skipped);
  expect((await s.read())[0]?.findings).toEqual(counts(0, 1, 1, 1, 0));
});

it.each([
  ['reviewer hết giờ', 'soat', { ...FAILED, output: null }, false],
  ['review không có gì để xem', 'soat', { state: 'failed', reason: 'no_changes' }, false],
  ['bước fail_when mất mạng', 'cham', { ...FAILED, output: null }, false],
  ['check lỗi môi trường', 'unit', { state: 'failed', reason: 'env_error', output: JSON.stringify({ results: [{ name: 'lint', status: 'env_error' }] }) }, false],
  ['check duy nhất hết giờ', 'unit', { ...FAILED, output: JSON.stringify({ results: [{ name: 'lint', status: 'failed', reason: 'timeout' }] }) }, false],
  ['bước fail_when tự báo chưa đạt', 'cham', FAILED, true],
  ['bước không kiểm', 'code', {}, false],
])('%s → "chưa kiểm lại" hay không, và finding cũ vẫn còn mở', async (_, step, run, checked) => {
  const s = seed(2);
  s.finding('open', [s.run('soat', 1, FAILED)]);
  s.run(step, 2, run);
  expect((await s.read())[0]).toMatchObject({ checked, findings: counts(0, 0, 0, 1, 0) });
});

const UNIT = (unit: object, lint: object = { status: 'passed' }) => JSON.stringify({ results: [{ name: 'lint', ...lint }, { name: 'unit', ...unit }] });
it.each([
  ['test qua, review còn chạy', { output: UNIT({ status: 'passed' }) }, { state: 'running', output: null }, false],
  ['test qua, review đang chờ tới lượt', { output: UNIT({ status: 'passed' }) }, { state: 'pending', output: null }, false],
  ['test qua, review hỏng', { output: UNIT({ status: 'passed' }) }, { ...FAILED, output: null }, false],
  ['test qua, review bị bỏ qua', { output: UNIT({ status: 'passed' }) }, { state: 'skipped', output: null }, true],
  ['cả hai xong', { output: UNIT({ status: 'passed' }) }, {}, true],
  ['một lệnh của test quá giờ, review xong', { ...FAILED, output: UNIT({ status: 'failed', reason: 'timeout' }) }, {}, false],
  ['một lệnh của test trượt, review xong', { ...FAILED, output: UNIT({ status: 'failed' }) }, {}, true],
])('AC-03-10: %s → vòng đã kiểm hay chưa', async (_, unit, review, checked) => {
  const s = seed(1);
  s.run('unit', 1, unit);
  s.run('soat', 1, review);
  expect((await s.read())[0]).toMatchObject({ checked, findings: counts(0, 0, 0, 0, 0) });
});

it('test tìm ra vấn đề mà review hỏng → chưa kiểm xong nhưng vẫn trả số thật', async () => {
  const s = seed(1);
  s.finding('open', [s.run('unit', 1, { ...FAILED, output: UNIT({ status: 'failed' }) })], { source: 'check:unit' });
  s.run('soat', 1, { ...FAILED, output: null });
  expect((await s.read())[0]).toMatchObject({ checked: false, findings: counts(1, 0, 0, 1, 0) });
});

it('review hỏng rồi chạy lại xong trong cùng vòng → đã kiểm; vòng sau tính lại từ đầu', async () => {
  const s = seed(2);
  s.run('soat', 1, { ...FAILED, output: null });
  s.run('soat', 1);
  s.run('code', 2);
  expect((await s.read()).map((r) => r.checked)).toEqual([false, true]);
});

it('review xong rồi lần chạy lại trong cùng vòng bị huỷ → vẫn là đã kiểm, giữ số', async () => {
  const s = seed(1);
  s.finding('open', [s.run('soat', 1, FAILED)]);
  s.run('soat', 1, { state: 'cancelled', output: null });
  expect((await s.read())[0]).toMatchObject({ checked: true, findings: counts(1, 0, 0, 1, 0) });
});

it('check dừng sớm → chỉ đóng finding của check đã chạy xong', async () => {
  const s = seed(2);
  const both = s.run('unit', 1, FAILED);
  const lint = s.finding('resolved', [both], { source: 'check:lint' });
  s.finding('reopened', [both], { source: 'check:unit' });
  s.closedBy(s.run('unit', 2, { ...FAILED, output: JSON.stringify({ results: [{ name: 'lint', status: 'passed' }] }) }), lint);
  expect((await s.read())[0]).toMatchObject({ checked: true, findings: counts(0, 1, 0, 1, 0) });
});

it('finding đang `open` là chưa từng đóng, kể cả khi có lần chạy không báo lại (bước chưa được xem nó, F06 R20)', async () => {
  const s = seed(3);
  const one = s.run('cham', 1, FAILED);
  s.run('cham', 2, FAILED);
  s.finding('open', [one, s.run('cham', 3, FAILED)]);
  expect((await s.read()).map((r) => r.findings)).toEqual([counts(0, 0, 0, 1, 0), counts(0, 0, 0, 1, 0), counts(1, 0, 0, 1, 0)]);
});

it('finding đã mở lại mà các lần sau bước chưa được xem nó (F06 R20) → vòng mới nhất vẫn ghi còn mở; đóng ở vòng nào thì ghi ở vòng đó', async () => {
  const s = seed(5);
  const one = s.run('cham', 1, FAILED);
  s.run('cham', 2, FAILED);
  const three = s.run('cham', 3, FAILED);
  s.finding('reopened', [one, three]);
  const late = s.finding('resolved', [one, three]);
  s.run('cham', 4, FAILED);
  s.closedBy(s.run('cham', 5, FAILED), late);
  expect((await s.read()).slice(0, 2).map((r) => r.findings)).toEqual([counts(0, 1, 0, 1, 0), counts(0, 0, 0, 2, 0)]);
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

// T-03-41: `session.iterations` trên engine thật + git thật, provider giả.
import { ENGINE_QUERIES, type ApiOutput } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { agentStep, commitStep, git, scenario } from './check-scenario.ts';

const REVIEW = { id: 'soat', uses: 'review', with: {}, on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } };
const APPROVE = { id: 'duyet', uses: 'approval', with: { title: 'Duyệt', show: ['diff'], on_changes: 'code' } };
const KEY = `ghp_${'a1B2'.repeat(9)}`;
const finding = (message: string, severity = 'major') => ({ ref: null, file: 'a.ts', line: 1, severity, message });

const counts = (found: number, resolved: number, reopened: number, open: number, dismissed: number) => ({ found, resolved, reopened, open, dismissed });

it('AC-03-10: ba vòng (review trượt, rồi người yêu cầu sửa) → mỗi vòng đúng lý do, vấn đề đã đưa cho agent, commit và kết quả; khoá trong lời người được che', { timeout: 180_000 }, async () => {
  const s = await scenario({
    files: () => ({}),
    workflows: { vong: [agentStep(), commitStep(), REVIEW, APPROVE] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
    say: (t) => (t.step !== 'soat' ? undefined : {
      text: '', structured: t.attempt === 1 ? { verdict: 'fail', findings: [finding('tên khó hiểu', 'minor'), finding('thiếu kiểm số âm')] } : { verdict: 'pass', findings: [] },
    }),
  });
  const x = await s.create('vong');
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'request_changes', comment: `đổi câu báo lỗi, đừng dùng ${KEY}` });
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');

  const read = async (input: object = {}) => ENGINE_QUERIES['session.iterations'].output.parse(await s.call<ApiOutput<'session.iterations'>>('query', 'session.iterations', { sessionId: x.id, ...input }));
  const { items, nextCursor } = await read();
  expect(nextCursor).toBeNull();
  expect(items.map((r) => [r.iteration, r.opened?.by ?? null, r.opened?.stepId ?? null])).toEqual([[3, 'request_changes', 'duyet'], [2, 'goto', 'soat'], [1, null, null]]);
  expect(items[0]?.opened?.comment).toMatch(/^đổi câu báo lỗi, đừng dùng /);
  expect(JSON.stringify(items)).not.toContain(KEY);
  expect(items.map((r) => r.feedback.map((f) => f.message))).toEqual([[], ['thiếu kiểm số âm', 'tên khó hiểu'], []]);
  const given = s.db.prepare("SELECT finding_id AS id FROM step_run_feedback WHERE step_run_id = (SELECT id FROM step_runs WHERE session_id = ? AND step_id = 'code' AND iteration = 2)").all<{ id: string }>(x.id);
  expect(items[1]?.feedback.map((f) => f.id).sort()).toEqual(given.map((g) => g.id).sort());

  const sha = (n: number) => git(x.workspace().path, 'rev-parse', `HEAD~${n}`);
  expect(items.map((r) => r.commits)).toEqual([{ from: sha(1), to: sha(0) }, { from: sha(2), to: sha(1) }, { from: sha(3), to: sha(2) }]);
  const diff = await s.call<{ file: { hunks: string } }>('query', 'session.diff', { sessionId: x.id, file: 'a.ts', ...items[1]?.commits });
  expect(diff.file.hunks).toMatch(/-export const a = 2;\n\+export const a = 3;/);
  expect(items.map((r) => r.checked)).toEqual([true, true, true]);
  expect(items.map((r) => r.findings)).toEqual([
    counts(0, 0, 0, 0, 0), counts(0, 2, 0, 0, 0), counts(2, 0, 0, 2, 0),
  ]);
  expect(items.map((r) => r.steps.map((v) => `${v.stepId}:${v.state}`))).toEqual([
    ['code:passed', 'commit:passed', 'soat:passed', 'duyet:running'], ['code:passed', 'commit:passed', 'soat:passed', 'duyet:failed'], ['code:passed', 'commit:passed', 'soat:failed'],
  ]);

  const page = await read({ limit: 2 });
  expect([page.items.map((r) => r.iteration), page.nextCursor]).toEqual([[3, 2], '2']);
  const rest = await read({ limit: 2, cursor: page.nextCursor });
  expect([rest.items.map((r) => r.iteration), rest.nextCursor]).toEqual([[1], null]);
});

it('AC-03-10: đóng ở vòng 2, mở lại ở vòng 3, rồi bị bỏ qua → vòng cũ giữ nguyên số, vòng cuối khớp trạng thái đang lưu', { timeout: 180_000 }, async () => {
  const said = [[finding('thiếu kiểm số âm')], [finding('tên khó hiểu')], [finding('thiếu kiểm số âm')]];
  const s = await scenario({
    files: () => ({}),
    workflows: { vong: [agentStep(), commitStep(), REVIEW] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
    say: (t) => (t.step !== 'soat' ? undefined : { text: '', structured: { verdict: 'fail', findings: said[t.attempt - 1] ?? [] } }),
  });
  const x = await s.create('vong');
  expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
  const read = async () => (await s.call<ApiOutput<'session.iterations'>>('query', 'session.iterations', { sessionId: x.id })).items.map((r) => r.findings);
  const before = [counts(1, 1, 0, 1, 0), counts(1, 0, 0, 1, 0)];
  expect(await read()).toEqual([counts(0, 1, 1, 1, 0), ...before]);
  const states = () => s.db.prepare('SELECT id, state FROM findings WHERE session_id = ? ORDER BY id').all<{ id: string; state: string }>(x.id);
  expect(states().map((f) => f.state)).toEqual(['reopened', 'resolved']);
  await s.call('command', 'finding.dismiss', { findingId: states()[0]?.id, reason: 'không cần ở bản này' });
  expect(await read()).toEqual([counts(0, 1, 0, 0, 1), ...before]);
});

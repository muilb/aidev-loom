// T-07-17, T-07-18: điểm Jev của bước `review` trên engine thật, git thật; reviewer và Jev giả. Từng nhánh của phần hỏi: steps/test/review-resolved, review-same.
import { createFakeDecisionProvider } from '@aidev/decision-fake';
import { BUILTIN_POINTS } from '@aidev/service-decisions';
import { afterEach, expect, it, vi } from 'vitest';
import { agentStep, commitStep, scenario, type SessionView } from './check-scenario.ts';

const T = { timeout: 180_000 };
const POINT = BUILTIN_POINTS['review.finding_resolved'];
const SAME = BUILTIN_POINTS['review.same_finding'];
afterEach(() => vi.restoreAllMocks());

const BUG = { ref: null, file: 'a.ts', line: 1, severity: 'major', message: 'thiếu kiểm số âm' };
const FAIL = { text: '', structured: { verdict: 'fail', findings: [BUG] } };
const PASS = { text: '', structured: { verdict: 'pass', findings: [] } };

const BROKEN = { text: 'không phải JSON', structured: { verdict: 'chưa biết' } };

/** Review trượt ở vòng 1; `replies` là trả lời của reviewer từ vòng 2. `resume`: session dừng lần đầu thì chạy tiếp. */
async function run(o: { jev: boolean; replies: (typeof FAIL | typeof PASS | typeof BROKEN)[]; resume?: (x: SessionView) => void }) {
  const provider = createFakeDecisionProvider({ byQuestion: { finding_resolved: { p: 0.93 } } });
  const ask = vi.spyOn(provider, 'ask');
  const s = await scenario({
    files: () => ({}), decisionProvider: provider,
    workflows: { soat: [agentStep(), commitStep(), { id: 'soat', uses: 'review', on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } }] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
    say: (t) => (t.step !== 'soat' ? undefined : t.attempt === 1 ? FAIL : o.replies[t.attempt - 2]),
  });
  if (o.jev) await s.call('command', 'project.update', { projectId: s.projectId, settings: { decisions: { mode: 'on', shadow: false } } });
  const x = await s.create('soat');
  let end = await x.settled();
  if (o.resume) {
    o.resume(x);
    await s.call('command', 'session.resume', { sessionId: x.id });
    end = await x.settled();
  }
  const decisions = s.db.prepare("SELECT d.label, d.cause, d.probability AS p, f.message AS about FROM decisions d JOIN findings f ON f.id = d.subject_id AND d.subject_type = 'finding' WHERE d.session_id = ? ORDER BY d.id")
    .all<{ label: string; cause: string | null; p: number | null; about: string }>(x.id);
  return { x, end, errors: s.errors, decisions, asks: ask.mock.calls, prompts: s.turns.filter((t) => t.step === 'soat').map((t) => t.prompt) };
}

it('R9: điểm chỉ ghi lại → Jev được hỏi, có bản ghi gắn với finding; prompt và trạng thái như không có Jev', T, async () => {
  expect(POINT.mode).toBe('shadow');
  const r = await run({ jev: true, replies: [PASS] });
  expect(r.end, r.errors.join('; ')).toBe('succeeded');
  expect(r.decisions).toEqual([{ label: 'no', cause: 'shadow', p: expect.any(Number) as number, about: BUG.message }]);
  expect(r.asks).toHaveLength(1);
  expect(r.asks[0]?.[0].state).toMatch(/thiếu kiểm số âm[\s\S]*-export const a = 2;\n\+export const a = 3;/);
  expect(r.prompts[1]).toMatch(/## Open findings[\s\S]*thiếu kiểm số âm/);
  expect(r.x.findings()).toMatchObject([{ state: 'resolved', by: 'reviewer' }]);
});

it('AC-07-08: điểm được quyết → prompt vòng sau không còn finding đó; reviewer vẫn báo lại → mở lại, bước theo reviewer', T, async () => {
  vi.spyOn(POINT, 'mode', 'get').mockReturnValue('active');
  const r = await run({ jev: true, replies: [{ text: '', structured: { verdict: 'fail', findings: [BUG, { ...BUG, message: 'lỗi khác' }] } }, PASS] });
  expect(r.end, r.errors.join('; ')).toBe('succeeded');
  expect(r.decisions[0]).toMatchObject({ label: 'yes', cause: null, about: BUG.message });
  expect(r.prompts[1]).not.toContain('## Open findings');
  expect(r.x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:step_failed', '3:passed']);
  expect(r.x.feedback('code', 3)).toEqual(['lỗi khác', BUG.message].sort());
});

it('R9: Jev thấy đã xử lý mà reviewer không cho ra kết quả → finding còn mở; chạy tiếp thì hỏi lại, reviewer mới là người chốt', T, async () => {
  vi.spyOn(POINT, 'mode', 'get').mockReturnValue('active');
  const r = await run({ jev: true, replies: [BROKEN, PASS], resume: (x) => {
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:review_invalid']);
    expect(x.findings()).toMatchObject([{ message: BUG.message, state: 'open', by: null }]);
  } });
  expect(r.end, r.errors.join('; ')).toBe('succeeded');
  expect(r.decisions).toMatchObject([{ label: 'yes', cause: null }, { label: 'yes', cause: null }]);
  expect(r.x.findings()).toMatchObject([{ state: 'resolved', by: 'reviewer' }]);
});

it('AC-07-09: Jev tắt → không gọi provider, review như không có Jev', T, async () => {
  const r = await run({ jev: false, replies: [PASS] });
  expect(r.end, r.errors.join('; ')).toBe('succeeded');
  expect(r.asks).toEqual([]);
  expect(r.decisions).toMatchObject([{ cause: 'disabled', p: null }]);
  expect(r.prompts[1]).toMatch(/## Open findings[\s\S]*thiếu kiểm số âm/);
});

/** Một vòng review báo hai finding gần nhau, lời khác nhau. */
async function twoNear(p: number, jev = true) {
  const provider = createFakeDecisionProvider({ byQuestion: { same_finding: { p } } });
  const ask = vi.spyOn(provider, 'ask');
  const s = await scenario({
    files: () => ({}), decisionProvider: provider,
    workflows: { soat: [agentStep(), commitStep(), { id: 'soat', uses: 'review', with: { threshold: { max_major: 1 } } }] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': 'export const a = 2;\n' } : undefined),
    say: (t) => (t.step === 'soat' ? { text: '', structured: { verdict: 'fail', findings: [{ ...BUG, message: 'null check' }, { ...BUG, line: 5, message: 'missing null guard' }] } } : undefined),
  });
  if (jev) await s.call('command', 'project.update', { projectId: s.projectId, settings: { decisions: { mode: 'on', shadow: false } } });
  const x = await s.create('soat');
  const end = await x.settled();
  return {
    end, errors: s.errors, asked: ask.mock.calls.length, states: x.findings().map((f) => f.state).sort(),
    causes: s.db.prepare("SELECT cause FROM decisions WHERE session_id = ? AND point = 'review.same_finding'").all<{ cause: string | null }>(x.id).map((d) => d.cause),
  };
}

it('AC-07-09 (R5): Jev tắt, hai finding gần nhau → giữ cả hai, không hỏi provider dù điểm đang được quyết', T, async () => {
  vi.spyOn(SAME, 'mode', 'get').mockReturnValue('active');
  expect(await twoNear(0.9, false)).toMatchObject({ end: 'failed:step_failed', asked: 0, states: ['open', 'open'], causes: ['disabled'] });
});

it('AC-07-07: hai finding gần nhau, chỉ ghi lại → vẫn hai finding, có bản ghi; được quyết và p = 0,9 → gộp một; p = 0,7 → giữ hai', T, async () => {
  expect(SAME.mode).toBe('shadow');
  expect(await twoNear(0.9)).toMatchObject({ end: 'failed:step_failed', states: ['open', 'open'], causes: ['shadow'] });
  vi.spyOn(SAME, 'mode', 'get').mockReturnValue('active');
  const merged = await twoNear(0.9);
  expect(merged, merged.errors.join('; ')).toMatchObject({ end: 'succeeded', states: ['merged_into', 'open'], causes: [null] });
  expect(await twoNear(0.7)).toMatchObject({ end: 'failed:step_failed', states: ['open', 'open'], causes: ['uncertain'] });
});

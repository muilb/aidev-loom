// T-06-62: `fail_when` trên engine thật + git thật, provider giả. Workflow ở đây do người dùng tự viết, không có bước `review`.
// Bước soát dùng vai trò `planner`: chỉ có một model giả, mà `reviewer` phải khác model với `implementer`.
import { describe, expect, it } from 'vitest';
import { type Agent, agentStep, scenario, type SessionView, type Turn } from './check-scenario.ts';

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const VERDICT = object({ verdict: { type: 'string', enum: ['pass', 'fail'] }, findings: { type: 'array', items: object({ message: { type: 'string' } }) } });
const FREE = object({ ok: { type: 'boolean' }, ly_do: { type: 'string' } });
const soat = (output_schema: object, fail_when: string, max_attempts = 2) => ({
  id: 'soat', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema }, fail_when,
  on_fail: { goto: 'code', max_attempts, feedback: 'findings' },
});
const REASON = 'không phải lỗi thật';

async function start(step: object, reply: (t: Turn) => unknown, files: Agent = () => undefined) {
  const s = await scenario({
    files: () => ({}), workflows: { rieng: [agentStep(), step] },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : files(t)),
    say: (t) => (t.step === 'soat' ? { text: '', structured: reply(t) } : undefined),
  });
  const x = await s.create('rieng');
  const dismiss = async (v: SessionView) => {
    for (const f of v.findings().filter((i) => i.state === 'open')) await s.call('command', 'finding.dismiss', { findingId: f.id, reason: REASON });
  };
  const resume = async () => {
    await s.call('command', 'session.resume', { sessionId: x.id });
    return x.settled();
  };
  return { s, x, dismiss, resume, end: await x.settled() };
}
const fail = (...messages: string[]) => ({ verdict: 'fail', findings: messages.map((message) => ({ message })) });
const PASS = { verdict: 'pass', findings: [] };

describe('fail_when', { timeout: 120_000 }, () => {
  it('AC-06-41: fail → quay về code kèm finding → pass, session xong; output không tính là đã kiểm commit nào', async () => {
    const { s, x, end } = await start(soat(VERDICT, 'output.structured.verdict == fail'), (t) => (t.attempt === 1 ? fail('thiếu kiểm null') : PASS));
    expect(end, s.errors.join('; ')).toBe('succeeded');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:passed']);
    expect(x.feedback('code', 2)).toEqual(['thiếu kiểm null']);
    expect(s.turns.filter((t) => t.step === 'code')[1]?.prompt).toContain('thiếu kiểm null');
    expect(x.findings().map((f) => [f.source, f.state, f.by])).toEqual([['agent:soat', 'resolved', 'reviewer']]);
    expect(s.db.prepare("SELECT COUNT(checked_sha) AS n FROM step_runs WHERE step_id = 'soat'").get()).toEqual({ n: 0 });
  });

  it('AC-06-42, AC-06-46: luôn fail với lỗi khác nhau → sửa đúng số lần rồi dừng; bỏ qua hết mà agent báo lại y vậy → đạt', async () => {
    const words = ['một', 'hai', 'ba', 'ba'];
    const { s, x, dismiss, resume, end } = await start(soat(VERDICT, 'output.structured.verdict == fail'), (t) => fail(`lỗi ${words[t.attempt - 1] ?? ''}`));
    expect(end, s.errors.join('; ')).toBe('failed:step_failed');
    expect([x.states('code').length, x.states('soat').length]).toEqual([3, 3]);
    await dismiss(x);
    expect(await resume()).toBe('succeeded');
    expect(x.states('soat')[3]).toBe('4:passed');
    expect(x.runs('soat')[3]?.out).toMatchObject({ passedBy: 'dismissed', structured: { verdict: 'fail' } });
    expect(x.findings().map((f) => f.state).sort()).toEqual(['dismissed', 'resolved', 'resolved']);
  });

  it('AC-06-47: hai lần liền cùng lỗi → stuck, không gọi bước sửa thêm', async () => {
    const { x, end } = await start(soat(VERDICT, 'output.structured.verdict == fail', 5), () => fail('lỗi cũ'));
    expect(end).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:stuck']);
    expect(x.states('code')).toHaveLength(2);
  });

  it('AC-06-45, AC-06-52: khuôn tự do → cả câu trả lời vào prompt bước sửa; bỏ qua rồi Tiếp tục → đạt dù chữ khác, không thêm finding', async () => {
    const { s, x, dismiss, resume, end } = await start(soat(FREE, 'not output.structured.ok', 1), (t) => ({ ok: false, ly_do: `lý do thứ ${'x'.repeat(t.attempt)}` }));
    expect(end, s.errors.join('; ')).toBe('failed:step_failed');
    expect(s.turns.filter((t) => t.step === 'code')[1]?.prompt).toContain('lý do thứ x');
    expect(await resume()).toBe('failed:step_failed');
    await dismiss(x);
    const before = x.findings().length;
    expect(await resume()).toBe('succeeded');
    expect(x.runs('soat').at(-1)?.out).toMatchObject({ passedBy: 'dismissed' });
    expect(x.findings()).toHaveLength(before);
  });

  it('lượt không ra kết quả (không đổi file) → giữ lý do của nó, finding cũ vẫn mở', async () => {
    const write = { ...soat(VERDICT, 'output.structured.verdict == fail', 1), with: { role: 'implementer', profile: 'workspace-write', prompt: 'sửa rồi tự soát', output_schema: VERDICT } };
    const { x, end } = await start(write, () => fail('lỗi cũ'), (t) => (t.step === 'soat' && t.attempt === 1 ? { 'b.ts': 'export {};\n' } : undefined));
    expect(end).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:no_changes']);
    expect(x.findings().map((f) => f.state)).toEqual(['open']);
  });
});

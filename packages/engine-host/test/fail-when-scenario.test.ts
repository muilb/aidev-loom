// T-06-62: `fail_when` trên engine thật + git thật, provider giả. Workflow ở đây do người dùng tự viết, không có bước `review`.
// Bước soát dùng vai trò `planner`: chỉ có một model giả, mà `reviewer` phải khác model với `implementer`.
import { describe, expect, it } from 'vitest';
import { type Agent, agentStep, checkStep, checksYaml, commitStep, PR_STEP, scenario, type SessionView, type Turn } from './check-scenario.ts';

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const VERDICT = object({ verdict: { type: 'string', enum: ['pass', 'fail'] }, findings: { type: 'array', items: object({ message: { type: 'string' } }) } });
const FREE = object({ ok: { type: 'boolean' }, ly_do: { type: 'string' } });
const soat = (output_schema: object, fail_when: string, max_attempts = 2) => ({
  id: 'soat', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema }, fail_when,
  on_fail: { goto: 'code', max_attempts, feedback: 'findings' },
});
const WITH_REF = object({ verdict: { type: 'string', enum: ['pass', 'fail'] }, findings: { type: 'array', items: object({ ref: { type: ['string', 'null'] }, message: { type: 'string' } }) } });
/** Danh sách lỗi còn mở trong prompt; không có → null. */
const listed = (t: Turn | undefined) => /<data source="open_findings">\n([\s\S]*?)\n<\/data>/.exec(t?.prompt ?? '')?.[1]?.split('\n') ?? null;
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

  it('AC-06-42, INV-18: max_attempts 3, app đóng giữa chừng → số lần sửa không tính lại từ đầu; hết lượt thì dừng, không có PR', async () => {
    const step = soat(VERDICT, 'output.structured.verdict == fail', 3);
    const hangAt = 2;
    const s = await scenario({
      files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }), remote: true, dbOnDisk: true, workflows: { rieng: [agentStep(), commitStep(), step, checkStep(['unit']), PR_STEP] },
      agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
      say: (t) => (t.step !== 'soat' ? undefined : t.attempt === hangAt ? { text: '', hang: true } : { text: '', structured: fail(`lỗi ${'x'.repeat(t.attempt)}`) }),
    });
    const { id } = await s.create('rieng');
    await expect.poll(() => s.turns.filter((t) => t.step === 'soat').length, { timeout: 60_000 }).toBe(hangAt);
    const x = s.reopen(id);
    expect(x.session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
    await s.call('command', 'session.resume', { sessionId: id });
    await expect.poll(() => x.session()?.state, { timeout: 60_000 }).toBe('failed');
    expect(x.session()?.reason, s.errors.join('; ')).toBe('step_failed');
    expect(x.states('code')).toEqual(['1:passed', '2:passed', '3:passed', '4:passed']);
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:interrupted', ...[3, 4, 5].map((n) => `${n}:failed:step_failed`)]);
    expect([x.runs('pr'), s.prCreates, s.remoteRef(x.workspace().branch)]).toEqual([[], [], '']);
  });

  it('AC-07-30: bước tự soát hết giờ hay tiến trình AI chết → chạy lại chính nó, không gọi bước sửa; finding cũ vẫn mở', async () => {
    const lost = [{ text: '', fail: 'timeout' as const }, { text: '', died: true }];
    const s = await scenario({
      files: () => ({}), workflows: { rieng: [agentStep(), soat(VERDICT, 'output.structured.verdict == fail', 4)] },
      agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
      say: (t) => (t.step !== 'soat' ? undefined : t.attempt === 1 ? { text: '', structured: fail('thiếu kiểm null') } : (lost[t.attempt - 2] ?? { text: '', structured: PASS })),
    });
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect([x.states('code'), x.states('soat')]).toEqual([['1:passed', '2:passed'], ['1:failed:step_failed', '2:failed:step_failed', '3:failed:step_failed', '4:passed']]);
    expect(x.events('loop_iteration').map((e) => [e['cause'], e['toStep'], e['count']])).toEqual([['goto', 'code', 1], ['retry_transient', 'soat', 2], ['retry_transient', 'soat', 3]]);
    expect(listed(s.turns.filter((t) => t.step === 'soat').at(-1))?.join()).toContain('thiếu kiểm null');
    expect(x.findings().map((f) => f.state)).toEqual(['resolved']);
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

  it('AC-06-55, AC-06-58: báo ba lỗi, sửa một → lần sau prompt có đủ ba; báo lại hai → chưa đạt, đúng một lỗi đã sửa', async () => {
    const { s, x, end } = await start(soat(VERDICT, 'output.structured.verdict == fail', 1), (t) => (t.attempt === 1 ? fail('một', 'hai', 'ba') : fail('hai', 'ba')));
    expect(end, s.errors.join('; ')).toBe('failed:step_failed');
    const [one, two] = s.turns.filter((t) => t.step === 'soat');
    expect(listed(one)).toBeNull();
    expect(listed(two)?.map((l) => l.split('] ')[1]).sort()).toEqual(['ba', 'hai', 'một']);
    expect(x.findings().map((f) => f.state).sort()).toEqual(['open', 'open', 'resolved']);
  });

  it('AC-06-58: `changes: round` chỉ đưa phần vừa sửa mà agent vẫn báo lại đủ → không đóng nhầm lỗi chưa sửa', async () => {
    const step = soat(VERDICT, 'output.structured.verdict == fail', 1);
    const s = await scenario({
      files: () => ({}), workflows: { rieng: [agentStep(), commitStep(), { ...step, with: { ...step.with, changes: 'round' } }] },
      agent: (t) => (t.step === 'code' ? { [`f${t.attempt}.ts`]: `export const lan${t.attempt} = 1;\n` } : undefined),
      say: (t) => (t.step === 'soat' ? { text: '', structured: t.attempt === 1 ? fail('một', 'hai', 'ba') : fail('hai', 'ba') } : undefined),
    });
    const x = await s.create('rieng');
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
    const last = s.turns.filter((t) => t.step === 'soat')[1];
    expect([last?.prompt.includes('+export const lan2'), last?.prompt.includes('lan1')]).toEqual([true, false]);
    expect(listed(last)?.map((l) => l.split('] ')[1]).sort()).toEqual(['ba', 'hai', 'một']);
    expect(x.findings().map((f) => [f.message, f.state])).toEqual([['ba', 'open'], ['hai', 'open'], ['một', 'resolved']]);
  });

  it('AC-06-56, INV-18: lỗi người đã bỏ qua không có trong prompt', async () => {
    const { s, x, resume } = await start(soat(VERDICT, 'output.structured.verdict == fail', 1), (t) => (t.attempt < 3 ? fail(`a${t.attempt}`, `b${t.attempt}`) : PASS));
    const [first] = x.findings().filter((f) => f.state === 'open');
    await s.call('command', 'finding.dismiss', { findingId: first?.id, reason: REASON });
    expect(await resume()).toBe('succeeded');
    const last = listed(s.turns.filter((t) => t.step === 'soat').at(-1));
    expect(last).toHaveLength(1);
    expect(['a2', 'b2'].filter((m) => last?.[0]?.endsWith(m))).toHaveLength(1);
  });

  it('AC-06-57: báo lại bằng câu khác kèm đúng id → vẫn là lỗi cũ, hai lần liền thì kẹt', async () => {
    const { x, end } = await start(soat(WITH_REF, 'output.structured.verdict == fail', 5), (t) => {
      const ref = listed(t)?.[0]?.split(' ')[0] ?? null;
      return { verdict: 'fail', findings: [{ ref, message: `câu thứ ${t.attempt}` }] };
    });
    expect(end).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:stuck']);
    expect(x.findings().map((f) => f.state)).toEqual(['open']);
  });

  it('AC-06-59: danh sách bị cắt → lỗi đã xem thành đã sửa, lỗi chưa xem vẫn mở dù bước đạt', async () => {
    const many = Array.from({ length: 30 }, (_, i) => `${i} ${'x'.repeat(1000)}`);
    const { s, x, end } = await start(soat(VERDICT, 'output.structured.verdict == fail'), (t) => (t.attempt === 1 ? fail(...many) : PASS));
    expect(end, s.errors.join('; ')).toBe('succeeded');
    const seen = (listed(s.turns.filter((t) => t.step === 'soat')[1])?.length ?? 0) - 1;
    expect(seen).toBeGreaterThan(0);
    const states = x.findings().map((f) => f.state);
    expect([states.filter((v) => v === 'resolved').length, states.filter((v) => v === 'open').length]).toEqual([seen, 30 - seen]);
  });

  it('lượt không ra kết quả (không đổi file) → giữ lý do của nó, finding cũ vẫn mở', async () => {
    const write = { ...soat(VERDICT, 'output.structured.verdict == fail', 1), with: { role: 'implementer', profile: 'workspace-write', prompt: 'sửa rồi tự soát', output_schema: VERDICT } };
    const { x, end } = await start(write, () => fail('lỗi cũ'), (t) => (t.step === 'soat' && t.attempt === 1 ? { 'b.ts': 'export {};\n' } : undefined));
    expect(end).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:no_changes']);
    expect(x.findings().map((f) => f.state)).toEqual(['open']);
  });
});

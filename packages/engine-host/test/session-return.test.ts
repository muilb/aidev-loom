// F03 R2, R12, F04 R3 (T-03-23, T-04-16): quay lại session sau khi app tắt, và bỏ qua / mở lại vấn đề giữa các vòng. Engine thật, git thật, DB trong
// file, provider giả.
import { expect, it } from 'vitest';
import { agentStep, commitStep, scenario, type Turn } from './check-scenario.ts';

const T = { timeout: 180_000 };
const review = (max: number) => ({ id: 'soat', uses: 'review', with: {}, on_fail: { goto: 'code', max_attempts: max, feedback: 'findings' } });
const code = (t: Turn) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined);
const fail = (...messages: string[]) => ({ text: '', structured: { verdict: 'fail', findings: messages.map((message, i) => ({ ref: null, file: 'a.ts', line: i + 1, severity: 'major', message })) } });
const PASS = { text: '', structured: { verdict: 'pass', findings: [] } };

it('AC-03-11: app tắt giữa vòng ba, sau hai lần quay lại bước code → chạy tiếp thì bộ đếm vẫn là 2/3', T, async () => {
  const s = await scenario({
    dbOnDisk: true, files: () => ({}), workflows: { soat: [agentStep(), commitStep(), review(3)] }, agent: code,
    say: (t) => (t.step === 'code' && t.attempt === 3 ? { text: '', hang: true } : t.step !== 'soat' ? undefined : t.attempt <= 2 ? fail(`lỗi vòng ${t.attempt}`) : PASS),
  });
  const { id } = await s.create('soat');
  const loop = async () => (await s.call<{ items: { stepId: string; loop: unknown }[] }>('query', 'session.steps', { sessionId: id })).items.map((i) => [i.stepId, i.loop ?? null]);
  const TWO = [['code', { count: 2, max: 3 }], ['commit', null], ['soat', null]];
  await expect.poll(() => s.turns.filter((t) => t.step === 'code').length, { timeout: 90_000 }).toBe(3);
  expect(await loop()).toEqual(TWO);

  const x = s.reopen(id);
  expect(await x.settled()).toBe('failed:interrupted');
  expect(await loop()).toEqual(TWO);
  await s.call('command', 'session.resume', { sessionId: id });
  await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('succeeded');
  expect(await loop()).toEqual(TWO);
  // Vẫn là vòng ba: chạy lại lượt bị ngắt, không mở thêm vòng.
  expect(x.events('loop_iteration')).toHaveLength(2);
});

it('AC-03-12: bỏ qua phải có lý do; vấn đề đã bỏ qua không vào vòng sau, mở lại thì vào lại', T, async () => {
  const [A, B] = ['thiếu kiểm số âm', 'thiếu test'];
  // Báo lại đúng tập cũ thì bước dừng (kẹt) chờ người; có vấn đề mới thì quay lại bước code.
  const reports = [[A, B], [A, B], [A, B, 'mới 1'], [A, B, 'mới 1'], [A, B, 'mới 2']];
  const s = await scenario({
    files: () => ({}), workflows: { soat: [agentStep(), commitStep(), review(6)] }, agent: code,
    say: (t) => (t.step === 'soat' ? (reports[t.attempt - 1] ? fail(...(reports[t.attempt - 1] ?? [])) : PASS) : undefined),
  });
  const x = await s.create('soat');
  const stopped = (attempt: number) => expect.poll(() => [x.states('soat').at(-1), x.session()?.state], { timeout: 90_000, message: s.errors.join('; ') }).toEqual([`${attempt}:failed:stuck`, 'failed']);
  const prompt = (n: number) => s.turns.find((t) => t.step === 'code' && t.attempt === n)?.prompt ?? '';
  await stopped(2);
  expect(x.feedback('code', 2)).toEqual([B, A].sort());
  const a = x.findings().find((f) => f.message === A)?.id ?? '';
  const dismiss = (reason: string) => s.send('command', 'finding.dismiss', { findingId: a, reason });
  expect((await dismiss('   ')).error?.code).toBe('invalid_input');
  expect(x.findings().map((f) => f.state)).toEqual(['open', 'open']);
  expect((await dismiss('số âm đã chặn ở tầng gọi')).ok).toBe(true);

  await s.call('command', 'session.resume', { sessionId: x.id });
  await stopped(4);
  expect(x.feedback('code', 3)).toEqual(['mới 1', B].sort());
  expect([prompt(2), prompt(3)].map((p) => [p.includes(A), p.includes(B)])).toEqual([[true, true], [false, true]]);

  await s.call('command', 'finding.reopen', { findingId: a });
  expect(x.findings().find((f) => f.id === a)?.state).toBe('reopened');
  await s.call('command', 'session.resume', { sessionId: x.id });
  await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('succeeded');
  expect(x.feedback('code', 4)).toContain(A);
  expect(prompt(4)).toContain(A);
});

it('AC-04-03: tắt app rồi mở lại, gửi tin tiếp → cùng phiên của agent, không kèm trích đoạn, không báo mất ngữ cảnh', T, async () => {
  const s = await scenario({ dbOnDisk: true, files: () => ({}), agent: () => undefined, say: (t) => ({ text: `trả lời ${t.prompt}` }) });
  await s.call('command', 'settings.update', { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const { session } = await s.call<{ session: { id: string } }>('command', 'session.create', { workflowId: 'chat', projectId: s.projectId, request: 'câu một' });
  const waiting = (v: ReturnType<typeof s.view>) => expect.poll(() => v.session()?.state, { timeout: 60_000 }).toBe('waiting');
  await waiting(s.view(session.id));

  const x = s.reopen(session.id);
  expect(x.session()?.state).toBe('waiting');
  await s.call('command', 'input.submit', { sessionId: session.id, text: 'câu hai' });
  await expect.poll(() => s.turns.length, { timeout: 60_000 }).toBe(2);
  await waiting(x);
  expect(s.turns.map((t) => [t.prompt, t.resume])).toEqual([['câu một', undefined], ['câu hai', 'fake-session']]);
  expect(x.events('chat_context_reset')).toEqual([]);
});

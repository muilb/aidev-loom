// T-07-21 (F07 R5): reviewer chạy cùng lúc (`parallel: true` trong file workflow) trên engine thật + git thật, provider giả.
import type { TranscriptEntry } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { agentStep, commitStep, scenario, type Turn } from './check-scenario.ts';

const T = { timeout: 180_000 };
const finding = (o: object) => ({ ref: null, file: 'a.ts', line: 1, severity: 'minor', message: 'thiếu kiểm số âm', ...o });
const base = {
  files: () => ({}), agent: (t: Turn) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
  workflows: { soat: [agentStep(), commitStep(), { id: 'soat', uses: 'review', with: { reviewers: [{}, {}], parallel: true } }] },
};
const minor = (message: string) => ({ text: message, structured: { verdict: 'pass', findings: [finding({ message })] } });
const reviewers = (s: { turns: Turn[] }) => s.turns.filter((t) => t.step === 'soat').map((t) => t.model);
type Scenario = Awaited<ReturnType<typeof scenario>>;
const turnRows = (s: Scenario, id: string) =>
  s.db.prepare("SELECT t.model AS m, t.transcript_path AS p, t.error_code AS e FROM agent_turns t JOIN step_runs r ON r.id = t.step_run_id WHERE r.session_id = ? AND r.step_id = 'soat' ORDER BY t.transcript_path")
    .all<{ m: string; p: string; e: string | null }>(id);

it('AC-07-04: hai reviewer cùng lúc → mỗi lượt một số, một tệp transcript; finding gộp theo thứ tự khai báo', T, async () => {
  const s = await scenario({ ...base, say: (t) => (t.step === 'soat' ? minor(`lời ${t.model}`) : undefined) });
  const x = await s.create('soat');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const rows = turnRows(s, x.id);
  expect([rows.map((r) => r.m), new Set(rows.map((r) => r.p)).size]).toEqual([['fake-b', 'fake-c'], 2]);
  expect(x.events('agent_turn').slice(1).map((e) => e['turn']).sort()).toEqual([1, 2]);
  expect(x.findings().map((f) => f.message)).toEqual(['lời fake-b', 'lời fake-c']);
  expect(JSON.parse(s.db.prepare("SELECT output_json AS o FROM step_runs WHERE session_id = ? AND step_id = 'soat'").get<{ o: string }>(x.id)?.o ?? '{}'))
    .toMatchObject({ reviews: [{ reporter: 'soat#1', model: 'fake-b' }, { reporter: 'soat#2', model: 'fake-c' }] });
  const { items } = await s.call<{ items: TranscriptEntry[] }>('query', 'session.transcript', { sessionId: x.id });
  const texts = items.flatMap((e) => (e.item.type === 'text' && e.item.text.startsWith('lời') ? [`${e.turn} ${e.item.text}`] : []));
  expect(texts).toEqual(['1 lời fake-b', '2 lời fake-c']);
});

it('một reviewer lỗi khi reviewer kia đang chạy → reviewer kia bị dừng và đã ghi xong lượt; bước lỗi, không có finding, chạy tiếp được', T, async () => {
  let broken = true;
  const s = await scenario({
    ...base, say: (t) => (t.step !== 'soat' ? undefined : broken ? (t.model === 'fake-b' ? { text: '', hang: true } : { text: 'không theo khuôn' }) : minor('lời')),
  });
  const x = await s.create('soat');
  expect(await x.settled(), s.errors.join('; ')).toMatch(/^failed:/);
  expect([x.states('soat'), x.findings()]).toEqual([['1:failed:review_invalid'], []]);
  expect(turnRows(s, x.id).map((r) => [r.m, r.e])).toEqual([['fake-b', 'aborted'], ['fake-c', null], ['fake-c', null]]);
  broken = false;
  await s.call('command', 'session.resume', { sessionId: x.id });
  await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('succeeded');
  expect(x.states('soat')).toEqual(['1:failed:review_invalid', '2:passed']);
});

const stuck = () => {
  let hanging = true;
  return { ...base, dbOnDisk: true, say: (t: Turn) => (t.step === 'soat' ? (hanging ? { text: '', hang: true } : minor('lời')) : undefined), free: () => (hanging = false) };
};

it('huỷ session khi cả hai đang chạy → cả hai dừng, không ghi finding', T, async () => {
  const s = await scenario(stuck());
  const x = await s.create('soat');
  await expect.poll(() => reviewers(s).length, { timeout: 90_000 }).toBe(2);
  await s.call('command', 'session.cancel', { sessionId: x.id });
  await expect.poll(() => x.states('soat').join(), { timeout: 30_000 }).toBe('1:cancelled');
  expect([turnRows(s, x.id).map((r) => r.e), x.findings()], s.errors.join('; ')).toEqual([['aborted', 'aborted'], []]);
});

it('tạm dừng khi cả hai đang chạy → chờ hết bước, kết quả đủ hai reviewer', T, async () => {
  const s = await scenario({ ...base, workflows: { soat: [...base.workflows.soat, agentStep('sau')] }, say: (t) => (t.step === 'soat' ? minor(`lời ${t.model}`) : undefined) });
  const x = await s.create('soat');
  await expect.poll(() => reviewers(s).length, { timeout: 90_000, interval: 1 }).toBeGreaterThan(0);
  await s.call('command', 'session.pause', { sessionId: x.id });
  await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('paused');
  expect([x.states('soat'), x.findings().length, x.states('sau')]).toEqual([['1:passed'], 2, []]);
});

it('NFR-06: app đóng khi cả hai đang chạy → mở lại chạy tiếp được, lần chạy mới đếm lượt từ 1, cấu hình git còn chờ được so', T, async () => {
  const o = stuck();
  const s = await scenario(o);
  const { id } = await s.create('soat');
  await expect.poll(() => reviewers(s).length, { timeout: 90_000 }).toBe(2);
  const x = s.reopen(id);
  expect([x.session()?.state, x.states('soat'), x.findings()]).toEqual(['failed', ['1:failed:interrupted'], []]);
  expect(x.events('agent_turn').slice(1).map((e) => [e['turn'], e['model'], e['errorCode']])).toEqual([[1, 'fake-b', 'aborted'], [2, 'fake-c', 'aborted']]);
  expect(x.actors('agent_turn')).toEqual(['agent:implementer', 'agent:reviewer', 'agent:reviewer']);
  expect(x.workspace()).toHaveProperty('gitConfig');
  o.free();
  await s.call('command', 'session.resume', { sessionId: id });
  await expect.poll(() => x.session()?.state, { timeout: 90_000 }).toBe('succeeded');
  expect(x.states('soat')).toEqual(['1:failed:interrupted', '2:passed']);
  expect(x.events('agent_turn').slice(-2).map((e) => e['turn']).sort()).toEqual([1, 2]);
  expect(x.workspace()).not.toHaveProperty('gitConfig');
});

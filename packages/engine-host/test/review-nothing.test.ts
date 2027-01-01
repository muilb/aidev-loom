// T-07-33: không có thay đổi nào để review (F07 R1e; AC-07-21, AC-07-22, AC-07-23), engine thật, git thật, provider giả.
import { describe, expect, it } from 'vitest';
import { agentStep, commitStep, type Reply, scenario } from './check-scenario.ts';

type Files = Record<string, string>;
const T = { timeout: 180_000 };
const SAID = 'Lần trước không để lại thay đổi nào';
const UNCOMMITTED = 'Lần trước có thay đổi chưa commit';
const CONTINUE = { ...agentStep(), on_fail: 'continue' };
const REVIEW = { id: 'soat', uses: 'review', with: { diversity: 'none' }, on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' } };
const PASS = { verdict: 'pass', findings: [] };
const FAIL = { verdict: 'fail', findings: [{ ref: null, file: 'a.ts', line: 1, severity: 'major', message: 'thiếu kiểm số âm' }] };
const a = (n: number): Files => ({ 'a.ts': `export const a = ${n};\n` });

/** `edits`: file mà bước `code` ghi ở từng lần chạy; `a(1)` đưa về đúng bản gốc. `replies`: câu trả lời của reviewer theo từng lượt AI. */
async function run(edits: (Files | undefined)[], replies: object[], onFail: unknown = REVIEW.on_fail) {
  const said = [...replies];
  const s = await scenario({
    files: () => ({}),
    // `code` không sửa gì vẫn đi tiếp tới `soat`.
    workflows: { soat: [CONTINUE, commitStep(), { ...REVIEW, on_fail: onFail }, { id: 'sau', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'xong' } }] },
    agent: (t) => (t.step === 'code' ? edits[t.attempt - 1] : undefined),
    say: (t) => (t.step === 'soat' ? { text: '', structured: said.shift() ?? PASS } : undefined),
  });
  const x = await s.create('soat', { request: 'sửa a.ts' });
  const state = await x.settled();
  expect(s.errors).toEqual([]);
  const prompts = (step: string) => s.turns.filter((t) => t.step === step).map((t) => t.prompt);
  return { x, state, prompts, findings: x.findings().map((f) => [f.message, f.state]) };
}

describe('review khi không có thay đổi nào (T-07-33)', () => {
  it('AC-07-21, AC-07-22: không gọi reviewer, vấn đề cũ vẫn mở; quay lại code đúng một lần kèm câu báo và vấn đề còn mở; vẫn không có gì → dừng', T, async () => {
    const { x, state, prompts, findings } = await run([a(2), a(1), undefined], [FAIL]);
    expect(state).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:failed:no_changes', '3:failed:no_changes']);
    expect(x.states('code')).toEqual(['1:passed', '2:passed', '3:failed:no_changes']);
    expect(x.runs('soat').map((r) => r.out !== null)).toEqual([true, false, false]);
    expect(prompts('soat')).toHaveLength(1);
    expect(findings).toEqual([['thiếu kiểm số âm', 'open']]);
    const code = prompts('code');
    expect(code.map((p) => [p.includes(SAID), p.includes('thiếu kiểm số âm')])).toEqual([[false, false], [false, true], [true, true]]);
    expect(prompts('sau')).toEqual([]);
  });

  it('AC-07-22: lần quay lại có thay đổi → review như thường; lần sau nữa lại không có gì thì được quay lại thêm một lần', T, async () => {
    const { x, state, prompts, findings } = await run([undefined, a(2), a(1), a(3)], [FAIL, PASS]);
    expect(state).toBe('succeeded');
    expect(x.states('soat')).toEqual(['1:failed:no_changes', '2:failed:step_failed', '3:failed:no_changes', '4:passed']);
    expect(prompts('code').map((p) => p.includes(SAID))).toEqual([false, true, false, true]);
    expect(findings).toEqual([['thiếu kiểm số âm', 'resolved']]);
  });

  it('AC-07-22: lần review lỗi trước khi có kết quả không tính là một lần có thay đổi → vẫn dừng ở lần không có gì kế tiếp', T, async () => {
    const edits = [undefined, a(2), a(1)];
    const s = await scenario({
      files: () => ({}), workflows: { soat: [CONTINUE, commitStep(), REVIEW] }, agent: (t) => (t.step === 'code' ? edits[t.attempt - 1] : undefined),
      // Vượt số vòng vẫn quay về `code`; hết giờ, mất mạng, AI chết thì chạy lại chính bước review (R3b), không tới được lần kế tiếp.
      say: (t) => (t.step === 'soat' ? { text: '', fail: 'max_turns' } : undefined),
    });
    const x = await s.create('soat');
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:no_changes', '2:failed:max_turns', '3:failed:no_changes']);
  });

  it('AC-07-22, NFR-06: app tắt giữa lúc `code` chạy lại → mở lại vẫn có câu báo, và vẫn chỉ được quay lại một lần', T, async () => {
    const s = await scenario({
      files: () => ({}), dbOnDisk: true, workflows: { soat: [CONTINUE, commitStep(), REVIEW] }, agent: () => undefined,
      say: (t): Reply | undefined => (t.step === 'code' && t.attempt === 2 ? { text: '', hang: true } : undefined),
    });
    const { id } = await s.create('soat');
    await expect.poll(() => s.turns.length, { timeout: 60_000 }).toBe(2);
    const x = s.reopen(id);
    expect(x.session()).toEqual({ state: 'failed', reason: 'interrupted', resumable: 1 });
    await s.call('command', 'session.resume', { sessionId: id });
    await expect.poll(() => x.session()?.reason, { timeout: 60_000 }).toBe('step_failed');
    expect(x.states('soat')).toEqual(['1:failed:no_changes', '2:failed:no_changes']);
    expect(s.turns.map((t) => [t.step, t.attempt, t.prompt.includes(SAID)])).toEqual([['code', 1, false], ['code', 2, true], ['code', 3, true]]);
  });

  it('AC-07-24: có sửa mà quên commit trước review → báo là chưa commit, không nói là không có thay đổi; cũng chỉ quay lại một lần', T, async () => {
    const s = await scenario({ files: () => ({}), workflows: { soat: [agentStep(), REVIEW] }, agent: (t) => a(t.attempt + 1) });
    const x = await s.create('soat');
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
    expect(x.states('soat')).toEqual(['1:failed:dirty_tree', '2:failed:dirty_tree']);
    expect(s.turns.map((t) => [t.step, t.prompt.includes(UNCOMMITTED), t.prompt.includes(SAID)])).toEqual([['code', false, false], ['code', true, false]]);
  });

  it('AC-07-22: chỉ bước `review` bị giới hạn một lần; bước agent không sửa file nào vẫn quay lại đủ `max_attempts`', T, async () => {
    const s = await scenario({
      files: () => ({}), workflows: { hai: [agentStep(), { ...agentStep('sua'), on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } }] },
      agent: (t) => (t.step === 'code' ? a(t.attempt + 1) : undefined),
    });
    const x = await s.create('hai');
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
    expect(x.states('sua')).toEqual([1, 2, 3].map((n) => `${n}:failed:no_changes`));
    expect(s.turns.some((t) => t.prompt.includes(SAID))).toBe(false);
  });

  it('AC-07-23: on_fail: continue → bước sau chạy tiếp, bước review vẫn là trượt; review nêu lỗi vượt ngưỡng cũng vậy', T, async () => {
    const none = await run([undefined], [], 'continue');
    expect([none.state, none.x.states('soat'), none.prompts('soat').length, none.prompts('sau').length]).toEqual(['succeeded', ['1:failed:no_changes'], 0, 1]);
    const found = await run([a(2)], [FAIL], 'continue');
    expect([found.state, found.x.states('soat'), found.prompts('sau').length]).toEqual(['succeeded', ['1:failed:step_failed'], 1]);
  });

  it('AC-07-21: chỉ đổi file nhạy cảm hoặc file nhị phân → vẫn gọi reviewer', T, async () => {
    for (const [file, text] of [['khoa.pem', 'khoá riêng\n'], ['anh.bin', '\u0000\u0001\u0002']] as const) {
      const { state, prompts } = await run([{ [file]: text }], [PASS]);
      expect([state, prompts('soat').length], file).toEqual(['succeeded', 1]);
    }
  });
});

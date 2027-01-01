// T-15-32: `summary: session` trên engine thật + git thật (F06 R21), workflow do người dùng tự viết, không có loại bước mới.
import { expect, it } from 'vitest';
import { agentStep, checksYaml, checkStep, commitStep, scenario } from './check-scenario.ts';

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const soat = {
  id: 'soat', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema: SCHEMA }, fail_when: 'not output.structured.ok',
  on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' },
};
const DUYET = { id: 'duyet', uses: 'approval', with: { title: 'Xem lại', on_changes: 'code' } };
const KE = { id: 'ke', uses: 'agent', with: { role: 'planner', profile: 'none', prompt: 'kể lại', summary: 'session' } };

it('AC-06-60: bước cuối nhận các bước đã chạy, check, finding, yêu cầu sửa và file đã đổi; không có code, không tính chính nó', { timeout: 60_000 }, async () => {
  const s = await scenario({
    files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }),
    workflows: { rieng: [agentStep(), commitStep(), checkStep(['unit']), soat, DUYET, KE] },
    agent: (t): Record<string, string> | undefined => (t.step === 'code' ? { [`src/lan-${t.attempt}.ts`]: `export const bien${t.attempt} = 1;\n` } : undefined),
    say: (t) => (t.step === 'soat' ? { text: '', structured: { ok: t.attempt > 1 } } : undefined),
  });
  const x = await s.create('rieng');
  for (const [decision, comment] of [['request_changes', 'đổi tên hàm cho rõ'], ['approve', undefined]] as const) {
    expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
    await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision, ...(comment ? { comment } : {}) });
  }
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const turns = s.turns.filter((t) => t.step === 'ke');
  expect(turns).toHaveLength(1);
  const prompt = turns[0]?.prompt ?? '';
  for (const line of ['- code (agent): passed, chạy 3 lần', '- soat (agent): passed, chạy 3 lần', '- unit: passed', 'Người duyệt đã yêu cầu sửa:\n- đổi tên hàm cho rõ', '- A src/lan-1.ts (+1 −0)', '- A src/lan-2.ts (+1 −0)']) expect(prompt).toContain(line);
  expect(prompt).toMatch(/Finding:\n- resolved \[/);
  expect(prompt).not.toMatch(/- ke \(|bien1/);
  expect(s.turns.filter((t) => t.step !== 'ke').every((t) => !t.prompt.includes('session_summary'))).toBe(true);
});

it('AC-06-60: session làm thẻ: bước `notes: true` không thấy finding và lý do lúc duyệt, bước thường trong cùng session vẫn thấy', { timeout: 60_000 }, async () => {
  const GHI = { id: 'ghi-nho', uses: 'agent', with: { role: 'assistant', profile: 'none', memory: 'off', prompt: 'ghi lại', summary: 'session', notes: true }, on_fail: 'ignore' };
  const s = await scenario({
    files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }),
    workflows: { rieng: [agentStep(), DUYET, KE, GHI] },
    agent: (t): Record<string, string> | undefined => (t.step === 'code' ? { [`src/lan-${t.attempt}.ts`]: 'export {};\n' } : undefined),
    say: (t) => (t.step === 'ghi-nho' ? { text: '', structured: { notes: [] } } : undefined),
  });
  const x = await s.create('rieng');
  expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
  s.db.prepare("INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) SELECT 'giu-1', id, project_id, 'the-1', 1, 1 FROM sessions").run();
  for (const [decision, comment] of [['request_changes', 'đổi tên hàm cho rõ'], ['approve', undefined]] as const) {
    await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision, ...(comment ? { comment } : {}) });
    expect(await x.settled(), s.errors.join('; ')).toBe(decision === 'approve' ? 'succeeded' : 'waiting');
  }
  const promptOf = (step: string): string => s.turns.filter((t) => t.step === step).map((t) => t.prompt).join();
  expect(promptOf('ke')).toContain('Người duyệt đã yêu cầu sửa:\n- đổi tên hàm cho rõ');
  expect(promptOf('ghi-nho')).toContain('- code (agent): passed, chạy 2 lần');
  expect(promptOf('ghi-nho')).not.toMatch(/đổi tên hàm|Finding|Người duyệt/);
});

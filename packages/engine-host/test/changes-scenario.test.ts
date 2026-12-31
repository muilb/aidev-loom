// T-06-63: `changes` trên engine thật + git thật (F06 R19), workflow do người dùng tự viết.
import { expect, it } from 'vitest';
import { agentStep, commitStep, scenario } from './check-scenario.ts';

const SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
const soat = (changes: string) => ({
  id: 'soat', uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: 'soát', output_schema: SCHEMA, changes }, fail_when: 'not output.structured.ok',
  on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' },
});
const TOKEN = `ghp_${'a1B2'.repeat(9)}`;

it('AC-06-49, AC-06-50: lần đầu có diff cả session, file nhạy cảm chỉ có tên; lần hai chỉ có phần sửa và tên file chưa commit', { timeout: 60_000 }, async () => {
  const s = await scenario({
    files: () => ({}), workflows: { rieng: [agentStep(), commitStep(), agentStep('ghi'), soat('round')] },
    agent: (t): Record<string, string> | undefined => {
      if (t.step === 'code') return t.attempt === 1 ? { 'a.ts': `export const lanMot = '${TOKEN}';\n`, 'config/key.pem': 'khoá riêng\n' } : { 'b.ts': 'export const lanHai = 2;\n' };
      return t.step === 'ghi' ? { 'nhap.ts': `// ${t.attempt}\n` } : undefined;
    },
    say: (t) => (t.step === 'soat' ? { text: '', structured: { ok: t.attempt === 2 } } : undefined),
  });
  const x = await s.create('rieng');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const [one = '', two = ''] = s.turns.filter((t) => t.step === 'soat').map((t) => t.prompt);
  expect(one).toContain('+export const lanMot');
  expect(one).toContain('config/key.pem');
  expect(one).not.toContain('khoá riêng');
  expect(one).not.toContain(TOKEN);
  expect(one).toContain('<data source="uncommitted">\nnhap.ts\n</data>');
  expect(two).toContain('+export const lanHai');
  expect(two).not.toContain('lanMot');
  const [a, b] = x.runs('soat').map((r) => (r.out as unknown as { changes: { from: string; to: string } }).changes);
  expect(b?.from).toBe(a?.to);
  expect(b?.to).not.toBe(a?.to);
  expect(s.db.prepare("SELECT COUNT(checked_sha) AS n FROM step_runs WHERE step_id = 'soat'").get()).toEqual({ n: 0 });
});

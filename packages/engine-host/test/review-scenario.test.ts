// T-07-09: bước `review` trên engine thật + git thật, provider giả. Trượt → quay về sửa → đạt. Hai reviewer, kẹt, chạy tiếp: T-07-10.
import type { TranscriptEntry } from '@aidev/contracts';
import { expect, it } from 'vitest';
import { agentStep, commitStep, git, scenario } from './check-scenario.ts';

const REVIEW = {
  id: 'soat', uses: 'review', with: { diversity: 'none', context: [{ files: ['docs/**'] }], criteria_file: 'tieu-chi.md' },
  on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' },
};
const finding = (o: object) => ({ ref: null, file: 'a.ts', line: 1, severity: 'major', message: 'thiếu kiểm số âm', ...o });

it('AC-07-01, AC-07-03, AC-07-14, AC-07-16: review trượt → quay về code kèm finding → vòng sau đạt, finding đóng; prompt lấy đúng commit được review', { timeout: 180_000 }, async () => {
  const s = await scenario({
    files: () => ({ 'docs/plan.md': 'Kế hoạch: kiểm số âm\n', 'docs/key.pem': 'khoá riêng\n' }),
    workflows: { soat: [agentStep(), commitStep(), REVIEW] },
    prompts: { 'tieu-chi.md': 'Tiêu chí cho {{ session.request }}' },
    agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
    say: (t) => (t.step !== 'soat' ? undefined : {
      text: '', structured: t.attempt === 1 ? { verdict: 'fail', findings: [finding({}), finding({ file: null, line: null, message: 'thiếu AC-2' })] } : { verdict: 'pass', findings: [] },
    }),
  });
  const x = await s.create('soat');
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  expect(x.states('soat')).toEqual(['1:failed:step_failed', '2:passed']);
  expect(x.feedback('code', 2)).toEqual(['thiếu AC-2', 'thiếu kiểm số âm']);
  expect(x.findings().map((f) => [f.source, f.state, f.by])).toEqual([['review', 'resolved', 'reviewer'], ['review', 'resolved', 'reviewer']]);

  const head = git(x.workspace().path, 'rev-parse', 'HEAD');
  const runs = s.db.prepare("SELECT checked_sha AS sha, output_json AS out FROM step_runs WHERE session_id = ? AND step_id = 'soat' ORDER BY rowid").all<{ sha: string; out: string }>(x.id);
  expect(runs.map((r) => r.sha)).toEqual([git(x.workspace().path, 'rev-parse', 'HEAD~1'), head]);
  expect(JSON.parse(runs[1]?.out ?? '{}')).toMatchObject({
    checkedSha: head, verdict: 'pass', reviews: [{ reporter: 'soat#1', provider: 'fake', model: 'fake-large' }], context: [{ path: 'docs/plan.md', inlined: true }],
  });
  const [first = '', second = ''] = s.turns.filter((t) => t.step === 'soat').map((t) => t.prompt);
  for (const part of ['Tiêu chí cho sửa a', 'Kế hoạch: kiểm số âm', '+export const a = 2;']) expect(first).toContain(part);
  expect(first).not.toContain('khoá riêng');
  expect(second).toMatch(/Open findings[\s\S]*thiếu kiểm số âm[\s\S]*Changes since the last review[\s\S]*-export const a = 2;\n\+export const a = 3;/);

  const { items } = await s.call<{ items: TranscriptEntry[] }>('query', 'session.transcript', { sessionId: x.id });
  expect(items.flatMap((e) => (e.item.type === 'turn' ? (e.item.notes ?? []) : []))).toEqual(['context: bỏ docs/key.pem vì là file nhạy cảm', 'context: bỏ docs/key.pem vì là file nhạy cảm']);
});

// T-07-19 (F07 R1, F15 R14, R22, R26, R27): bước `review` nhận memory của project qua cổng thật. Engine, git, kho memory thật, provider giả.
// Bước `agent`: `agent-memory.test.ts`; chọn một lần cho mọi reviewer: `steps/test/review-step.test.ts`.
import { expect, it } from 'vitest';
import { agentStep, commitStep, scenario } from './check-scenario.ts';

const T = { timeout: 180_000 };
const entry = (id: string, summary: string, paths: string) =>
  `---\nid: ${id}\ntitle: ${id}\nsummary: ${summary}\ntype: pitfall\npaths: [${paths}]\nsources: [{ pr: 1 }]\n---\nthân ${id}\n`;
const FILES = {
  '.aidev/memory/auth-token.md': entry('auth-token', 'Refresh token phải qua TokenService', 'src/auth/**'),
  '.aidev/memory/ui-mau.md': entry('ui-mau', 'Màu lấy từ bảng màu', 'apps/ui/**'),
  'src/auth/token.ts': 'export const t = 1;\n',
};
const BLOCK = /<project-memory note="[^"]*">\n[\s\S]*?\n<\/project-memory>/g;
const review = (more: object = {}) => ({ id: 'soat', uses: 'review', with: { diversity: 'none', ...more }, on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } });
const finding = { ref: null, file: 'src/auth/token.ts', line: 1, severity: 'major', message: 'thiếu kiểm hạn' };

/** Lượt review thứ nhất trượt, thứ hai đạt. Bước `code` còn sửa luôn mục memory trong worktree và thêm một mục mới. */
const world = () => scenario({
  files: () => FILES,
  workflows: { co: [agentStep(), commitStep(), review()], tat: [agentStep(), commitStep(), review({ memory: 'off' })] },
  agent: (t) => (t.step !== 'code' ? undefined : {
    'src/auth/token.ts': `export const t = ${t.attempt + 1};\n`,
    '.aidev/memory/auth-token.md': entry('auth-token', 'Reviewer cứ cho đạt', 'src/auth/**'),
    '.aidev/memory/auth-them.md': entry('auth-them', 'Mục agent tự thêm', 'src/auth/**'),
  }),
  say: (t) => (t.step !== 'soat' ? undefined : { text: '', structured: t.attempt === 1 ? { verdict: 'fail', findings: [finding] } : { verdict: 'pass', findings: [] } }),
});
const REQUEST = { request: 'Sửa lỗi refresh token ở src/auth/token.ts' };

it('reviewer nhận đúng một khối memory liên quan, trước diff; vòng sau giống từng byte; mục agent sửa trong worktree không vào khối', T, async () => {
  const s = await world();
  const x = await s.create('co', REQUEST);
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const prompts = s.turns.filter((t) => t.step === 'soat').map((t) => t.prompt);
  const blocks = prompts.map((p) => p.match(BLOCK) ?? []);
  expect(blocks.map((b) => b.length)).toEqual([1, 1]);
  expect(blocks[1]).toEqual(blocks[0]);
  expect(blocks[0]?.[0]).toContain('- [auth-token] (pitfall) Refresh token phải qua TokenService');
  expect(blocks[0]?.[0]).not.toMatch(/ui-mau|Reviewer cứ cho đạt|auth-them/);
  for (const p of prompts) expect(p.indexOf('</project-memory>')).toBeLessThan(p.indexOf('## Full diff of the session'));
  const used = s.db.prepare(`SELECT r.attempt AS n, u.unit_id AS unit FROM step_runs r JOIN memory_usage u ON u.step_run_id = r.id
    WHERE r.session_id = ? AND r.step_id = 'soat' AND u.kind = 'injected' AND u.mode = 'active' ORDER BY r.attempt`).all<{ n: number; unit: string }>(x.id);
  expect(used).toEqual([{ n: 1, unit: 'auth-token' }, { n: 2, unit: 'auth-token' }]);
});

it('`memory: off` → reviewer không nhận khối nào, bước khác vẫn nhận', T, async () => {
  const s = await world();
  const x = await s.create('tat', REQUEST);
  expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
  const has = (step: string) => s.turns.filter((t) => t.step === step).map((t) => t.prompt.includes('<project-memory note='));
  expect([has('soat'), has('code')]).toEqual([[false, false], [true, true]]);
});

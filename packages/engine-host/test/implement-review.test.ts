// T-07-15: workflow built-in `implement-review` (02 §3.1, F07) trên file thật của repo, engine thật, git thật, provider `claude` giả.
// T-07-19 (F07 R1, F15 R14, R27): reviewer nhận khối memory của project, giữ nguyên từng byte ở các vòng.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ROLE_ASSIGNMENTS, type ModelInfo } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { builtInWorkflowsDir } from '../src/index.ts';
import { agentStep, checksYaml, commitStep, PR_URL, scenario, type ScenarioOptions } from './check-scenario.ts';

const T = { timeout: 180_000 };
const DIR = builtInWorkflowsDir({ isPackaged: false, resourcesPath: '' }) as string;
type Step = { id: string; with?: Record<string, unknown> } & Record<string, unknown>;
const load = (file: string) => parse(fs.readFileSync(path.join(DIR, file), 'utf8')) as Record<string, unknown> & { steps: Step[] };

const claude = (alias: string): ModelInfo => ({
  id: `claude-${alias}`, alias, family: alias, capabilities: { structuredOutput: true, effort: [], contextTokens: 200_000 }, costTier: 'high',
});
const finding = (severity: string, message: string) => ({ ref: null, file: 'a.ts', line: 1, severity, message });
const PASS = { verdict: 'pass', findings: [] };

describe('workflows/implement-review.yaml (T-07-15, 02 §3.1)', () => {
  it('chỉ khác implement ở id, tiêu đề, mô tả, số phút và bước review đứng ngay trước approve', () => {
    const [base, mine] = [load('implement.yaml'), load('implement-review.yaml')];
    const at = mine.steps.findIndex((s) => s.id === 'review');
    expect(mine.steps[at + 1]?.id).toBe('approve');
    const own = { id: mine['id'], title: mine['title'], description: mine['description'], budget: { ...(base['budget'] as object), minutes: 90 } };
    expect(mine).toEqual({ ...base, ...own, steps: base.steps.flatMap((s) => (s.id === 'approve' ? [mine.steps[at], s] : [s])) });
    expect(mine.steps[at]).toEqual({
      id: 'review', uses: 'review', on_fail: { goto: 'code', max_attempts: 3, feedback: 'findings' },
      with: { context: [{ text: '{{steps.plan.output.finalText}}' }], criteria_file: 'prompts/review-criteria.md' },
    });
  });

  /** Máy chỉ có Claude; bên viết code dùng `coder`. */
  const world = async (coder: string, o: Partial<ScenarioOptions> = {}, models = ['opus', 'sonnet']) => {
    const s = await scenario({
      files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }), remote: true, claude: models.map(claude),
      agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined), ...o,
    });
    const chain = { chain: [{ provider: 'claude', model: coder }] };
    // Reviewer theo chuỗi mặc định của app: codex → opus → sonnet.
    await s.call('command', 'settings.update', { agents: { roles: { planner: chain, implementer: chain, reviewer: DEFAULT_ROLE_ASSIGNMENTS.reviewer } } });
    return s;
  };

  it('reviewer thấy lỗi major → quay lại code kèm finding, chạy lại check → đạt → chờ duyệt → PR; reviewer khác họ model với bên viết code', T, async () => {
    const s = await world('opus', {
      say: (t) => (t.step === 'plan' ? { text: 'KẾ HOẠCH: đổi a' }
        : t.step === 'review' ? { text: '', structured: t.attempt === 1 ? { verdict: 'fail', findings: [finding('major', 'thiếu test')] } : { verdict: 'pass', findings: [finding('minor', 'tên hơi dài')] } } : undefined),
    });
    const x = await s.create('implement-review');
    expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
    expect(['code', 'test', 'review'].map((id) => x.states(id))).toEqual([['1:passed', '2:passed'], ['1:passed', '2:passed'], ['1:failed:step_failed', '2:passed']]);
    expect(x.feedback('code', 2)).toEqual(['thiếu test']);
    expect(x.findings().map((f) => [f.message, f.state])).toEqual([['thiếu test', 'resolved'], ['tên hơi dài', 'open']]);
    const reviews = s.turns.filter((t) => t.step === 'review');
    expect([...new Set(s.turns.filter((t) => t.step === 'code').map((t) => t.model)), ...new Set(reviews.map((t) => t.model))]).toEqual(['claude-opus', 'claude-sonnet']);
    const criteria = fs.readFileSync(path.join(DIR, 'prompts/review-criteria.md'), 'utf8').trim();
    for (const part of [criteria, 'KẾ HOẠCH: đổi a', '+export const a = 2;']) expect(reviews[0]?.prompt).toContain(part);

    await s.call('command', 'approval.decide', { approvalId: x.pending()?.id, decision: 'approve', comment: 'ok' });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    expect(s.prCreates).toHaveLength(1);
    expect(JSON.stringify(x.runs('pr')[0]?.out)).toContain(PR_URL);
  });

  it('F07 R6: lần nào reviewer cũng báo một lỗi major khác → code chạy đủ 4 lần rồi session hỏng, không tạo PR', T, async () => {
    const s = await world('opus', {
      say: (t) => (t.step === 'review' ? { text: '', structured: { verdict: 'fail', findings: [finding('major', `lỗi thứ ${t.attempt}`)] } } : undefined),
    });
    const x = await s.create('implement-review');
    expect(await x.settled(), s.errors.join('; ')).toBe('failed:step_failed');
    expect(['code', 'review'].map((id) => x.states(id).length)).toEqual([4, 4]);
    expect(x.feedback('code', 4)).toEqual(['lỗi thứ 3']);
    expect([x.runs('approve'), s.prCreates]).toEqual([[], []]);
  });

  it('bên viết code dùng sonnet → reviewer là opus; tài khoản chỉ có opus → không tạo được session, lỗi ghi lý do từng mục', T, async () => {
    const s = await world('sonnet', { say: (t) => (t.step === 'review' ? { text: '', structured: PASS } : undefined) });
    const x = await s.create('implement-review');
    expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
    expect(s.turns.filter((t) => t.step === 'review').map((t) => t.model)).toEqual(['claude-opus']);

    // Đổi reviewer trong Settings thì workflow này theo.
    await s.call('command', 'settings.update', { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    const y = await s.create('implement-review');
    expect(await y.settled(), s.errors.join('; ')).toBe('waiting');
    expect(s.turns.filter((t) => t.step === 'review').at(-1)?.model).toBe('fake-large');

    const one = await world('opus', {}, ['opus']);
    const r = await one.send('command', 'session.create', one.input('implement-review'));
    expect(r.ok).toBe(false);
    const said = JSON.stringify(r.error);
    for (const part of ['review#1', 'unknown_provider', 'diversity', 'model_not_found']) expect(said).toContain(part);
    expect(one.turns).toEqual([]);
  });
});

const unit = (id: string, summary: string, paths: string) =>
  ({ [`.aidev/memory/${id}.md`]: `---\nid: ${id}\ntitle: ${id}\nsummary: ${summary}\ntype: pitfall\npaths: [${paths}]\nsources: [{ pr: 1 }]\n---\nthân ${id}\n` });

describe('memory cho reviewer trên engine thật (T-07-19)', () => {
  const blockOf = (prompt: string) => /<project-memory [\s\S]*?<\/project-memory>/.exec(prompt)?.[0];
  const run = async (memory?: unknown) => {
    const review = { id: 'soat', uses: 'review', with: { diversity: 'none', ...(memory === undefined ? {} : { memory }) }, on_fail: { goto: 'code', max_attempts: 2, feedback: 'findings' } };
    const s = await scenario({
      files: () => unit('so-am', 'Hàm a phải kiểm số âm', 'a.ts'), workflows: { soat: [agentStep(), commitStep(), review] },
      agent: (t) => (t.step === 'code' ? { 'a.ts': `export const a = ${t.attempt + 1};\n` } : undefined),
      say: (t) => (t.step === 'soat' ? { text: '', structured: t.attempt === 1 ? { verdict: 'fail', findings: [finding('major', 'thiếu kiểm')] } : PASS } : undefined),
    });
    const x = await s.create('soat', { request: 'sửa a.ts' });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    const used = s.db.prepare(`SELECT r.attempt, u.unit_id AS unit FROM memory_usage u JOIN step_runs r ON r.id = u.step_run_id
      WHERE r.session_id = ? AND r.step_id = 'soat' AND u.kind = 'injected' AND u.mode = 'active' ORDER BY r.attempt`).all<{ attempt: number; unit: string }>(x.id);
    return { prompts: s.turns.filter((t) => t.step === 'soat').map((t) => t.prompt), used, errors: s.errors };
  };

  it('khối đã đóng khung nằm sau yêu cầu, trước diff; hai vòng giống nhau từng byte; có ghi memory đã dùng', T, async () => {
    const { prompts, used, errors } = await run();
    const blocks = prompts.map(blockOf);
    expect(blocks[0]).toContain('Hàm a phải kiểm số âm');
    expect(blocks).toEqual([blocks[0], blocks[0]]);
    for (const p of prompts) expect(p.indexOf('## Request')).toBeLessThan(p.indexOf('<project-memory '));
    for (const p of prompts) expect(p.indexOf('<project-memory ')).toBeLessThan(p.indexOf('## Full diff of the session'));
    expect(used).toEqual([{ attempt: 1, unit: 'so-am' }, { attempt: 2, unit: 'so-am' }]);
    expect(errors).toEqual([]);
  });

  it('memory: off → không có khối, không ghi memory đã dùng', T, async () => {
    const { prompts, used } = await run('off');
    expect([prompts.length, prompts.map(blockOf), used]).toEqual([2, [undefined, undefined], []]);
  });
});

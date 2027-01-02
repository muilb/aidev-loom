// F15 AC-15-04, 05, 06, 12, 16 đi trọn vòng: engine, git và kho memory thật, provider giả. Từng phần (schema, index, chiến lược, đóng khối)
// đã có test riêng; ở đây kiểm điều bước agent nhận được. AC-15-16 chỉ cần luật `protected_paths` đang có.
import { MEMORY_LEVELS, RETRIEVAL_STRATEGY_IDS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { agentStep, checksYaml, checkStep, commitStep, PR_STEP, scenario } from './check-scenario.ts';

const T = { timeout: 180_000 };
const TOKEN = 'src/auth/token.ts';
const entry = (id: string, summary: string, front = '') => `---\nid: ${id}\ntitle: ${id}\nsummary: ${summary}\ntype: pitfall\n${front}---\nthân ${id}\n`;
const SOURCES = 'sources: [{ pr: 1 }]\n';
const AUTH = 'paths: [src/auth/**]\ntags: [auth]\n';
/** Bước chỉ đọc, ghi rõ mức memory. */
const read = (id: string, level: string) => ({ id, uses: 'agent', with: { role: 'planner', profile: 'read-only', prompt: `đọc ${id}`, memory: { level } } });
const block = (prompt: string | undefined) => /<project-memory note="[^"]*">\n[\s\S]*?\n<\/project-memory>/.exec(prompt ?? '')?.[0] ?? '';

describe('memory trong session thật (F15)', () => {
  it('AC-15-12: hai session trước chạm token.ts và có finding → session thứ ba thấy "Lần trước" ở mức standard, không thấy ở mức lean', T, async () => {
    const finding = { ref: null, file: TOKEN, line: 1, severity: 'minor', message: 'thiếu test race' };
    let n = 0;
    const s = await scenario({
      files: () => ({ [TOKEN]: 'export const t = 0;\n', '.aidev/memory/auth-token.md': entry('auth-token', 'Refresh token phải qua TokenService', AUTH + SOURCES) }),
      workflows: {
        sua: [agentStep(), commitStep(), { id: 'soat', uses: 'review', with: { diversity: 'none' } }],
        doc: [read('vua', 'standard'), read('gon', 'lean')],
      },
      agent: (t) => (t.step === 'code' ? { [TOKEN]: `export const t = ${++n};\n` } : undefined),
      say: (t) => (t.step === 'soat' ? { text: '', structured: { verdict: 'pass', findings: [finding] } } : undefined),
    });
    for (let i = 0; i < 2; i++) {
      const x = await s.create('sua', { request: `Sửa lỗi refresh token lần ${i}` });
      expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
      expect(x.findings().map((f) => f.message)).toEqual(['thiếu test race']);
    }
    const x = await s.create('doc', { request: `Sửa ${TOKEN}` });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    const [vua, gon] = ['vua', 'gon'].map((id) => block(s.turns.find((t) => t.step === id)?.prompt));
    const past = vua?.split('## Lần trước\n')[1]?.split('\n').filter((l) => l.startsWith('- ')) ?? [];
    expect(past).toHaveLength(2);
    for (const l of past) expect(l).toMatch(/src\/auth\/token\.ts.*thiếu test race/);
    // Được chọn vì chạm đúng file và có finding, không chỉ vì trùng chữ.
    const why = s.db.prepare(`SELECT u.signals_json AS j FROM memory_usage u JOIN step_runs r ON r.id = u.step_run_id
      WHERE r.session_id = ? AND r.step_id = 'vua' AND u.mode = 'active' AND u.unit_id LIKE 'episode:%'`).all<{ j: string }>(x.id);
    expect(why.map((r) => (JSON.parse(r.j) as { name: string }[]).some((g) => g.name === 'episode'))).toEqual([true, true]);
    expect(gon).toContain('auth-token');
    expect(gon).not.toMatch(/Lần trước|thiếu test race/);
  });

  it('AC-15-04, AC-15-05, AC-15-06: yêu cầu tiếng Việt → mục tiếng Nhật khớp được chèn; mục superseded và mục sai định dạng thì không, session vẫn chạy và lỗi hiện ở memory.lint', T, async () => {
    const s = await scenario({
      files: () => ({
        [TOKEN]: 'export const t = 0;\n',
        '.aidev/memory/auth-ja.md': entry('auth-ja', 'トークン更新は TokenService を通す', AUTH + SOURCES),
        '.aidev/memory/auth-cu.md': entry('auth-cu', 'Cách làm cũ', `${AUTH}${SOURCES}status: superseded\n`),
        '.aidev/memory/auth-hai-dong.md': entry('auth-hai-dong', '"dòng một\\ndòng hai"', AUTH + SOURCES),
        '.aidev/memory/auth-thieu-nguon.md': entry('auth-thieu-nguon', 'Thiếu nguồn', AUTH),
      }),
      workflows: { doc: [read('vua', 'standard')] },
      agent: () => undefined,
    });
    const x = await s.create('doc', { request: `Sửa lỗi đăng nhập auth ở ${TOKEN}` });
    expect(await x.settled(), s.errors.join('; ')).toBe('succeeded');
    const got = block(s.turns[0]?.prompt);
    expect(got).toContain('- [auth-ja] (pitfall) トークン更新は TokenService を通す');
    expect(got).not.toMatch(/auth-cu|auth-hai-dong|auth-thieu-nguon/);
    const lint = JSON.stringify(await s.call('query', 'memory.lint', { projectId: s.projectId }));
    expect(lint).toContain('auth-hai-dong.md');
    expect(lint).toContain('auth-thieu-nguon.md');
  });

  it('AC-15-16: agent tự ghi mục memory rồi commit → vi phạm protected_paths, session chờ người, không đẩy gì', T, async () => {
    const s = await scenario({
      files: () => checksYaml({ unit: { run: 'git --version', timeout: 60 } }),
      workflows: { pr: [agentStep(), commitStep(), checkStep(['unit']), PR_STEP] },
      agent: () => ({ '.aidev/memory/x.md': entry('x', 'Agent tự ghi', SOURCES) }),
      remote: true,
    });
    const x = await s.create('pr');
    expect(await x.settled(), s.errors.join('; ')).toBe('waiting');
    expect(x.pending()?.kind).toBe('policy_override');
    expect(JSON.parse(x.pending()?.p ?? '{}')).toMatchObject({ violations: [{ rule: 'protected_paths', file: '.aidev/memory/x.md' }] });
    expect([s.remoteRef(x.workspace().branch), s.prCreates]).toEqual(['', []]);
  });

  it.each(RETRIEVAL_STRATEGY_IDS)('AC-15-37 (INV-20), %s: ghi nhớ tạm khớp mọi tín hiệu → không mức nào đưa nó vào prompt; bài học cùng chỗ thì có', T, async (strategy) => {
    const DAU = 'GHI-NHO-TAM-KHONG-DUOC-LOT';
    const note = { outcome: 'success', title: `${DAU} refresh token`, what: `${DAU} sửa auth ở ${TOKEN}`, why: DAU, next: DAU, paths: [TOKEN], tags: ['auth'] };
    const s = await scenario({
      files: () => ({
        [TOKEN]: 'export const t = 0;\n', '.aidev/memory/auth-token.md': entry('auth-token', 'Refresh token phải qua TokenService', AUTH + SOURCES),
        '.aidev/memory/auth-moc.md': '---\nid: auth-moc\ntitle: Xác thực\nsummary: Mục lục auth\ntype: moc\npaths: [src/auth/**]\n---\n- [[auth-token]] — refresh token\n',
        '.aidev/memory.yaml': JSON.stringify({ schema: 'aidev/memory@1', retrieval: { active: strategy, shadow: [] } }),
      }),
      workflows: {
        ghi: [agentStep(), commitStep(), { id: 'ghi-nho', uses: 'agent', with: { role: 'assistant', profile: 'none', memory: 'off', prompt: 'ghi lại', notes: true } }],
        doc: MEMORY_LEVELS.map((l) => read(l, l)),
      },
      agent: (t) => (t.step === 'code' ? { [TOKEN]: 'export const t = 1;\n' } : undefined),
      say: (t) => (t.step === 'ghi-nho' ? { text: 'xong', structured: { notes: [note] } } : undefined),
    });
    const a = await s.create('ghi', { request: 'Sửa lỗi refresh token' });
    expect(await a.settled(), s.errors.join('; ')).toBe('succeeded');
    expect((await s.call<{ items: unknown[] }>('query', 'memory.notes', { projectId: s.projectId })).items).toHaveLength(1);
    const b = await s.create('doc', { request: `Sửa lỗi refresh token auth ở ${TOKEN}` });
    expect(await b.settled(), s.errors.join('; ')).toBe('succeeded');
    const got = MEMORY_LEVELS.map((l) => s.turns.find((t) => t.step === l));
    for (const t of got) {
      expect(block(t?.prompt), t?.step).toContain('auth-token');
      expect(`${t?.prompt}${t?.system}`, t?.step).not.toContain(DAU);
    }
  });
});

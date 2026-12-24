// T-15-23 (F06 R1, F15 R22, R26, R27, R54): bước `agent` thật nhận khối memory của project ở message đầu. Engine thật, git thật,
// worktree thật, provider giả ghi lại đúng `AgentRunInput` mà provider nhận. Chọn mục và đóng khối: memory-select.test.ts.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentErrorCode, AgentEvent, AgentRunInput, AuditKeyring, ModelInfo } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, FAKE_MODELS, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, runningAgentStep, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';
import { commit, git, put } from './project-engine.ts';

const T = { timeout: 120_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const CHAIN = { chain: [{ provider: 'fake', model: 'fake-large' }], diversity: 'none' };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const entry = (id: string, summary: string, o: { type?: string; paths?: string; body?: string } = {}) =>
  `---\nid: ${id}\ntitle: ${id}\nsummary: ${summary}\ntype: ${o.type ?? 'pitfall'}\npaths: [${o.paths ?? 'src/auth/**'}]\n${o.type === 'moc' ? '' : 'sources: [{ pr: 1 }]\n'}---\n${o.body ?? `thân ${id}`}\n`;
const STORE = {
  '.aidev/memory/auth-moc.md': entry('auth-moc', 'Mục lục Auth', { type: 'moc', body: '- [[auth-token]]' }),
  '.aidev/memory/auth-token.md': entry('auth-token', 'Refresh token phải qua TokenService'),
  '.aidev/memory/ui-mau.md': entry('ui-mau', 'Màu lấy từ bảng màu', { paths: 'apps/ui/**' }),
};
const REQUEST = 'Sửa lỗi refresh token ở src/auth/token.ts';

const flow = (id: string, steps: string) => `schema: aidev/workflow@1\nid: ${id}\ntitle: ${id}\ninput: { request: required }\nworkspace: worktree\nsteps:\n${steps}`;
const step = (id: string, role: string, profile: string, more = '') => `  - id: ${id}\n    uses: agent\n    with: { role: ${role}, profile: ${profile}, prompt: "đề bài ${id}"${more} }\n`;
const FLOWS = {
  // `cham` trượt thì quay lại `code` (vòng sửa).
  'vong.yaml': flow('vong', `${step('plan', 'planner', 'read-only')}${step('code', 'implementer', 'workspace-write')}${step('cham', 'reviewer', 'read-only')}    on_fail: { goto: code, max_attempts: 3, feedback: none }\n`),
  'muc.yaml': flow('muc', `${step('tat', 'planner', 'read-only', ', memory: off')}${step('sau', 'planner', 'read-only', ', memory: { level: deep }')}${step('mac', 'planner', 'read-only')}`),
  'chat.yaml': 'schema: aidev/workflow@1\nid: chat\ntitle: Chat\nsteps:\n  - { id: chat, uses: agent, loop: input, with: { role: assistant, profile: chat, prompt: "{{session.request}}" } }\n',
};

interface Turn { step: string; prompt: string; systemAppend: string | undefined }
type Plan = (step: string, n: number) => { fail?: AgentErrorCode; hang?: true; files?: Record<string, string> };

function world(store: Record<string, string> = STORE) {
  const root = tempHome('aidev am ');
  const repo = path.join(root, 'dự án');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  commit(repo, { 'src/auth/token.ts': 'export const t = 1;\n', 'apps/ui/a.ts': 'export {};\n', ...store });
  const wf = path.join(root, 'wf');
  put(wf, FLOWS);
  return { repo, wf, home: path.join(root, 'home') };
}

/** Engine trên `w.home` (DB file: mở lại được như khởi động lại app). */
async function start(w: ReturnType<typeof world>, plan: Plan = () => ({}), models?: ModelInfo[]) {
  const errors: string[] = [];
  const turns: Turn[] = [];
  const count: Record<string, number> = {};
  const ref: { engine?: Engine } = {};
  const script = (input: AgentRunInput): FakeStep[] => {
    const id = (ref.engine ? runningAgentStep(ref.engine.services.db, input.cwd)?.stepId : undefined) ?? 'chat';
    const n = (count[id] = (count[id] ?? 0) + 1);
    turns.push({ step: id, prompt: input.prompt, systemAppend: input.systemAppend });
    const p = plan(id, n);
    put(input.cwd, id === 'code' ? (p.files ?? { 'src/auth/token.ts': `export const t = ${randomBytes(4).readUInt32BE()};\n` }) : {});
    const call: AgentEvent = { type: 'usage', scope: 'call', input: 10, output: 0, cacheRead: 0, cacheWrite: 0 };
    if (p.hang) return [{ kind: 'event', event: call }, { kind: 'hang' }];
    if (p.fail) return [{ kind: 'event', event: call }, { kind: 'fail', code: p.fail, message: 'giả' }];
    return [{ kind: 'event', event: call }, { kind: 'event', event: { type: 'done', sdkSessionId: `sdk-${turns.length}`, finalText: `xong ${id} ${n}` } }];
  };
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script, ...(models ? { models } : {}) }));
  fs.mkdirSync(w.home, { recursive: true });
  const real = defaultEngineGit(w.home, (e) => errors.push(String(e)));
  if (!real) throw new Error('không có git');
  const engine = startEngine({ aidevHome: w.home, keyring: RING, providers, git: { ...real, gh: null }, workflowsDir: w.wf, hiddenWorkflows: [], onError: (e) => errors.push(String(e)) });
  ref.engine = engine;
  engines.push(engine);
  let seq = 0;
  const call = async <R>(kind: 'query' | 'command', name: string, input: unknown): Promise<R> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output: R; error?: unknown };
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output;
  };
  const db = engine.services.db;
  const state = (id: string) => db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s;
  const injected = (sessionId: string, stepId: string) => db.prepare(`SELECT r.id AS run, u.unit_id AS unit, u.level, u.reason FROM step_runs r JOIN memory_usage u ON u.step_run_id = r.id
      WHERE r.session_id = ? AND r.step_id = ? AND u.kind = 'injected' AND u.mode = 'active' ORDER BY r.id, u.unit_id`).all<{ run: string; unit: string; level: string; reason: string }>(sessionId, stepId);
  return {
    errors, turns, call, db, state, injected, engine,
    of: (id: string) => turns.filter((t) => t.step === id),
    settle: (id: string, want = /succeeded|failed|cancelled/) => expect.poll(() => state(id), { timeout: 20_000, interval: 50 }).toMatch(want),
    async setup() {
      await call('command', 'settings.update', { agents: { roles: { planner: CHAIN, implementer: CHAIN, reviewer: CHAIN, assistant: CHAIN } } });
      return (await call<{ project: { id: string } }>('command', 'project.register', { path: w.repo })).project.id;
    },
    create: async (projectId: string | null, workflowId: string, request = REQUEST) =>
      (await call<{ session: { id: string } }>('command', 'session.create', { workflowId, request, ...(projectId === null ? {} : { projectId }) })).session.id,
  };
}

/** Khối memory đứng ngay đầu message, theo sau là dòng trống rồi phần còn lại. */
function split(prompt: string | undefined): { block: string; rest: string } {
  const m = /^(<project-memory note="[^"]*">\n[\s\S]*?\n<\/project-memory>)\n\n([\s\S]*)$/.exec(prompt ?? '');
  if (!m) throw new Error(`message không mở đầu bằng khối memory:\n${prompt ?? '(không có)'}`);
  return { block: m[1] ?? '', rest: m[2] ?? '' };
}

describe('engine-host — bước agent nhận memory của project (T-15-23)', () => {
  it('F06 R1, AC-15-01, AC-15-02, AC-06-23, INV-20 (nửa đọc): mục đã commit vào message đầu của từng bước, trong khung, trước prompt; mục chưa commit và mục không liên quan thì không; systemAppend không có memory', T, async () => {
    const w = world();
    const e = await start(w);
    put(w.repo, { '.aidev/memory/auth-nhap.md': entry('auth-nhap', 'Chỉ ở working tree') });
    const id = await e.create(await e.setup(), 'vong');
    await e.settle(id);
    expect([e.state(id), e.errors]).toEqual(['succeeded', []]);
    expect(e.turns.map((t) => t.step)).toEqual(['plan', 'code', 'cham']);
    for (const t of e.turns) {
      const { block, rest } = split(t.prompt);
      expect(rest).toBe(`đề bài ${t.step}`);
      expect(block).toContain('- [[auth-moc]] Mục lục Auth (1 mục)');
      expect(block).toContain('- [auth-token] (pitfall) Refresh token phải qua TokenService');
      expect(block).not.toMatch(/auth-nhap|ui-mau|thân auth-token/);
      expect(t.systemAppend).not.toMatch(/project-memory|auth-token/);
      expect(e.injected(id, t.step).map((r) => [r.unit, r.level])).toEqual(expect.arrayContaining([['auth-token', 'summary'], ['auth-moc', 'map']]));
    }
  });

  it('AC-15-11: vòng sửa quay lại cùng bước, cùng tập mục → khối giống hệt từng byte', T, async () => {
    const e = await start(world(), (s, n) => (s === 'cham' && n === 1 ? { fail: 'max_turns' } : {}));
    const id = await e.create(await e.setup(), 'vong');
    await e.settle(id);
    expect([e.state(id), e.errors]).toEqual(['succeeded', []]);
    const code = e.of('code').map((t) => split(t.prompt).block);
    expect(code).toHaveLength(2);
    expect(code[1]).toBe(code[0]);
    expect(new Set(e.injected(id, 'code').map((r) => r.run)).size).toBe(2);
  });

  it('AC-15-25, INV-04: engine dừng giữa lượt, resume mở step run mới → đúng khối cũ từng byte dù tập mục nay đã khác; memory_usage ghi lại cho step run mới, không chạy shadow; bước sau chọn mới', T, async () => {
    const w = world();
    const a = await start(w, (s) => (s === 'code' ? { hang: true } : {}));
    const id = await a.create(await a.setup(), 'vong', 'Sửa src/auth/token.ts');
    await expect.poll(() => a.of('code').length, { timeout: 20_000 }).toBe(1);
    const before = split(a.of('code')[0]?.prompt).block;
    expect(before).not.toContain('ui-mau');
    a.engine.close();

    const b = await start(w);
    expect(b.state(id)).toBe('failed');
    // Đổi tên session: tiêu đề là đầu vào của bước chọn (R23), chọn lại sẽ thêm `ui-mau`.
    await b.call('command', 'session.rename', { sessionId: id, title: 'Màu lấy từ bảng màu' });
    await b.call('command', 'session.resume', { sessionId: id });
    await b.settle(id);
    expect([b.state(id), b.errors]).toEqual(['succeeded', []]);
    expect(split(b.of('code')[0]?.prompt).block).toBe(before);
    const rows = b.injected(id, 'code');
    const runs = [...new Set(rows.map((r) => r.run))];
    expect(runs).toHaveLength(2);
    const [first, second] = runs.map((run) => rows.filter((r) => r.run === run).map(({ run: _run, ...r }) => r));
    expect(second).toEqual(first);
    expect(b.db.prepare("SELECT DISTINCT step_run_id AS r FROM memory_usage WHERE mode = 'shadow' AND step_run_id IN (?, ?)").all<{ r: string }>(...runs).map((x) => x.r)).toEqual([runs[0]]);
    expect(split(b.of('cham')[0]?.prompt).block).toContain('ui-mau');
  });

  it('F15 R14: `memory: off` của bước → không khối; `memory: { level: deep }` → có toàn văn; vắng → mức của project', T, async () => {
    const e = await start(world());
    const id = await e.create(await e.setup(), 'muc');
    await e.settle(id);
    expect([e.state(id), e.errors]).toEqual(['succeeded', []]);
    expect(e.of('tat')[0]?.prompt).toBe('đề bài tat');
    expect(e.injected(id, 'tat')).toEqual([]);
    expect(split(e.of('sau')[0]?.prompt).block).toContain('## Toàn văn\n### [auth-token]\nthân auth-token');
    expect(split(e.of('mac')[0]?.prompt).block).not.toContain('## Toàn văn');
  });

  it('F15 R46: trần theo cửa sổ của đúng model mà bước chạy; mục không vừa bị cắt', T, async () => {
    const small = FAKE_MODELS.map((m) => ({ ...m, capabilities: { ...m.capabilities, contextTokens: m.id === 'fake-large' ? 2_500 : 200_000 } }));
    const many = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`.aidev/memory/auth-dai-${i}.md`, entry(`auth-dai-${i}`, 'dài '.repeat(40).trim())]));
    const e = await start(world(many), () => ({}), small);
    const id = await e.create(await e.setup(), 'muc');
    await e.settle(id);
    expect([e.state(id), e.errors]).toEqual(['succeeded', []]);
    const rows = e.injected(id, 'mac');
    expect(rows.some((r) => r.reason === 'budget')).toBe(true);
  });

  it('Q1-F15-2: chat trong project không nhận memory ở Phase 2; AC-15-08: không mục nào liên quan → không có thẻ; session không project chạy như cũ', T, async () => {
    const e = await start(world({ '.aidev/memory/ui-mau.md': STORE['.aidev/memory/ui-mau.md'] }));
    const project = await e.setup();
    const chat = await e.create(project, 'chat', 'Màu lấy từ bảng màu ở apps/ui/a.ts');
    await e.settle(chat, /waiting/);
    expect(e.turns[0]?.prompt).toBe('Màu lấy từ bảng màu ở apps/ui/a.ts');
    expect(e.db.prepare('SELECT count(*) AS n FROM memory_usage').get()).toEqual({ n: 0 });
    const none = await e.create(project, 'muc');
    await e.settle(none);
    expect(e.turns.slice(1).map((t) => t.prompt)).toEqual(['đề bài tat', 'đề bài sau', 'đề bài mac']);
    const alone = await e.create(null, 'chat', 'xin chào');
    await e.settle(alone, /waiting/);
    expect(e.turns.at(-1)?.prompt).toBe('xin chào');
    expect(e.errors).toEqual([]);
  });

  it('F15 R18: chọn memory lỗi (không ghi được file khối) → ghi log, bước vẫn chạy với prompt của nó, không có memory_usage mồ côi', T, async () => {
    const w = world();
    const e = await start(w, (s) => (s === 'plan' ? { hang: true } : {}));
    const project = await e.setup();
    const first = await e.create(project, 'vong');
    await expect.poll(() => e.turns.length, { timeout: 20_000 }).toBe(1);
    // Chặn chỗ ghi khối của session này rồi chạy tiếp ở engine mới.
    e.engine.close();
    const dir = path.join(w.home, 'sessions', first, 'memory');
    fs.rmSync(dir, { recursive: true });
    fs.writeFileSync(dir, 'không phải thư mục');
    const b = await start(w);
    await b.call('command', 'session.resume', { sessionId: first });
    await b.settle(first);
    expect(b.state(first)).toBe('succeeded');
    expect(b.turns.map((t) => t.prompt)).toEqual(['đề bài plan', 'đề bài code', 'đề bài cham']);
    expect(b.errors.filter((m) => m.includes('bước chạy không memory'))).toHaveLength(3);
    expect(b.injected(first, 'code')).toEqual([]);
  });
});

// T-06-49 (02 §7.2, §7.3, §12.1; F12 R15): engine thật + git thật — phạm vi đọc hiệu lực = project ghi đè, không thì theo app,
// rồi siết theo ràng buộc nhóm; mọi nơi dùng (guard lượt agent, `guard.test`, `agents.resolve`, `session.create`) ra cùng giá trị.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, AuditKeyring, GuardTestOutput } from '@aidev/contracts';
import { createProviderRegistry } from '@aidev/kernel';
import { createFakeProvider, fakeManifest, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const T = { timeout: 60_000 };
const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const MIN_SCOPE = 'schema: aidev/project@1\nrestrict:\n  min_read_scope: worktree\n';
const ev = (event: AgentEvent): FakeStep => ({ kind: 'event', event });
const QUERIES = new Set(['agents.resolve', 'project.files']);
type Scope = 'worktree' | 'unrestricted';

/** `outside` / `docs`: file ngoài project (docs dùng làm `readAllow`). Provider `open` không ép được phạm vi đọc (như Codex). */
async function setup(o: { app?: Scope; team?: string } = {}) {
  const repo = tempHome('scope repo ');
  const outside = path.join(tempHome('scope ngoai '), 'khac.txt');
  const docsDir = tempHome('scope docs ');
  const docs = path.join(docsDir, 'huong-dan.md');
  for (const f of [outside, docs, path.join(docsDir, '.env'), path.join(repo, 'a.ts')]) fs.writeFileSync(f, 'x');
  git(repo, 'init', '-q', '-b', 'main');
  if (o.team !== undefined) {
    fs.mkdirSync(path.join(repo, '.aidev'));
    fs.writeFileSync(path.join(repo, '.aidev/project.yaml'), o.team);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'x');

  // Junction trong project trỏ ra ngoài: gợi ý `@` chỉ đi qua khi phạm vi đọc cho phép.
  fs.symlinkSync(docsDir, path.join(repo, 'lien-ket'), 'junction');

  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const calls = [['Read', outside], ['Read', docs], ['Write', docs], ['Read', path.join(docsDir, '.env')], ['Read', path.join(repo, 'a.ts')]] as const;
  const done = ev({ type: 'done', sdkSessionId: 'f', finalText: 'xong' });
  const fake = createFakeProvider({ script: [...calls.map(([name, file_path], i) => ev({ type: 'tool_call', id: `t${i}`, name, input: { file_path, content: 'x' } })), done] });
  const open = createFakeProvider({ id: 'open', manifest: { roles: ['reviewer', 'planner', 'assistant'], capabilities: { ...fakeManifest().capabilities, write: false, readScope: 'none' } }, script: [done] });
  const providers = createProviderRegistry();
  providers.register(fake);
  providers.register(open);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const raw = async (name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: QUERIES.has(name) ? 'query' : 'command', name, input } as never)) as { ok: boolean; output?: unknown; error?: Record<string, unknown> };
  const call = async <R>(name: string, input: unknown): Promise<R> => {
    const r = await raw(name, input);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as R;
  };
  const app = (readScope: Scope) => call('settings.update', { security: { readScope } });
  const useAgent = (provider: string) => call('settings.update', { agents: { roles: { assistant: { chain: [{ provider, model: 'fake-large' }] } } } });
  await app(o.app ?? 'worktree');
  await useAgent('fake');
  const { project } = await call<{ project: { id: string } }>('project.register', { path: repo });
  const projectId = project.id;
  const db = engine.services.db;
  const settle = (id: string) =>
    expect.poll(() => db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s, { timeout: 30_000 }).toMatch(/waiting|failed/);
  const blocked = (id: string) =>
    db.prepare("SELECT payload_json AS p FROM events WHERE type = 'tool_blocked' AND session_id = ? ORDER BY id").all<{ p: string }>(id)
      .map((r) => JSON.parse(r.p) as { rule: string }).map((p) => p.rule);
  const chat = async () => {
    const { session } = await call<{ session: { id: string } }>('session.create', { workflowId: 'chat', projectId, request: 'đọc' });
    await settle(session.id);
    return session.id;
  };
  return {
    repo, outside, docs, docsDir, projectId, raw, call, app, useAgent, chat, blocked, settle, open, db, errors,
    project: (settings: unknown) => call('project.update', { projectId, settings }),
    send: async (sessionId: string) => {
      await call('input.submit', { sessionId, text: 'tiếp' });
      await settle(sessionId);
    },
    /** Tầng phạm vi đọc của "Thử guard" cho file ngoài project. */
    guardTest: async (file = outside) =>
      (await call<GuardTestOutput>('guard.test', { projectId, tool: 'Read', input: { file_path: file } })).layers.find((l) => l.layer === 'read_scope')?.decision,
    suggest: async () => (await call<{ items: { path: string }[] }>('project.files', { projectId, prefix: 'lien-ket/' })).items.map((i) => i.path),
    /** Lý do `agents.resolve` bỏ provider không ép được phạm vi đọc; null = dùng được. */
    openSkipped: async () => {
      await useAgent('open');
      const { roles } = await call<{ roles: { role: string; skipped: { reason: string }[] }[] }>('agents.resolve', { projectId });
      const created = await raw('session.create', { workflowId: 'chat', projectId, request: 'x' });
      const reason = roles.find((r) => r.role === 'assistant')?.skipped[0]?.reason ?? null;
      expect(created.ok, 'session.create cùng kết quả với agents.resolve').toBe(reason === null);
      return reason;
    },
  };
}

describe('T-06-49 engine-host: phạm vi đọc hiệu lực của project', () => {
  it('AC-06-13, INV-13, F12 R15: app unrestricted, project worktree → lượt agent, guard.test, agents.resolve, session.create đều theo worktree', T, async () => {
    const t = await setup({ app: 'unrestricted' });
    await t.project({ readScope: 'worktree' });
    expect(t.blocked(await t.chat())).toEqual(['readScope', 'readScope', 'profile', 'sensitive']);
    expect(await t.guardTest()).toBe('deny');
    expect(await t.suggest()).toEqual([]);
    expect(await t.openSkipped()).toBe('read_scope');
    expect(t.open.calls).toEqual([]);
  });

  it('AC-06-15, F12 R17: guard script của session và của "Thử guard" nhận readScope hiệu lực của project, không phải của app', T, async () => {
    const t = await setup();
    const file = path.join(tempHome('scope guard '), 'g.cjs');
    fs.writeFileSync(file, `let s = ''; process.stdin.on('data', (d) => { s += d; }).on('end', () => require('fs').appendFileSync(__filename + '.log', JSON.parse(s).readScope + '\\n'));`);
    await t.call('settings.update', { security: { guards: [{ name: 'g', run: [process.execPath, file], mode: 'spawn', timeout: 10, enabled: true, match: { tools: ['Read'] } }] } });
    await t.project({ readScope: 'unrestricted' });
    await t.guardTest();
    await t.chat();
    // guard.test một lần; chat: file ngoài, tài liệu, a.ts (`.env` bị chặn trước guard).
    expect(fs.readFileSync(`${file}.log`, 'utf8').trim().split('\n')).toEqual(Array(4).fill('unrestricted'));
  });

  it('02 §12.1, AC-12-26: app unrestricted, project theo app, nhóm min_read_scope: worktree → mọi nơi theo worktree', T, async () => {
    const t = await setup({ app: 'unrestricted', team: MIN_SCOPE });
    expect(t.blocked(await t.chat())).toEqual(['readScope', 'readScope', 'profile', 'sensitive']);
    expect(await t.guardTest()).toBe('deny');
    expect(await t.openSkipped()).toBe('read_scope');
  });

  it('F12 R15, AC-06-14: app worktree, project unrestricted → đọc được ngoài project ở mọi nơi; danh sách nhạy cảm vẫn chặn', T, async () => {
    const t = await setup();
    await t.project({ readScope: 'unrestricted' });
    expect(t.blocked(await t.chat())).toEqual(['profile', 'sensitive']);
    expect(await t.guardTest()).toBe('allow');
    expect(await t.suggest()).toEqual(['lien-ket/huong-dan.md']);
    expect(await t.openSkipped()).toBeNull();
    expect(t.errors).toEqual([]);
  });

  it('F12 R15, AC-06-19: readAllow chỉ mở đọc đúng thư mục đã chọn, không cho ghi, không vượt danh sách nhạy cảm', T, async () => {
    const t = await setup();
    await t.project({ readAllow: [t.docsDir] });
    expect(t.blocked(await t.chat())).toEqual(['readScope', 'profile', 'sensitive']);
    expect(await t.guardTest()).toBe('deny');
    expect(await t.guardTest(t.docs)).toBe('allow');
    // "Thử guard" chạy profile workspace-write: Write vào readAllow vẫn bị chặn.
    const w = await t.call<GuardTestOutput>('guard.test', { projectId: t.projectId, tool: 'Write', input: { file_path: t.docs, content: 'x' } });
    expect(w.layers.find((l) => l.layer === 'read_scope')?.decision).toBe('deny');
    // readAllow không phải unrestricted: provider không ép được phạm vi vẫn bị loại.
    expect(await t.openSkipped()).toBe('read_scope');
  });

  it('02 §12.1, AC-12-26: nhóm bắt worktree thắng giá trị unrestricted đã lưu ở project; file ràng buộc không đọc được → cũng worktree', T, async () => {
    const t = await setup();
    await t.project({ readScope: 'unrestricted' });
    expect(await t.guardTest()).toBe('allow');
    fs.mkdirSync(path.join(t.repo, '.aidev'));
    for (const body of [MIN_SCOPE, 'schema: aidev/project@9\n', 'schema: aidev/project@1\nrestrict: [sai]\n']) {
      fs.writeFileSync(path.join(t.repo, '.aidev/project.yaml'), body);
      git(t.repo, 'add', '-A');
      git(t.repo, 'commit', '-q', '-m', 'nhóm');
      expect(await t.guardTest(), body).toBe('deny');
    }
    fs.writeFileSync(path.join(t.repo, '.aidev/project.yaml'), 'schema: aidev/project@1\n');
    git(t.repo, 'commit', '-qam', 'bỏ');
    expect(await t.guardTest()).toBe('allow');
  });

  it('INV-04, F12 R15: session đang mở — nới cài đặt không mở thêm; siết có hiệu lực từ lượt kế tiếp', T, async () => {
    const t = await setup();
    const tight = await t.chat();
    await t.project({ readScope: 'unrestricted', readAllow: [t.docsDir] });
    const loose = await t.chat();
    await t.send(tight);
    // Hai lượt đều như lúc tạo: chỉ worktree, không có readAllow thêm sau.
    const strict = ['readScope', 'readScope', 'profile', 'sensitive'];
    expect(t.blocked(tight)).toEqual([...strict, ...strict]);
    expect(t.blocked(loose)).toEqual(['profile', 'sensitive']);
    await t.project({ readScope: 'worktree' });
    await t.send(loose);
    expect(t.blocked(loose)).toEqual(['profile', 'sensitive', 'readScope', 'profile', 'sensitive']);
  });

  it('02 §7.3: chat đang dùng provider không ép được phạm vi, project bị siết về worktree → lượt sau không chạy', T, async () => {
    const t = await setup({ app: 'unrestricted' });
    await t.useAgent('open');
    const id = await t.chat();
    expect(t.open.calls).toHaveLength(1);
    await t.project({ readScope: 'worktree' });
    await t.send(id);
    expect(t.open.calls).toHaveLength(1);
    expect(t.db.prepare('SELECT state AS s, state_reason AS r FROM sessions WHERE id = ?').get(id)).toEqual({ s: 'failed', r: 'agent_model_unavailable' });
  });
});

// T-06-27 (F06 R2b, INV-04): engine thật + git thật — lượt agent dùng đúng plugin snapshot lúc tạo session, kể cả sau khi repo
// đổi, resume và khởi động lại engine; snapshot mất hay bị sửa thì bước không chạy.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentProvider, AgentRunInput, AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider, type FakeStep } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { createPluginStore, defaultEngineGit, type Engine, type PluginSlot, pluginEntries, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(repo: string, files: Record<string, string | null>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    if (text === null) fs.rmSync(path.join(repo, rel));
    else fs.writeFileSync(path.join(repo, rel), text);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'x');
}

const step = (id: string, over: Record<string, unknown>) => ({ id, uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'làm', ...over } });
const workflow = (id: string, workspace: string, steps: unknown[]) => JSON.stringify({ schema: 'aidev/workflow@1', id, title: id, workspace, input: { request: 'required' }, steps });
const WORKFLOWS = {
  'cmd.yaml': workflow('cmd', 'worktree', [step('mot', { prompt: 'trước' }), step('hai', { prompt: '/hello world', skills: ['review'], project_instructions: true })]),
  'la.yaml': workflow('la', 'worktree', [step('mot', { prompt: '/khong-co' })]),
};

/** Những gì provider thấy ở một lượt, đọc ngay trong lượt. */
interface Seen {
  input: AgentRunInput;
  files: Record<string, string>;
  guard: Record<string, string>;
}

function setup() {
  const repo = tempHome('aidev repo ');
  git(repo, 'init', '-q', '-b', 'main');
  // Namespace của branch lấy từ danh tính git: đặt ở repo vì máy CI không có cấu hình toàn cục.
  git(repo, 'config', 'user.name', 'Dev');
  git(repo, 'config', 'user.email', 'dev@example.invalid');
  commit(repo, {
    'README.md': 'r', 'CLAUDE.md': 'Quy tắc CŨ', '.claude/commands/hello.md': 'Chào CŨ $ARGUMENTS !`id`', '.claude/skills/review/SKILL.md': '---\nname: review\ndescription: d\n---\nđọc ref.txt',
    '.claude/skills/review/ref.txt': 'REF CŨ', '.claude/skills/review/.env': 'x', '.claude/settings.json': '{"hooks":{}}', '.mcp.json': '{}',
  });
  const home = tempHome();
  const wfDir = tempHome('aidev wf ');
  for (const [f, text] of Object.entries(WORKFLOWS)) fs.writeFileSync(path.join(wfDir, f), text);
  const keyring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const seen: Seen[] = [];
  const errors: unknown[] = [];
  /** Lượt thứ mấy (từ 1) thì lỗi `internal`. */
  const failAt = new Set<number>();

  const provider = (): AgentProvider => {
    const fake = createFakeProvider({
      script: (input): FakeStep[] => failAt.has(seen.length)
        ? [{ kind: 'fail', message: 'lỗi giả', code: 'internal' }]
        : [{ kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: input.prompt } }],
    });
    return {
      ...fake, manifest: { ...fake.manifest, capabilities: { ...fake.manifest.capabilities, slashCommands: true } },
      listModels: () => fake.listModels(), authStatus: () => fake.authStatus(),
      async *run(input) {
        const s: Seen = { input, files: {}, guard: {} };
        const dir = input.plugin?.path;
        for (const f of dir ? ['commands/hello.md', 'skills/review/ref.txt', 'skills/review/.env', '../CLAUDE.md'] : []) {
          const file = path.join(dir ?? '', f);
          s.files[f] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
          for (const tool of ['Read', 'Write']) {
            const d = await input.toolGuard?.({ tool, input: { file_path: file, content: '' } });
            s.guard[`${tool} ${f}`] = d?.decision === 'deny' ? d.rule : 'pass';
          }
        }
        seen.push(s);
        yield* fake.run(input);
      },
    };
  };
  const boot = () => {
    const g = defaultEngineGit(home, (e) => errors.push(e));
    if (!g) throw new Error('không có git');
    const providers = createProviderRegistry();
    providers.register(provider());
    const engine = startEngine({ aidevHome: home, keyring, providers, git: { ...g, gh: null }, workflowsDir: wfDir, hiddenWorkflows: [], onError: (e) => errors.push(e) });
    engines.push(engine);
    let seq = 0;
    const call = async <T>(kind: 'query' | 'command', name: string, input: unknown): Promise<T> => {
      const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: T; error?: unknown };
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      return r.output as T;
    };
    const settle = async (id: string) => {
      const state = () => engine.services.db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(id)?.s;
      await expect.poll(state, { timeout: 30_000 }).toMatch(/^(succeeded|failed|waiting|cancelled)/);
      return state();
    };
    return { engine, call, settle };
  };
  return { repo, home, seen, errors, failAt, boot };
}

async function register(e: ReturnType<ReturnType<typeof setup>['boot']>, repo: string): Promise<string> {
  await e.call('command', 'settings.update', { agents: { roles: { implementer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
  const { project, trust } = await e.call<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('command', 'project.register', { path: repo });
  await e.call('command', 'project.trust', { projectId: project.id, configSha: trust.configSha, commandsHash: trust.commandsHash });
  return project.id;
}
const create = async (e: ReturnType<ReturnType<typeof setup>['boot']>, projectId: string, workflowId = 'cmd') => {
  const { session } = await e.call<{ session: { id: string; workflow: { hash: string } } }>('command', 'session.create', { workflowId, projectId, request: 'x' });
  return { id: session.id, slot: readSnapshot(e.engine.services.db, session.workflow.hash).slots.plugin as Extract<PluginSlot, { hash: string }> };
};

/** Thư mục của lệnh `/hello`. */
const dirOf = (slot: Extract<PluginSlot, { hash: string }>) => slot.commands?.find(([n]) => n === 'hello')?.[1] ?? '';

describe('engine-host — lượt agent dùng plugin snapshot (T-06-27)', () => {
  it('AC-06-02, AC-06-31, INV-04: repo đổi, bước lỗi, engine khởi động lại rồi resume → vẫn lệnh, skill, CLAUDE.md lúc tạo session', async () => {
    const t = setup();
    let e = t.boot();
    const projectId = await register(e, t.repo);
    t.failAt.add(2);
    const s = await create(e, projectId);
    expect(await e.settle(s.id)).toBe('failed');
    expect(t.seen[0]?.input).not.toHaveProperty('plugin');
    expect(s.slot.changes).toContainEqual({ file: '.claude/skills/review/.env', line: 0, kind: 'file_dropped', detail: 'tên nhạy cảm' });

    commit(t.repo, { 'CLAUDE.md': 'Quy tắc MỚI', '.claude/commands/hello.md': null, '.claude/skills/review/ref.txt': 'REF MỚI' });
    e.engine.close();
    e = t.boot();
    await e.call('command', 'session.resume', { sessionId: s.id });
    expect(await e.settle(s.id)).not.toBe('failed');

    expect(t.seen).toHaveLength(3);
    for (const turn of t.seen.slice(1)) {
      expect(turn.input).toMatchObject({ plugin: { path: path.join(t.home, 'plugins', dirOf(s.slot), 'plugin') }, skills: ['review'] });
      expect(turn.input.prompt).toMatch(/^\/repo:hello world(\n|$)/);
      expect(turn.input.systemAppend).toContain('Quy tắc CŨ');
      expect(turn.files).toEqual({ 'commands/hello.md': 'Chào CŨ $ARGUMENTS [aidev: shell nhúng đã bị tắt]', 'skills/review/ref.txt': 'REF CŨ', 'skills/review/.env': '', '../CLAUDE.md': 'Quy tắc CŨ' });
      expect(turn.guard).toMatchObject({ 'Read commands/hello.md': 'pass', 'Read skills/review/ref.txt': 'pass', 'Read skills/review/.env': 'sensitive', 'Read ../CLAUDE.md': 'sensitive' });
      for (const [k, rule] of Object.entries(turn.guard)) if (k.startsWith('Write')) expect(rule, k).not.toBe('pass');
    }
    expect(t.errors).toEqual([]);
  }, 90_000);

  it('snapshot bị sửa hay mất trên đĩa → bước cần plugin fail nói rõ lý do, không chạy agent, không lấy từ working tree', async () => {
    const t = setup();
    const e = t.boot();
    const projectId = await register(e, t.repo);
    const breaks: ((dir: string) => void)[] = [
      (dir) => fs.appendFileSync(path.join(dir, 'plugin', 'commands', 'hello.md'), 'thêm'),
      (dir) => { fs.mkdirSync(path.join(dir, 'plugin', 'hooks')); fs.writeFileSync(path.join(dir, 'plugin', 'hooks', 'hooks.json'), '{}'); },
      (dir) => fs.rmSync(dir, { recursive: true }),
    ];
    const why = (id: string) => e.engine.services.db.prepare('SELECT output_json AS o, reason AS r FROM step_runs WHERE session_id = ? ORDER BY id DESC LIMIT 1').get<{ o: string; r: string }>(id);
    for (const b of breaks) {
      t.failAt.clear();
      t.seen.length = 0;
      t.failAt.add(2);
      const s = await create(e, projectId);
      expect(await e.settle(s.id)).toBe('failed');
      expect(t.seen).toHaveLength(2);
      b(path.join(t.home, 'plugins', dirOf(s.slot)));
      t.failAt.clear();
      await e.call('command', 'session.resume', { sessionId: s.id });
      expect(await e.settle(s.id)).toBe('failed');
      expect(t.seen).toHaveLength(2);
      expect(why(s.id)).toMatchObject({ r: 'config_error', o: expect.stringContaining('plugin snapshot của session không mở được') });
    }
  }, 120_000);

  it('AC-06-02 (T-06-33): lệnh không có ở commit cấu hình → Xem trước và session.create cùng validation_failed, không tạo session hay thư mục plugin; lệnh mới chỉ ở working tree cũng vậy; commit rồi thì được', async () => {
    const t = setup();
    const e = t.boot();
    const projectId = await register(e, t.repo);
    const count = () => e.engine.services.db.prepare('SELECT COUNT(*) AS n FROM sessions').get<{ n: number }>()?.n;
    const preview = () => e.call('query', 'workflow.preview', { id: 'la', projectId, params: {} });
    const rejected = async () => {
      const text = expect.stringMatching(/"validation_failed".*"reason":"workflow_invalid","fieldErrors":\{"steps\.0\.with\.prompt":"unknown_command"\}/) as unknown;
      await expect(preview()).rejects.toMatchObject({ message: text });
      await expect(create(e, projectId, 'la')).rejects.toMatchObject({ message: text });
      expect([count(), fs.existsSync(path.join(t.home, 'plugins'))]).toEqual([0, false]);
    };
    await rejected();
    fs.writeFileSync(path.join(t.repo, '.claude/commands/khong-co.md'), 'mới');
    await rejected();
    commit(t.repo, {});
    await preview();
    expect(fs.existsSync(path.join(t.home, 'plugins'))).toBe(false);
    const s = await create(e, projectId, 'la');
    expect(await e.settle(s.id)).not.toBe('failed');
    expect(t.seen[0]?.input.prompt).toBe('/repo:khong-co');
    // Workflow dùng CLAUDE.md và skill: Xem trước ghi log chỗ bị làm sạch, không chặn.
    await e.call('query', 'workflow.preview', { id: 'cmd', projectId, params: {} });
    expect(t.errors.map(String)).toEqual(['la', 'cmd'].map((id) => expect.stringMatching(new RegExp(`${id}\\.yaml, cảnh báo: .*bị làm sạch.*\\.claude/commands/hello\\.md`)) as unknown));
  }, 90_000);

  it('tên lệnh và skill như Claude Code đặt', () => {
    expect(pluginEntries([
      '.claude-plugin/plugin.json', 'commands/hello.md', 'commands/a/b/c.md', 'commands/x.txt', 'commands/pack/SKILL.md', 'commands/pack/ref.md', 'commands/pack/sau/d.md',
      'skills/review/SKILL.md', 'skills/review/con/SKILL.md', 'skills/SKILL.md', 'skills/khong/ref.md',
    ])).toEqual({ commands: ['a:b:c', 'hello', 'pack'], skills: ['review'] });
  });

  it('khe hỏng (`error`, không có hash) → openPlugin trả null', async () => {
    const { sessionPluginOpener } = await import('../src/index.ts');
    const open = sessionPluginOpener(createPluginStore(tempHome()));
    for (const slot of [{ configSha: null, error: 'failed' }, null, { hash: 1 }, { hash: '../x' }]) expect(await open(slot)).toBeNull();
  });
});

// T-06-26 (F06 R2b, ADR-004): khe `plugin` của snapshot trên git thật — đọc ở commit cấu hình, làm sạch, ghi `<AIDEV_HOME>/plugins/<hash>/`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type AuditKeyring, type Workflow, WorkflowSchema } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { SHELL_DISABLED, pluginHash } from '@aidev/service-config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPluginStore, defaultEngineGit, echoScript, type Engine, type EngineGit, PLUGIN_LIMITS, type PluginSlot, pluginSnapshotSlot, sessionPluginOpener, startEngine,
} from '../src/index.ts';
import { pluginPreview } from '../src/plugin-snapshot.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  engines.splice(0).forEach((e) => e.close());
});

const git = (cwd: string, args: string[], input?: string | Buffer) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], {
    cwd, stdio: ['pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }),
  }).toString().trim();

function write(repo: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
}
function commit(repo: string, files: Record<string, string>): string {
  write(repo, files);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'x']);
  return git(repo, ['rev-parse', 'HEAD']);
}
function newRepo(files: Record<string, string>): string {
  const repo = tempHome('aidev repo ');
  git(repo, ['init', '-q', '-b', 'main']);
  commit(repo, { 'README.md': '# r\n', ...files });
  return repo;
}

type Tree = { [name: string]: string | Tree };
/** Commit có tree dựng tay (`--literally`): tên mà `git add` từ chối, như `..` hay `a\b`. */
function craftedCommit(repo: string, tree: Tree): string {
  const build = (t: Tree): string => {
    const rows = Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, v]) => {
      const dir = typeof v !== 'string';
      const oid = dir ? build(v) : git(repo, ['hash-object', '-w', '--stdin'], v);
      return Buffer.concat([Buffer.from(`${dir ? '40000' : '100644'} ${name}\0`), Buffer.from(oid, 'hex')]);
    });
    return git(repo, ['hash-object', '-t', 'tree', '--literally', '-w', '--stdin'], Buffer.concat(rows));
  };
  return git(repo, ['commit-tree', '-m', 'x', build(tree)]);
}

/** Commit dựng tay đứng ở branch base, vì skill đọc ở đó. */
function craftedBase(repo: string, tree: Tree): { configAt: string } {
  const configAt = craftedCommit(repo, tree);
  git(repo, ['update-ref', 'refs/heads/main', configAt]);
  return { configAt };
}

function listFiles(dir: string, prefix = ''): string[] {
  return fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? listFiles(dir, `${prefix}${e.name}/`) : [`${prefix}${e.name}`])).sort();
}

const flow = (...steps: Record<string, unknown>[]): Workflow => WorkflowSchema.parse({
  schema: 'aidev/workflow@1', id: 'flow', title: 'Flow', input: { request: 'optional' },
  steps: (steps.length ? steps : [{}]).map((step, i) => ({ id: `code${i}`, uses: 'agent', with: { role: 'implementer', profile: 'read-only', prompt: 'làm', ...step } })),
});

function engineGit(home: string): EngineGit {
  const g = defaultEngineGit(home, (e) => { throw e; });
  if (!g) throw new Error('không có git');
  return g;
}

function setup(repo: string, team: { remote: string | null; lastFetchAt: number | null } = { remote: null, lastFetchAt: null }) {
  const home = tempHome();
  const errors: unknown[] = [];
  const store = createPluginStore(home);
  const deps = { git: engineGit(home).git, project: (id: string) => (id === 'p' ? { path: repo, baseBranch: 'main', ...team } : undefined) };
  const slot = pluginSnapshotSlot({ ...deps, store, onError: (e) => errors.push(e) });
  const build = async (o: { configAt?: string; workflow?: Workflow; projectId?: string | null } = {}) =>
    (await slot.build({
      projectId: o.projectId === undefined ? 'p' : o.projectId, entry: { workflow: o.workflow ?? flow(), source: 'built-in', hash: '' },
      ...(o.configAt === undefined ? {} : { configAt: o.configAt }),
    })) as PluginSlot | null;
  const ok = async (o: Parameters<typeof build>[0] = {}) => {
    const s = await build(o);
    if (!s || !('hash' in s)) throw new Error(`không có plugin: ${JSON.stringify(s)} ${String(errors[0])}`);
    return s;
  };
  return { home, root: path.join(home, 'plugins'), errors, store, build, ok, preview: pluginPreview(deps) };
}
const dirs = (root: string) => (fs.existsSync(root) ? fs.readdirSync(root).sort() : []);

const REPO = {
  '.claude/commands/hello.md': '---\nname: hello\nallowed-tools: Bash(*)\n---\nChào !`echo x > bang-ran.txt`\n',
  '.claude/skills/review/SKILL.md': '---\nname: review\ndescription: soát\n---\nĐọc kỹ\n',
  '.claude/skills/review/run.sh': 'echo hi\n',
  '.claude/settings.json': '{"hooks":{}}', '.claude/settings.local.json': '{}', '.claude/hooks/x.sh': 'x', '.claude/agents/a.md': 'a', '.mcp.json': '{}',
  '.claude/skills/review/Settings.json': '{}', '.claude/skills/review/.MCP.json': '{}', '.claude/skills/review/Hooks/h.sh': 'x', '.claude/skills/review/agents/b.md': 'b',
  'CLAUDE.md': 'Quy tắc !`whoami`\n',
};

describe('engine-host — plugin snapshot của session (T-06-26, F06 R2b)', () => {
  it('AC-06-28: session.create ghi khe plugin và thư mục đã làm sạch; không chép settings / hooks / .mcp.json / agents (kể cả viết hoa); INV-04: commit và sửa file sau đó không đổi snapshot', async () => {
    const repo = newRepo(REPO);
    write(repo, { '.claude/commands/chua-commit.md': 'x', '.claude/skills/review/SKILL.md': 'đang sửa' });
    const home = tempHome();
    const errors: unknown[] = [];
    const providers = createProviderRegistry();
    providers.register(createFakeProvider({ script: echoScript }));
    const keyring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
    const engine = startEngine({ aidevHome: home, keyring, dbFile: ':memory:', providers, git: engineGit(home), onError: (e) => errors.push(e) });
    engines.push(engine);
    const call = async (kind: 'query' | 'command', name: string, input: unknown) => {
      const r = (await engine.dispatch({ apiVersion: 1, id: name, kind, name, input } as never)) as { ok: boolean; output: unknown };
      expect(r).toMatchObject({ ok: true });
      return r.output;
    };
    await call('command', 'settings.update', { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } });
    const { project } = (await call('command', 'project.register', { path: repo })) as { project: { id: string } };
    const create = async () => {
      const { session } = (await call('command', 'session.create', { workflowId: 'chat', projectId: project.id, request: 'xin chào' })) as { session: { workflow: { hash: string } } };
      return readSnapshot(engine.services.db, session.workflow.hash).slots.plugin as Extract<PluginSlot, { hash: string }>;
    };
    const slot = await create();
    expect(slot).toMatchObject({ configSha: git(repo, ['rev-parse', 'HEAD']), files: 2 });
    expect(slot).not.toHaveProperty('commands');
    expect(slot.changes).toEqual(expect.arrayContaining([
      { file: '.claude/commands/hello.md', line: 5, kind: 'shell_disabled' },
      { file: '.claude/commands/hello.md', line: 3, kind: 'frontmatter_key_removed', detail: 'allowed-tools' },
      { file: '.claude/skills/review/Settings.json', line: 0, kind: 'file_dropped', detail: 'không chép' },
    ]));
    expect(slot.changeCount).toBe(slot.changes.length);

    const store = createPluginStore(home);
    const dir = await store.open(slot.hash);
    expect(dir).toEqual({ path: path.join(home, 'plugins', slot.hash, 'plugin'), projectInstructions: `Quy tắc ${SHELL_DISABLED}\n` });
    const plugin = dir?.path ?? '';
    expect(listFiles(plugin)).toEqual(['.claude-plugin/plugin.json', 'skills/review/SKILL.md', 'skills/review/run.sh']);
    expect(fs.readFileSync(path.join(plugin, 'skills/review/SKILL.md'), 'utf8')).toContain('Đọc kỹ');

    commit(repo, { '.claude/skills/moi/SKILL.md': 'mới' });
    const next = await create();
    expect(next.hash).not.toBe(slot.hash);
    expect(await store.open(slot.hash)).toEqual(dir);
    expect(errors).toEqual([]);
  }, 60_000);

  it('T-07-31: lệnh đọc đúng commit đã chốt (configAt), skill đọc ở branch base; session không project / repo không có gì để chép → khe trống, không tạo thư mục', async () => {
    const repo = newRepo({ '.claude/skills/a/SKILL.md': 'skill cũ', '.claude/commands/c.md': 'lệnh cũ' });
    const old = git(repo, ['rev-parse', 'HEAD']);
    commit(repo, { '.claude/skills/a/SKILL.md': 'skill mới', '.claude/commands/c.md': 'lệnh mới' });
    const workflow = flow({ prompt: '/c' });
    const s = setup(repo);
    const read = async (slot: Awaited<ReturnType<typeof s.ok>>) => {
      const dir = (await s.store.open(slot.commands?.[0]?.[1] ?? ''))?.path ?? '';
      return ['skills/a/SKILL.md', 'commands/c.md'].map((rel) => fs.readFileSync(path.join(dir, rel), 'utf8'));
    };
    const pinned = await s.ok({ configAt: old, workflow });
    expect([pinned.configSha, await read(pinned), await read(await s.ok({ workflow }))]).toEqual([old, ['skill mới', 'lệnh cũ'], ['skill mới', 'lệnh mới']]);

    const none = setup(newRepo({ '.claude/settings.json': '{}' }));
    expect(await none.build()).toBeNull();
    expect(await none.build({ projectId: null })).toBeNull();
    expect(dirs(none.root)).toEqual([]);
  }, 60_000);

  it('T-07-30: bước cần quy tắc của nhóm mà không đọc được CLAUDE.md ở branch base → báo lỗi, không tạo thiếu; bước không cần, hay repo không có file → như thường', async () => {
    const repo = newRepo({ '.claude/skills/a/SKILL.md': 'x', 'CLAUDE.md': 'của máy này' });
    const at = { configAt: git(repo, ['rev-parse', 'HEAD']) };
    const need = { ...at, workflow: flow({ project_instructions: true }) };
    const refused = { error: { code: 'validation_failed', reason: 'team_rules_unreadable', message: expect.stringContaining('refs/remotes/origin/main') } };
    // Đã fetch mà `origin/main` không còn ở máy.
    const lost = setup(repo, { remote: 'https://example.com/r.git', lastFetchAt: 1 });
    await expect(lost.build(need)).rejects.toMatchObject(refused);
    await expect(lost.build({ workflow: need.workflow })).rejects.toMatchObject(refused);
    await expect(lost.preview({ projectId: 'p', sha: at.configAt, team: ['CLAUDE.md'] })).rejects.toMatchObject(refused);
    expect(await lost.preview({ projectId: 'p', sha: at.configAt })).toMatchObject({ skills: [] });
    await expect(lost.build({ ...at, workflow: flow({ skills: 'all' }) })).rejects.toMatchObject(refused);
    expect(await lost.build(at)).toBeNull();
    // Có file nhưng bị bỏ khi làm sạch.
    git(repo, ['update-index', '--add', '--cacheinfo', `120000,${git(repo, ['hash-object', '-w', '--stdin'], 'khac.md')},CLAUDE.md`]);
    git(repo, ['commit', '-q', '-m', 'link']);
    await expect(setup(repo).build(need)).rejects.toMatchObject({ error: { reason: 'team_rules_unreadable', message: expect.stringContaining('symlink') } });
    // Chỉ cần skill thì file CLAUDE.md hỏng không chặn.
    expect(await setup(repo).ok({ workflow: flow({ skills: 'all' }) })).toMatchObject({ files: 1 });
    expect(await setup(newRepo({})).build({ workflow: flow({ project_instructions: true }) })).toBeNull();
  }, 60_000);

  it('T-07-32: CLAUDE.md là liên kết tới file trong repo → đọc file đó ở cùng commit, làm sạch như thường; ra ngoài repo, tên nhạy cảm, hay liên kết tới liên kết → vẫn chặn', async () => {
    const repo = newRepo({ 'AGENTS.md': 'Quy tắc !`whoami`\n', 'docs/.env': 'KHOA=1' });
    const link = (name: string, to: string) => {
      git(repo, ['update-index', '--add', '--cacheinfo', `120000,${git(repo, ['hash-object', '-w', '--stdin'], to)},${name}`]);
      git(repo, ['commit', '-q', '-m', `${name} tới ${to}`]);
    };
    const need = { workflow: flow({ project_instructions: true }) };
    link('CLAUDE.md', 'AGENTS.md');
    const s = setup(repo);
    const slot = await s.ok(need);
    expect(slot.changes).toEqual([{ file: 'CLAUDE.md', line: 1, kind: 'shell_disabled' }]);
    expect((await s.store.open(slot.hash))?.projectInstructions).toBe(`Quy tắc ${SHELL_DISABLED}\n`);
    link('LINK.md', 'AGENTS.md');
    for (const to of ['../ngoai.md', 'docs/.env', 'LINK.md', 'khong-co.md']) {
      link('CLAUDE.md', to);
      await expect(setup(repo).build(need), to).rejects.toMatchObject({ error: { reason: 'team_rules_unreadable', message: expect.stringContaining('symlink') } });
    }
  }, 60_000);

  it('T-07-32: project không có remote mà branch base đã đổi tên → lỗi nêu tên branch để chọn lại; có remote thì không', async () => {
    const repo = newRepo({ 'CLAUDE.md': 'x' });
    git(repo, ['branch', '-m', 'main', 'chinh']);
    const need = { workflow: flow({ project_instructions: true }) };
    await expect(setup(repo).build(need)).rejects.toMatchObject({ error: { reason: 'team_rules_unreadable', details: { lostBase: 'main' } } });
    const err: unknown = await setup(repo, { remote: 'https://example.com/r.git', lastFetchAt: 1 }).build(need).catch((e: unknown) => e);
    expect(err).toMatchObject({ error: { reason: 'team_rules_unreadable' } });
    expect((err as { error: object }).error).not.toHaveProperty('details');
  }, 60_000);

  it('tên lạ trong tree dựng tay (`..`, `\\`, `:`, tên thiết bị, dấu chấm cuối, tên 8.3) → bỏ và ghi manifest, không file nào ra ngoài thư mục đích', async () => {
    const repo = newRepo({});
    const bad: Tree = {
      '..': { 'ngoai.md': 'x', '..': { '..': { 'xa.md': 'x' } } }, '..\\..\\len.md': 'x', 'C:\\tuyet-doi.md': 'x', 'a.md:ads': 'x', 'SKILL.md.': '!`id`', 'b.md ': 'x',
      'NUL.md': 'x', 'com1': 'x', 'aux': { 'c.md': 'x' }, 'COM¹.txt': 'x', 'DAIDON~1.MD': 'x', 'q?.md': 'x', 'n\u0001.md': 'x',
    };
    const n = 13 + 1; // `..` có hai file
    const s = setup(repo);
    const slot = await s.ok(craftedBase(repo, { '.claude': { skills: { ...bad, 'nulls.md': 'ok', 'tot.md': 'ok', 'v1.2.md': 'ok' } } }));
    expect(slot).toMatchObject({ files: 3, changeCount: n });
    expect(slot.changes.every((c) => c.kind === 'file_dropped' && c.detail === 'tên không an toàn')).toBe(true);
    expect(listFiles(s.home).filter((f) => !f.startsWith('git-empty-hooks'))).toEqual(
      ['.claude-plugin/plugin.json', 'skills/nulls.md', 'skills/tot.md', 'skills/v1.2.md'].map((f) => `plugins/${slot.hash}/plugin/${f}`),
    );
  }, 60_000);

  it('khác nhau chỉ ở chữ hoa (file, thư mục, file trùng tên thư mục, trùng hẳn) → giữ mục đầu, bỏ mục sau, không ghi đè', async () => {
    const repo = newRepo({});
    const s = setup(repo);
    const slot = await s.ok(craftedBase(repo, { '.claude': { skills: {
      'A.md': 'đầu', 'a.md': 'sau', Review: { 'SKILL.md': 'một' }, review: { 'run.sh': 'hai' }, Tool: 'file', tool: { 'x.md': 'ba' },
    } } }));
    expect(slot.changes.map((c) => [c.file, c.detail])).toEqual(
      ['a.md', 'review/run.sh', 'tool/x.md'].map((f) => [`.claude/skills/${f}`, 'trùng tên khi không phân biệt hoa thường']),
    );
    const skills = path.join((await s.store.open(slot.hash))?.path ?? '', 'skills');
    expect(listFiles(skills)).toEqual(['A.md', 'Review/SKILL.md', 'Tool']);
    expect(fs.readFileSync(path.join(skills, 'A.md'), 'utf8')).toBe('đầu');
  }, 60_000);

  it('symlink và submodule không được theo, ghi trong manifest', async () => {
    const repo = newRepo({ '.claude/commands/a.md': 'a', 'bi-mat.txt': 'bí mật' });
    const target = git(repo, ['hash-object', '-w', '--stdin'], '../../bi-mat.txt');
    git(repo, ['update-index', '--add', '--cacheinfo', `120000,${target},.claude/commands/link.md`]);
    git(repo, ['update-index', '--add', '--cacheinfo', `160000,${git(repo, ['rev-parse', 'HEAD'])},.claude/skills`]);
    git(repo, ['commit', '-q', '-m', 'link']);
    const s = setup(repo);
    const slot = await s.ok();
    expect(slot).toMatchObject({ files: 0, changes: [
      { file: '.claude/commands/link.md', kind: 'file_dropped', detail: 'symlink' }, { file: '.claude/skills', kind: 'file_dropped', detail: 'submodule' },
    ] });
  }, 60_000);

  it('vượt trần: workflow cần plugin → validation_failed plugin_too_large, không ghi gì; workflow không cần → tạo được, khe ghi error và báo onError', async () => {
    const s = setup(newRepo({ '.claude/skills/x/SKILL.md': 'a'.repeat(PLUGIN_LIMITS.maxMarkdownBytes + 1) }));
    for (const step of [{ skills: 'all' }, { skills: ['x'] }, { project_instructions: true }, { prompt: ' /hello world' }]) {
      await expect(s.build({ workflow: flow(step) })).rejects.toMatchObject({ error: { code: 'validation_failed', reason: 'plugin_too_large', message: expect.stringContaining('SKILL.md 262145 byte') } });
    }
    expect(s.errors).toEqual([]);
    expect(await s.build({ workflow: flow({ skills: 'off', project_instructions: false }) })).toMatchObject({ error: 'too_large' });
    expect(String(s.errors[0])).toContain('SKILL.md 262145 byte');
    expect(dirs(s.root)).toEqual([]);

    const many = setup(newRepo(Object.fromEntries(Array.from({ length: PLUGIN_LIMITS.maxFiles + 1 }, (_, i) => [`.claude/skills/x/${i}.txt`, '']))));
    await expect(many.build({ workflow: flow({ skills: 'all' }) })).rejects.toMatchObject({ error: { message: expect.stringContaining(`${PLUGIN_LIMITS.maxFiles + 1} file`) } });
  }, 60_000);

  it('T-05-14: mỗi lệnh có gọi một thư mục chỉ gồm file của nó và skills/, lượt không gọi lệnh thì không có commands/; mở theo lệnh của lượt', async () => {
    const s = setup(newRepo({
      '.claude/commands/x.md': 'X', '.claude/commands/khac.md': 'K', '.claude/commands/a/b.md': 'AB', '.claude/commands/pack/SKILL.md': 'P', '.claude/commands/pack/ref.md': 'R', '.claude/commands/ghi-chu.txt': 'T',
      '.claude/skills/sk/SKILL.md': 'S', 'CLAUDE.md': 'quy tắc',
    }));
    const slot = await s.ok({ workflow: flow({ prompt: '/x a' }, { prompt: '/repo:x b', skills: 'all' }, { prompt: '/a:b' }, { prompt: '/pack' }, { prompt: '/{{params.x}}' }, { skills: 'all' }) });
    expect(slot.commands?.map(([n]) => n)).toEqual(['x', 'a:b', 'pack']);
    const open = sessionPluginOpener(s.store);
    const seen = async (command?: string) => {
      const p = await open(slot, command);
      expect(p).toMatchObject({ name: 'repo', commands: ['x', 'a:b', 'pack'], skills: ['sk'], projectInstructions: 'quy tắc' });
      return listFiles(p?.path ?? '').slice(1);
    };
    const skill = 'skills/sk/SKILL.md';
    expect([await seen(), await seen('khac'), await seen('X')]).toEqual([[skill], [skill], [skill]]);
    expect([await seen('x'), await seen('repo:x'), await seen('a:b'), await seen('pack')]).toEqual([['commands/x.md', skill], ['commands/x.md', skill], ['commands/a/b.md', skill], ['commands/pack/SKILL.md', skill]]);
    // Khe trỏ tới thư mục có file lệnh ngoài lệnh của lượt → không mở.
    const [, own] = slot.commands?.[0] ?? [];
    expect([await open({ ...slot, hash: own }), await open({ hash: own }, 'x'), await open({ ...slot, commands: [['x', slot.hash]] }, 'x')]).toEqual([null, null, null]);
  }, 60_000);

  it('manifest quá dài: chỉ giữ 500 mục nhưng changeCount là tổng thật', async () => {
    const slot = await setup(newRepo({ '.claude/commands/a.md': '!`id`\n'.repeat(700) })).ok();
    expect([slot.changes.length, slot.changeCount]).toEqual([500, 700]);
  }, 60_000);
});

const enc = (s: string) => new TextEncoder().encode(s);
const plugin = (files: Record<string, string>, projectInstructions: string | null = null) => {
  const list = Object.entries(files).map(([p, t]) => ({ path: p, data: enc(t) }));
  return { files: list, projectInstructions, hash: pluginHash(list, projectInstructions) };
};

describe('engine-host — thư mục plugin theo hash (T-06-26)', () => {
  const FILES = { 'commands/a.md': 'a', 'skills/x/SKILL.md': 'x' };

  it('ghi hỏng giữa chừng → lỗi, không để lại gì dưới tên hash hay thư mục tạm; lần sau ghi lại được', async () => {
    const root = path.join(tempHome(), 'plugins');
    const store = createPluginStore(path.dirname(root));
    const s = plugin(FILES, 'CLAUDE');
    const real = fsp.writeFile.bind(fsp);
    const spy = vi.spyOn(fsp, 'writeFile').mockImplementation(async (f, ...a) => {
      if (String(f).endsWith('SKILL.md')) throw new Error('ENOSPC');
      return real(f, ...(a as [string]));
    });
    await expect(store.put(s)).rejects.toThrow('ENOSPC');
    expect(dirs(root)).toEqual([]);
    expect(await store.open(s.hash)).toBeNull();
    spy.mockRestore();
    expect(await store.put(s)).toEqual({ path: path.join(root, s.hash, 'plugin'), projectInstructions: 'CLAUDE' });
  });

  it('cùng nội dung dùng lại một thư mục, không ghi lại; gọi đồng thời cũng vậy', async () => {
    const home = tempHome();
    const store = createPluginStore(home);
    const s = plugin(FILES);
    const spy = vi.spyOn(fsp, 'writeFile');
    const all = await Promise.all([store.put(s), store.put(s), store.put(s)]);
    expect(new Set(all.map((d) => d.path)).size).toBe(1);
    expect(spy).toHaveBeenCalledTimes(3); // plugin.json + 2 file, đúng một lần
    expect(dirs(path.join(home, 'plugins'))).toEqual([s.hash]);
  });

  it('thư mục có sẵn thiếu, thừa hay khác nội dung → open trả null, put ghi lại bản đúng', async () => {
    const home = tempHome();
    const store = createPluginStore(home);
    const s = plugin(FILES, 'CLAUDE');
    const { path: dir } = await store.put(s);
    const top = path.dirname(dir);
    const breaks: (() => void)[] = [
      () => fs.rmSync(path.join(dir, 'commands/a.md')),
      () => fs.writeFileSync(path.join(dir, 'commands/a.md'), '!`id`'),
      () => write(dir, { 'hooks/hooks.json': '{}' }),
      () => write(dir, { '.claude-plugin/plugin.json': '{"name":"repo","hooks":"./x"}' }),
      () => write(top, { 'CLAUDE.md': 'khác' }),
      () => write(top, { 'la.txt': 'x' }),
    ];
    for (const b of breaks) {
      b();
      expect(await store.open(s.hash)).toBeNull();
      await store.put(s);
      expect(await store.open(s.hash)).not.toBeNull();
      expect(listFiles(top)).toEqual(['CLAUDE.md', 'plugin/.claude-plugin/plugin.json', 'plugin/commands/a.md', 'plugin/skills/x/SKILL.md']);
    }
    expect(await store.open('../x')).toBeNull();
  });

  it('store tự chặn đường dẫn ra ngoài và tên trùng, kể cả khi lớp lọc tên bị bỏ', async () => {
    const home = tempHome();
    const store = createPluginStore(home);
    await expect(store.put(plugin({ '../../../ngoai.md': 'x' }))).rejects.toThrow('ra ngoài thư mục đích');
    const twice = [{ path: 'commands/a.md', data: enc('1') }, { path: 'commands/a.md', data: enc('2') }];
    await expect(store.put({ files: twice, projectInstructions: null, hash: pluginHash(twice, null) })).rejects.toThrow('EEXIST');
    expect(listFiles(home)).toEqual([]);
  });
});

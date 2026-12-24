// T-15-09 trên git thật (F15 R14, R54; 02 §3.10; INV-04): `session.create` ghi phiên bản nguồn memory và cấu hình memory
// vào snapshot, đọc ở commit cấu hình; sửa kho sau đó không đổi snapshot của session đã tạo.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { memorySnapshotSlots } from '@aidev/service-memory';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { memorySnapshotDeps } from '../src/memory-tree.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();

function commit(repo: string, files: Record<string, string>): string {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'x']);
  return git(repo, ['rev-parse', 'HEAD']);
}

const entry = (id: string) => `---\nid: ${id}\ntitle: ${id}\nsummary: s\ntype: pitfall\nsources: [{ pr: 1 }]\n---\nthân\n`;

async function setup(files: Record<string, string>) {
  const repo = tempHome('aidev memory snap ');
  git(repo, ['init', '-q', '-b', 'main']);
  commit(repo, { 'README.md': '# r\n', ...files });
  const home = tempHome();
  const errors: unknown[] = [];
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const keyring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const g = defaultEngineGit(home, (e) => { throw e; });
  if (!g) throw new Error('không có git');
  const engine = startEngine({ aidevHome: home, keyring, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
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
    return readSnapshot(engine.services.db, session.workflow.hash).slots;
  };
  return { repo, errors, create, engine, git: g, projectId: project.id };
}

describe('engine-host — memory trong snapshot session (T-15-09, F15 R54)', () => {
  it('AC-15-25 (một phần: phiên bản nguồn trong snapshot), INV-04: tree hash `.aidev/memory` ở commit cấu hình + cấu hình từ `.aidev/memory.yaml`; commit mới chỉ đổi session sau, working tree không đổi gì', async () => {
    const s = await setup({ '.aidev/memory/a-mot.md': entry('a-mot'), '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: deep\n' });
    const first = await s.create();
    const tree1 = git(s.repo, ['rev-parse', 'HEAD:.aidev/memory']);
    expect(first.memoryVersions).toEqual({ team: tree1, episodes: expect.any(String), personal: expect.any(String) });
    expect(first.memoryConfig).toMatchObject({ enabled: true, level: 'deep', retrieval: { active: 'score@1', shadow: ['navigate@1'] }, configSha: git(s.repo, ['rev-parse', 'HEAD']), memoryHoldout: false });

    // Working tree (chưa commit) không vào snapshot.
    fs.writeFileSync(path.join(s.repo, '.aidev/memory/b-hai.md'), entry('b-hai'));
    fs.writeFileSync(path.join(s.repo, '.aidev/memory.yaml'), 'schema: aidev/memory@1\nlevel: lean\n');
    const dirty = await s.create();
    expect(dirty.memoryVersions).toEqual(first.memoryVersions);
    expect(dirty.memoryConfig).toEqual(first.memoryConfig);

    commit(s.repo, {});
    const next = await s.create();
    const tree2 = git(s.repo, ['rev-parse', 'HEAD:.aidev/memory']);
    expect(tree2).not.toBe(tree1);
    expect(next.memoryVersions).toMatchObject({ team: tree2 });
    expect(next.memoryConfig).toMatchObject({ level: 'lean' });
    expect(s.errors).toEqual([]);
  }, 60_000);

  it('repo chưa có kho memory hay `.aidev/memory.yaml` → phiên bản `team` là mốc "không có kho", cấu hình mặc định; file sai → bỏ qua kèm lý do', async () => {
    const none = await setup({});
    expect((await none.create()).memoryConfig).toMatchObject({ level: 'standard', memoryHoldout: false });
    expect(((await none.create()).memoryVersions as Record<string, string>)['team']).toEqual(expect.any(String));

    const bad = await setup({ '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: rat-sau\n' });
    expect((await bad.create()).memoryConfig).toMatchObject({ level: 'standard', fileIssue: 'invalid: level' });
    expect(bad.errors.map(String)).toEqual([expect.stringContaining('.aidev/memory.yaml')]);
  }, 60_000);

  it('F12 R3b: ghi đè memory của project (`project.update` settings.memory) thắng `.aidev/memory.yaml`; tắt → không có phiên bản nguồn', async () => {
    const s = await setup({ '.aidev/memory/a-mot.md': entry('a-mot'), '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: deep\nholdout: 5\n' });
    const update = async (memory: Record<string, unknown> | null) => {
      const r = (await s.engine.dispatch({ apiVersion: 1, id: 'u', kind: 'command', name: 'project.update', input: { projectId: s.projectId, settings: { memory } } } as never)) as { ok: boolean };
      expect(r).toMatchObject({ ok: true });
    };
    await update({ level: 'lean', consolidate: 'off' });
    expect((await s.create()).memoryConfig).toMatchObject({ enabled: true, level: 'lean', consolidate: 'off', holdout: 5 });
    await update({ enabled: false });
    const off = await s.create();
    expect(off.memoryConfig).toMatchObject({ enabled: false, level: 'lean' });
    expect(off.memoryVersions ?? null).toBeNull();
    await update(null);
    expect((await s.create()).memoryConfig).toMatchObject({ enabled: true, level: 'deep', consolidate: 'session_end@1' });
    expect(s.errors).toEqual([]);
  }, 60_000);

  it('đọc ở commit đã chốt của session (`configAt`: chọn base hay fork), không phải commit cấu hình mặc định của project', async () => {
    const s = await setup({ '.aidev/memory/a-mot.md': entry('a-mot'), '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: deep\n' });
    const old = git(s.repo, ['rev-parse', 'HEAD']);
    const oldTree = git(s.repo, ['rev-parse', 'HEAD:.aidev/memory']);
    commit(s.repo, { '.aidev/memory/b-hai.md': entry('b-hai'), '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: lean\n' });
    const head = git(s.repo, ['rev-parse', 'HEAD']);
    const [versions, config] = memorySnapshotSlots(memorySnapshotDeps({ git: s.git.git, db: s.engine.services.db, onError: (e) => s.errors.push(e) }));
    const build = async (configAt?: string) => {
      const scope = { projectId: s.projectId, entry: { workflow: {} as never, source: 'built-in' as const, hash: '' }, ...(configAt === undefined ? {} : { configAt }) };
      return { versions: await versions?.build(scope), config: await config?.build(scope) };
    };
    const pinned = await build(old);
    expect(pinned.versions).toMatchObject({ team: oldTree });
    expect(pinned.config).toMatchObject({ level: 'deep', configSha: old });
    const latest = await build();
    expect(latest.versions).toMatchObject({ team: git(s.repo, ['rev-parse', 'HEAD:.aidev/memory']) });
    expect(latest.config).toMatchObject({ level: 'lean', configSha: head });
    expect(s.errors).toEqual([]);
  }, 60_000);
});

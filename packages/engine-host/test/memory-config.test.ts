// `memory.config` trên git thật (tab Memory của project, F12 R3b; T-12-33): cấu hình đã gộp ở commit cấu hình (mặc định ←
// `.aidev/memory.yaml` ← `settings.memory` lưu bằng `project.update`), kích thước `CLAUDE.md` / `AGENTS.md` ở commit cấu hình.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, DEFAULT_MEMORY_CONFIG, ENGINE_QUERIES, MEMORY_CORE_WARN_BYTES } from '@aidev/contracts';
import { createProjectStore } from '@aidev/service-project';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { notesEnabled } from '../src/board.ts';
import { gitConfigReader } from '../src/config.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function commit(root: string, files: Record<string, string>): string {
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'c');
  return git(root, 'rev-parse', 'HEAD');
}

async function boot(files: Record<string, string>) {
  const root = path.join(tempHome('aidev memory config '), 'dự án');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  const sha = commit(root, { 'README.md': '# r\n', ...files });
  const errors: unknown[] = [];
  const engineGit = defaultEngineGit(tempHome(), (e) => errors.push(e));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', git: engineGit, workflowsDir: null, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const send = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: unknown; error?: { code: string; reason?: string } };
  const { output } = await send('command', 'project.register', { path: root });
  const projectId = (output as { project: { id: string } }).project.id;
  const config = async () => {
    const r = await send('query', 'memory.config', { projectId });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return ENGINE_QUERIES['memory.config'].output.parse(r.output);
  };
  const update = async (memory: unknown) => send('command', 'project.update', { projectId, settings: { memory } });
  return { root, sha, errors, config, update, send, projectId, engine, git: engineGit as NonNullable<typeof engineGit> };
}

describe('engine-host — memory.config (F12 R3b, T-12-33)', () => {
  it('repo không có file cấu hình, không có file lõi → mặc định, không có coreFiles', async () => {
    const s = await boot({});
    expect(await s.config()).toEqual({ configSha: s.sha, effective: { enabled: true, ...DEFAULT_MEMORY_CONFIG }, file: { present: false, values: null, issue: null }, project: {}, coreFiles: [] });
    expect(s.errors).toEqual([]);
  }, 60_000);

  it('gộp mặc định ← .aidev/memory.yaml ← settings.memory; kích thước file lõi ở commit cấu hình, working tree không tính', async () => {
    const big = 'x'.repeat(MEMORY_CORE_WARN_BYTES + 1);
    const s = await boot({ '.aidev/memory.yaml': 'schema: aidev/memory@1\nlevel: deep\nholdout: 5\n', 'CLAUDE.md': big, 'AGENTS.md': 'ngắn\n' });
    expect((await s.update({ level: 'lean', enabled: false })).ok).toBe(true);
    // Working tree đổi mà chưa commit → không có hiệu lực (02 §3.9).
    fs.writeFileSync(path.join(s.root, 'CLAUDE.md'), 'nhỏ');
    fs.writeFileSync(path.join(s.root, '.aidev/memory.yaml'), 'schema: aidev/memory@1\nlevel: standard\n');
    const out = await s.config();
    expect(out.effective).toEqual({ ...DEFAULT_MEMORY_CONFIG, enabled: false, level: 'lean', holdout: 5 });
    expect(out.file).toEqual({ present: true, values: { schema: 'aidev/memory@1', level: 'deep', holdout: 5 }, issue: null });
    expect(out.project).toEqual({ level: 'lean', enabled: false });
    expect(out.coreFiles).toEqual([{ path: 'CLAUDE.md', bytes: MEMORY_CORE_WARN_BYTES + 1 }, { path: 'AGENTS.md', bytes: Buffer.byteLength('ngắn\n') }]);
    expect(JSON.stringify(out)).not.toContain('xxxx');
    expect(s.errors).toEqual([]);
  }, 60_000);

  it('CLAUDE.md là thư mục → bytes null; file cấu hình sai → lý do, dùng mặc định; project không có → not_found', async () => {
    const s = await boot({ 'CLAUDE.md/a.txt': '1\n', '.aidev/memory.yaml': 'schema: aidev/memory@9\n' });
    const out = await s.config();
    expect(out.coreFiles).toEqual([{ path: 'CLAUDE.md', bytes: null }]);
    expect(out.file).toEqual({ present: true, values: null, issue: 'unsupported_major: aidev/memory@9' });
    expect(out.effective).toEqual({ enabled: true, ...DEFAULT_MEMORY_CONFIG });
    const r = await s.send('query', 'memory.config', { projectId: '01J00000000000000000000000' });
    expect(r).toMatchObject({ ok: false, error: { code: 'not_found', reason: 'project_not_found' } });
  }, 60_000);
});

it('F15 R37: hỏi lại trước khi tự gửi ghi nhớ lên trạm: project tắt hay nhóm cấm thì không; chưa đọc được luật của nhóm thì báo lỗi, không đoán', { timeout: 60_000 }, async () => {
  const team = (restrict: object) => ({ '.aidev/project.yaml': JSON.stringify({ schema: 'aidev/project@1', restrict }) });
  const ask = async (files: Record<string, string>) => {
    const t = await boot(files);
    const enabled = notesEnabled(t.engine.dispatch.bind(t.engine), gitConfigReader(t.git, () => undefined), createProjectStore(t.engine.services.db));
    return enabled(t.projectId).catch((e: { error?: { reason?: string } }) => e.error?.reason);
  };
  expect(await ask({})).toBe(true);
  expect(await ask({ '.aidev/memory.yaml': JSON.stringify({ schema: 'aidev/memory@1', consolidate: 'off' }) })).toBe(false);
  expect(await ask(team({ memory_proposals: 'deny' }))).toBe(false);
  expect(await ask({ '.aidev/project.yaml': 'restrict: [sai' })).toBe('team_config_invalid');
});

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeOf } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviders } from '../src/providers.ts';
import { defaultEngineGit, EMPTY_HOOKS_DIR, type Engine, type SnapshotServices, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(opts: Partial<Parameters<typeof startEngine>[0]> = {}) {
  const errors: unknown[] = [];
  const home = tempHome();
  const engine = startEngine({ aidevHome: home, keyring: null, dbFile: ':memory:', onError: (e) => errors.push(e), ...opts });
  engines.push(engine);
  return { engine, errors, home };
}

const register = (engine: Engine, dir: string) =>
  engine.dispatch({ apiVersion: 1, id: 'r', kind: 'command', name: 'project.register', input: { path: dir } });

describe('engine-host nối runtime (T-04-07)', () => {
  it('T-04-16: runtime gắn trước vòng register, mang registry provider của createProviders; đóng engine chạy onClose', async () => {
    const providers = await createProviders({ e2e: true, resourcesPath: '', isPackaged: false });
    const { engine } = boot({ providers });
    const rt = runtimeOf(engine.services);
    expect(rt?.providers).toBe(providers);
    expect(rt?.executorId).toMatch(/^[0-9a-f-]{36}$/);
    let closed = 0;
    rt?.onClose(() => closed++);
    engine.close();
    engine.close();
    expect(closed).toBe(1);
  });

  it('AC-12-01: git nối qua RepoInspector → thư mục con của repo bị từ chối kèm gốc đúng; chưa nối git → not_configured', async () => {
    const repo = path.join(tempHome('aidev repo '), 'dự án web');
    const sub = path.join(repo, 'src');
    fs.mkdirSync(sub, { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    const { engine, errors } = boot({ git: defaultEngineGit(tempHome(), () => {}) });
    const res = await register(engine, sub);
    expect(res).toMatchObject({ ok: false, error: { code: 'invalid_input', reason: 'not_repo_root' } });
    const bare = boot({ git: null }).engine;
    await expect(register(bare, sub)).resolves.toMatchObject({ ok: false, error: { code: 'unsupported', reason: 'not_configured' } });
    expect(errors).toEqual([]);
  });

  it('F12 project.files: gitIgnored dùng checkIgnored với git chung; không git → không có gitIgnored (cả projectGate T-12-18)', async () => {
    const repo = tempHome('aidev ignore ');
    execFileSync('git', ['init', '-q', repo]);
    fs.writeFileSync(path.join(repo, '.gitignore'), 'build/\n*.log\n');
    const { engine } = boot({ git: defaultEngineGit(tempHome(), () => {}) });
    const ignored = await runtimeOf(engine.services)?.gitIgnored?.(repo, ['src/a.ts', 'build/out.js', 'nhật ký.log']);
    expect([...(ignored ?? [])].sort()).toEqual(['build/out.js', 'nhật ký.log']);
    expect(runtimeOf(engine.services)?.projectGate).toBeDefined();
    const bare = runtimeOf(boot({ git: null }).engine.services);
    expect(bare?.gitIgnored).toBeUndefined();
    expect(bare?.projectGate).toBeUndefined();
  });

  it('AC-01-11: push ban đầu slots lấy số liệu của scheduler khi bộ máy session đã bật', () => {
    const { engine } = boot();
    const slots = (engine.services as typeof engine.services & SnapshotServices).slots?.snapshot();
    expect(slots).toEqual({ type: 'slots', running: 0, maxParallel: 2, queued: 0, providers: [] });
  });

  it('T-06-12: runtime mang FindingsPort của service-review, phần ghi chạy trên store thật (khoá ngoại bật)', () => {
    const { engine } = boot();
    const findings = runtimeOf(engine.services)?.findings;
    expect(findings).toBeDefined();
    const db = engine.services.db;
    // Dòng tối thiểu để khoá ngoại findings → sessions / step_runs đúng.
    db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1)`).run();
    db.prepare(`INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES ('01JF0000000000000000000S01', 1, 'h', 't', '{}', 'running', 1, 1)`).run();
    db.prepare(`INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state)
      VALUES ('01JF00000000000000000R0001', '01JF0000000000000000000S01', 'check', 1, 1, 'running')`).run();
    const sr = { id: '01JF00000000000000000R0001', sessionId: '01JF0000000000000000000S01', stepId: 'check', attempt: 1, iteration: 1, cause: null, state: 'running', outputJson: null, reason: null } as const;
    const lint = { file: 'a.ts', line: 1, severity: 'major', message: 'no-unused-vars', source: 'check:lint' } as const;
    engine.services.events.transact((emit) => expect(findings?.applyFindings(sr, [lint], 'full')(db, emit)).toBe('ok'));
    expect(db.prepare('SELECT state, first_seen_run AS run FROM findings').all()).toEqual([{ state: 'open', run: sr.id }]);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
  });

  it('defaultEngineGit: hook rỗng trong AIDEV_HOME (đường dẫn có khoảng trắng / Unicode)', () => {
    const home = path.join(tempHome(), 'dữ liệu aidev');
    const g = defaultEngineGit(home, () => {});
    expect(g).not.toBeNull();
    expect(fs.readdirSync(path.join(home, EMPTY_HOOKS_DIR))).toEqual([]);
  });
});

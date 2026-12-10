import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runtimeOf } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { createProviders } from '../src/providers.ts';
import { defaultEngineGit, EMPTY_HOOKS_DIR, type Engine, startEngine } from '../src/index.ts';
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

  it('defaultEngineGit: hook rỗng trong AIDEV_HOME (đường dẫn có khoảng trắng / Unicode)', () => {
    const home = path.join(tempHome(), 'dữ liệu aidev');
    const g = defaultEngineGit(home, () => {});
    expect(g).not.toBeNull();
    expect(fs.readdirSync(path.join(home, EMPTY_HOOKS_DIR))).toEqual([]);
  });
});

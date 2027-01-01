// `CONFIG_FILES` ở contracts là mọi file `.aidev/*.yaml` mà app đọc (F12 R3, AC-12-54; T-05-67). Thiếu một file thì bản đuôi `.yml` của nó mất
// tác dụng mà không ai báo.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, CONFIG_FILES, type ConfigFile, ymlTwin } from '@aidev/contracts';
import { readPolicy } from '@aidev/service-config';
import { afterEach, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, gitConfigReader, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return ['node_modules', 'dist', 'test', 'e2e'].includes(e.name) ? [] : sources(at);
    return /\.tsx?$/.test(e.name) && !/\.test\.|^fake/.test(e.name) ? [at] : [];
  });
}

it('không file nào khác tự ghi đường dẫn `.aidev/*.yaml`', () => {
  const files = ['packages', 'apps'].flatMap((d) => sources(path.join(ROOT, d)));
  expect(files.length).toBeGreaterThan(500);
  const own = files.flatMap((f) => (fs.readFileSync(f, 'utf8').match(/(['"])\.aidev\/[\w-]+\.ya?ml\1/g) ?? []).map((text) => `${path.relative(ROOT, f).replaceAll('\\', '/')} ${text}`));
  expect(own).toEqual(Object.values(CONFIG_FILES).map((p) => `packages/contracts/src/config-files.ts '${p}'`));
});

it.each(['yaml', 'yml'])('đuôi .%s: app đọc thật từng file trong danh sách, luật của nhóm có hiệu lực, nội dung hỏng thì có chỗ báo', async (ext) => {
  const at = (file: string) => (ext === 'yml' ? ymlTwin(file as ConfigFile) : file);
  const keyring: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
  const root = tempHome('aidev file cấu hình ');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, stdio: 'pipe' });
  fs.mkdirSync(path.join(root, '.aidev'));
  for (const [name, file] of Object.entries(CONFIG_FILES)) fs.writeFileSync(path.join(root, at(file)), name === 'project' ? 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n' : `schema: aidev/${name}@99\n`);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'c');
  const ignore = () => undefined;
  const engineGit = defaultEngineGit(tempHome(), ignore);
  if (!engineGit) throw new Error('không có git');
  const engine = startEngine({ aidevHome: tempHome(), keyring, dbFile: ':memory:', git: engineGit, workflowsDir: null, onError: ignore });
  engines.push(engine);
  let seq = 0;
  const send = async (kind: 'query' | 'command', name: string, input: unknown): Promise<Record<string, unknown>> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output: Record<string, unknown>; error?: unknown };
    if (!r.ok) throw new Error(`${name}: ${JSON.stringify(r.error)}`);
    return r.output;
  };
  const projectId = ((await send('command', 'project.register', { path: root })).project as { id: string }).id;
  const { files: _, configFiles: __, ...rest } = await send('query', 'project.config', { projectId });
  const config = JSON.stringify(rest);
  const policy = await readPolicy(gitConfigReader(engineGit, ignore), { path: root, remote: null, baseBranch: 'main', lastFetchAt: null });
  const said = {
    project: config.includes('"decisions":"deny"'), policy: policy.problems.some((p) => p.file === at(CONFIG_FILES.policy)), guards: config.includes(at(CONFIG_FILES.guards)), roles: config.includes(at(CONFIG_FILES.roles)),
    checks: (await send('query', 'project.checks', { projectId })).problem !== 'missing',
    memory: ((await send('query', 'memory.config', { projectId })).file as { issue: string | null }).issue !== null,
  };
  expect(said).toEqual(Object.fromEntries(Object.keys(CONFIG_FILES).map((k) => [k, true])));
}, 60_000);

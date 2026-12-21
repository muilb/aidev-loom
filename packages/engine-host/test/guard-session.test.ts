// T-06-23: engine thật + git thật + script Node thật — guard cấp app và `.aidev/guards.yaml` vào snapshot lúc tạo session,
// chạy trước mỗi lần gọi tool, `tool_blocked {guard}`; guard `.aidev/` không còn trong tập đã tin cậy → không chạy.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type AuditKeyring, UntrustedCommandOutputSchema } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Guard persistent: ghi `<file>.ran` khi khởi động, deny khi `paths` có `needle`. */
function script(dir: string, name: string, needle: string): string {
  const file = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(file, `
require('fs').writeFileSync(__filename + '.ran', '1');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const q = JSON.parse(l);
  const hit = q.paths.some((p) => p.includes(${JSON.stringify(needle)}));
  process.stdout.write(JSON.stringify({ id: q.id, decision: hit ? 'deny' : 'allow', reason: hit ? '${name} chặn' : undefined }) + '\\n');
});`);
  return file;
}

async function setup() {
  const scripts = tempHome('guard scripts ');
  const appScript = script(scripts, 'app-guard', 'khach-hang');
  const repoScript = script(scripts, 'repo-guard', 'luong');
  const repo = tempHome('guard repo ');
  git(repo, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, '.aidev'));
  const yaml = { schema: 'aidev/guards@1', guards: [{ name: 'repo-guard', run: [process.execPath, repoScript], timeout: 5 }] };
  fs.writeFileSync(path.join(repo, '.aidev/guards.yaml'), JSON.stringify(yaml));
  for (const f of ['khach-hang.csv', 'luong.csv', 'a.ts']) fs.writeFileSync(path.join(repo, f), 'x');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'guard');

  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  const fake = createFakeProvider({
    script: [
      ...['khach-hang.csv', 'luong.csv', 'a.ts'].map((f, i) => ({ kind: 'event' as const, event: { type: 'tool_call' as const, id: `t${i}`, name: 'Read', input: { file_path: f } } })),
      { kind: 'event', event: { type: 'done', sdkSessionId: 'f', finalText: 'xong' } },
    ],
  });
  providers.register(fake);
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async <T>(name: string, input: unknown): Promise<T> => {
    const r = (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind: 'command', name, input } as never)) as { ok: boolean; output?: T; error?: unknown };
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.output as T;
  };
  await call('settings.update', {
    agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } },
    security: {
      guards: [
        { name: 'app-guard', run: [process.execPath, appScript], mode: 'persistent', timeout: 5, enabled: true },
        { name: 'off', run: ['khong-co-lenh-nay'], mode: 'persistent', timeout: 5, enabled: false },
      ],
    },
  });
  const reg = await call<{ project: { id: string }; trust: { configSha: string; commandsHash: string } }>('project.register', { path: repo });
  await call('project.trust', { projectId: reg.project.id, configSha: reg.trust.configSha, commandsHash: reg.trust.commandsHash });
  const db = engine.services.db;
  const run = async () => {
    const { session } = await call<{ session: { id: string; workflow: { hash: string } } }>('session.create', { workflowId: 'chat', projectId: reg.project.id, request: 'đọc' });
    await expect.poll(() => db.prepare('SELECT state AS s FROM sessions WHERE id = ?').get<{ s: string }>(session.id)?.s, { timeout: 30_000 }).toMatch(/waiting|failed/);
    return session;
  };
  const blocked = (id: string) =>
    db.prepare("SELECT payload_json AS p FROM events WHERE type = 'tool_blocked' AND session_id = ? ORDER BY id").all<{ p: string }>(id).map((r) => JSON.parse(r.p) as unknown);
  return { db, run, blocked, fake, appScript, repoScript, projectId: reg.project.id };
}

describe('T-06-23 engine-host: guard script của session (host thật)', () => {
  it('AC-06-15, INV-04: guard cấp app đang bật + .aidev/guards.yaml vào snapshot, script thật chặn đúng file, event có tên guard', { timeout: 60_000 }, async () => {
    const t = await setup();
    const s = await t.run();
    expect(readSnapshot(t.db, s.workflow.hash).guards?.map((g) => [g.name, g.source])).toEqual([['app-guard', 'app'], ['repo-guard', undefined]]);
    expect(t.blocked(s.id)).toEqual([
      expect.objectContaining({ tool: 'Read', rule: 'guard', guard: 'app-guard', reason: 'app-guard chặn' }),
      expect.objectContaining({ tool: 'Read', rule: 'guard', guard: 'repo-guard', reason: 'repo-guard chặn' }),
    ]);
  });

  it('INV-21: tập đã tin cậy lúc tạo session không có guard .aidev/ → script không chạy, config_error kèm diff', { timeout: 60_000 }, async () => {
    const t = await setup();
    // Bỏ guard khỏi tập đã tin cậy, giữ nguyên hash: cổng tạo session không thấy, chỉ kiểm lúc chạy mới chặn được.
    const row = t.db.prepare('SELECT * FROM projects WHERE id = ?').get<Record<string, unknown>>(t.projectId) ?? {};
    const col = Object.keys(row).find((k) => String(row[k]).includes('"trustedCommands"'));
    if (!col) throw new Error('không thấy cột metadata của project');
    t.db.prepare(`UPDATE projects SET ${col} = ? WHERE id = ?`).run(JSON.stringify({ ...(JSON.parse(String(row[col])) as object), trustedCommands: [] }), t.projectId);
    const s = await t.run();
    expect(t.fake.calls).toEqual([]);
    expect(fs.existsSync(`${t.repoScript}.ran`)).toBe(false);
    expect(fs.existsSync(`${t.appScript}.ran`)).toBe(false);
    expect(t.db.prepare('SELECT state, state_reason AS r FROM sessions WHERE id = ?').get(s.id)).toMatchObject({ state: 'failed', r: 'config_error' });
    const out = JSON.parse(t.db.prepare('SELECT output_json AS o FROM step_runs WHERE session_id = ?').get<{ o: string }>(s.id)?.o ?? 'null') as { untrustedCommand: unknown };
    expect(UntrustedCommandOutputSchema.parse({ untrustedCommand: out.untrustedCommand }).untrustedCommand.added).toEqual([
      expect.objectContaining({ kind: 'guard.run', name: 'repo-guard', file: '.aidev/guards.yaml' }),
    ]);
  });
});

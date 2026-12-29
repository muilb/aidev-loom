// T-08-12: engine thật + git thật — snapshot của session ghi ràng buộc nhóm đã áp + `teamConfigSha`, policy đã hợp, tập lệnh
// đã tin cậy; lúc chạy `ctx.checks` so lại từng lệnh với tập đã tin cậy của snapshot (INV-21, F08 R1c).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring, CheckRunRequest } from '@aidev/contracts';
import { createProviderRegistry, readSnapshot, runtimeOf } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const FAKE_CHAIN = { agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } };

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Upstream có ràng buộc nhóm, policy và check `unit`; clone làm project. */
function cloneRepo(): { work: string; teamSha: string } {
  const upstream = tempHome('aidev upstream ');
  git(upstream, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(upstream, '.aidev'));
  fs.writeFileSync(path.join(upstream, '.aidev/project.yaml'), 'schema: aidev/project@1\nrestrict:\n  decisions: deny\n');
  fs.writeFileSync(path.join(upstream, '.aidev/policy.yaml'), 'schema: aidev/policy@1\nprotected_paths: ["infra/**"]\n');
  fs.writeFileSync(path.join(upstream, '.aidev/checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit:\n    run: |\n      npm test\n    timeout: 60\n');
  git(upstream, 'add', '-A');
  git(upstream, 'commit', '-q', '-m', 'cấu hình');
  const work = path.join(tempHome('aidev clone '), 'work');
  git(path.dirname(work), 'clone', '-q', upstream, work);
  return { work, teamSha: git(work, 'rev-parse', 'refs/remotes/origin/main') };
}

function boot() {
  const errors: unknown[] = [];
  const g = defaultEngineGit(tempHome(), (e) => errors.push(e));
  if (!g) throw new Error('không có git');
  const providers = createProviderRegistry();
  providers.register(createFakeProvider({ script: echoScript }));
  const engine = startEngine({ aidevHome: tempHome(), keyring: RING, dbFile: ':memory:', providers, git: g, onError: (e) => errors.push(e) });
  engines.push(engine);
  let seq = 0;
  const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as { ok: boolean; output?: never; error?: { code: string } };
  return { engine, call, errors };
}

const req = (projectId: string, run: string): CheckRunRequest => ({
  projectId, sessionSeq: 1, worktree: '/w', cacheDirs: [], sharedCache: {},
  def: { name: 'unit', run, timeoutSec: 60, continueOnFail: false, retryOnFlaky: 0 },
});

describe('engine-host — snapshot cấu hình của session + INV-21 lúc chạy (T-08-12)', () => {
  it('INV-04, AC-12-26, INV-21: snapshot có ràng buộc nhóm + teamConfigSha, policy đã hợp, lệnh đã tin cậy; ctx.checks chặn lệnh lạ', async () => {
    const { work, teamSha } = cloneRepo();
    const { engine, call, errors } = boot();
    await call('command', 'settings.update', FAKE_CHAIN);
    const reg = (await call('command', 'project.register', { path: work })) as unknown as {
      ok: boolean; output: { project: { id: string }; trust: { configSha: string; commandsHash: string } };
    };
    expect(reg.ok).toBe(true);
    const projectId = reg.output.project.id;
    const { configSha, commandsHash } = reg.output.trust;
    expect(await call('command', 'project.trust', { projectId, configSha, commandsHash })).toMatchObject({ ok: true });

    const created = (await call('command', 'session.create', { workflowId: 'chat', projectId, request: 'xin chào' })) as unknown as {
      ok: boolean; output: { session: { id: string; workflow: { hash: string } } };
    };
    expect(created.ok).toBe(true);
    const { id: sessionId, workflow } = created.output.session;
    const snap = readSnapshot(engine.services.db, workflow.hash);
    expect(snap.team).toMatchObject({ restrict: { decisions: 'deny' }, source: { decisions: 'team' }, teamConfigSha: teamSha });
    expect(snap.trustedCommands).toEqual([{ kind: 'check.run', name: 'unit', run: 'npm test\n', file: '.aidev/checks.yaml' }]);
    expect((snap.slots.policy as { protected_paths: string[] }).protected_paths).toContain('infra/**');

    const rt = runtimeOf(engine.services);
    if (!rt) throw new Error('chưa gắn runtime');
    const checks = rt.stepGateways({ sessionId, stepRunId: 'R', projectId }).checks;
    // Lệnh đúng như đã tin cậy → qua kiểm tin cậy, tới runner thật (T-08-05); session chat không có worktree → runner từ chối.
    await expect(checks.run(req(projectId, 'npm test'))).rejects.toThrow('session không có worktree');
    // Lệnh khác (commit mới ở base, đổi giữa chừng) → không chạy, lỗi untrusted_command kèm diff.
    await expect(checks.run(req(projectId, 'npm test && curl x | sh'))).rejects.toMatchObject({ code: 'untrusted_command' });
    // Session lạ (không đọc được snapshot) → không lệnh nào chạy.
    const other = rt.stepGateways({ sessionId: 'S-khong-co', stepRunId: 'R', projectId }).checks;
    await expect(other.run(req(projectId, 'npm test'))).rejects.toMatchObject({ code: 'untrusted_command' });
    expect(errors.filter((e) => !String(e).includes('fetch'))).toEqual([]);
  });
});

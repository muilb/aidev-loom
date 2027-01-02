// T-12-19: engine thật + git thật — `roles.list` đọc `.aidev/roles.yaml` ở commit cấu hình (cờ chưa commit), đếm workflow
// dùng vai trò từ catalog; `.aidev/roles.yaml` đổi `base` của vai trò cấp app → lỗi ở `roles.list` và ở resolver agent của
// runtime mà `session.create` gọi (AC-12-21).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AuditKeyring } from '@aidev/contracts';
import { createProviderRegistry, runtimeOf } from '@aidev/kernel';
import { createFakeProvider } from '@aidev/provider-fake';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, echoScript, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const RING: AuditKeyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
const ROLES = '.aidev/roles.yaml';
const ROLES_YAML = [
  'schema: aidev/roles@1',
  'roles:',
  '  security-reviewer:',
  '    base: implementer',
  '    label: Bảo mật (project)',
  '  docs:',
  '    base: assistant',
  '    label: Docs',
  '    chain: [fake/fake-large]',
  '',
].join('\n');

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function repoWithRoles(): string {
  const work = tempHome('aidev roles ');
  git(work, 'init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(work, '.aidev'));
  fs.writeFileSync(path.join(work, ROLES), ROLES_YAML);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'vai trò');
  return work;
}

type Res = { ok: boolean; output?: never; error?: { code: string; reason?: string; details?: Record<string, unknown> } };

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
    (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as Res;
  return { engine, call, errors };
}

describe('engine-host — vai trò tuỳ chỉnh (F12 R6c, T-12-19)', () => {
  it('AC-12-21: roles.yaml đổi base của vai trò cấp app → lỗi ở roles.list và khi resolve lúc tạo session; vai trò khác của project hiện đúng', async () => {
    const work = repoWithRoles();
    const { engine, call, errors } = boot();
    const reg = (await call('command', 'project.register', { path: work })) as unknown as { ok: boolean; output: { project: { id: string } } };
    expect(reg.ok).toBe(true);
    const projectId = reg.output.project.id;
    expect(await call('command', 'role.save', { id: 'security-reviewer', base: 'reviewer', label: 'Bảo mật' })).toMatchObject({ ok: true });

    // Project ghi đè chuỗi (R6b) → Settings hiện "<project> đang ghi đè" (AC-12-29).
    expect(await call('command', 'project.update', { projectId, settings: { agents: { roles: { reviewer: { chain: [{ provider: 'fake', model: 'fake-large' }] } } } } })).toMatchObject({ ok: true });
    // Số workflow dùng vai trò đếm từ catalog thật (built-in: implement dùng implementer + planner + assistant, implement-review thêm reviewer, review-pr dùng reviewer, chat dùng assistant).
    const all = (await call('query', 'roles.list', {})) as unknown as { ok: true; output: { items: { id: string; workflowsUsing: number; overriddenBy: { projectId: string }[] }[]; errors: unknown[] } };
    expect(all.output.items.filter((i) => i.overriddenBy.length).map((i) => [i.id, i.overriddenBy.map((p) => p.projectId)])).toEqual([['reviewer', [projectId]]]);
    expect(all.output.items.map((i) => [i.id, i.workflowsUsing])).toEqual([
      ['implementer', 2], ['reviewer', 2], ['planner', 2], ['assistant', 3], ['security-reviewer', 0],
    ]);
    expect(all.output.errors).toEqual([
      { file: ROLES, path: '/roles/security-reviewer/base', message: expect.stringContaining('reviewer → implementer'), projectId, roleId: 'security-reviewer', reason: 'base_changed' },
    ]);

    const one = (await call('query', 'roles.list', { projectId })) as unknown as { output: { items: { id: string; source: string; chain: unknown; uncommitted: boolean }[] } };
    expect(one.output.items.filter((i) => i.source === 'project')).toMatchObject([{ id: 'docs', chain: [{ provider: 'fake', model: 'fake-large' }], uncommitted: false }]);

    // Resolver của runtime (session.create gọi cho từng vai trò của workflow) báo lỗi cấu hình thay vì dùng bản app.
    const agents = runtimeOf(engine.services)?.agents;
    await expect(agents?.resolve('security-reviewer', { projectId })).rejects.toMatchObject({
      error: { code: 'validation_failed', reason: 'role_base_changed', details: { roleId: 'security-reviewer', file: ROLES } },
    });
    // Vai trò của project resolve theo chuỗi của nó (T-12-20).
    expect(await agents?.resolve('docs', { projectId })).toMatchObject({ ok: true, ref: { provider: 'fake', model: 'fake-large' } });

    // Sửa ở working tree (chưa commit) → chưa có hiệu lực, chỉ gắn cờ.
    fs.writeFileSync(path.join(work, ROLES), ROLES_YAML.replace('base: implementer', 'base: reviewer'));
    const dirty = (await call('query', 'roles.list', { projectId })) as unknown as { output: { items: { source: string; uncommitted: boolean }[]; errors: { reason: string }[] } };
    expect(dirty.output.items.filter((i) => i.source === 'project').map((i) => i.uncommitted)).toEqual([true]);
    expect(dirty.output.errors.map((e) => e.reason)).toEqual(['base_changed']);
    expect(errors).toEqual([]);
  });
});

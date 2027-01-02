// T-12-50 (AC-12-25, INV-21; 02 §7.3): tập lệnh cần tin cậy = lệnh ở commit cấu hình ∪ lệnh guard của bản nhóm. Mỗi ref
// một bộ file: `main` (commit cấu hình, base local khi chưa fetch được) và `origin/main` (bản nhóm).
import path from 'node:path';
import type { TrustCommand, Workflow } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { assertTrusted, type ConfigGitPort, createProjectGate, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const ROOT = path.resolve('D:/repos/web');
const LOCAL = 'refs/heads/main';
const TEAM = 'refs/remotes/origin/main';
const GUARDS = '.aidev/guards.yaml';
const CHECKS = { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'pnpm test', timeout: 60 } } } };
const guards = (...items: [string, string][]) => ({ [GUARDS]: { schema: 'aidev/guards@1', guards: items.map(([name, arg]) => ({ name, run: ['node', arg], timeout: 5 })) } });
const cmd = (name: string, arg: string): TrustCommand => ({ kind: 'guard.run', name, run: `node ${arg}`, file: GUARDS });
const UNIT: TrustCommand = { kind: 'check.run', name: 'unit', run: 'pnpm test', file: '.aidev/checks.yaml' };

async function setup(local: Record<string, unknown>, team: Record<string, unknown>, fetchOk = false) {
  env = kernelEnv();
  const refs = new Map<string, { sha: string; docs: Record<string, unknown> }>();
  let broken: boolean | 'once' = false;
  let cutFiles = false;
  const at = (ref: string) => refs.get(ref) ?? [...refs.values()].find((r) => r.sha === ref);
  const config: ConfigGitPort = {
    async read(_root, ref) {
      const r = at(ref);
      return r ? { configSha: r.sha, files: cutFiles ? [] : Object.keys(r.docs), configFiles: Object.keys(r.docs).map((p) => ({ path: p })), documents: Object.entries(r.docs).map(([p, data]) => ({ path: p, data })) } : null;
    },
    async readDoc(_root, ref, file) {
      if (broken && ref === TEAM) {
        if (broken === 'once') broken = false;
        throw new Error('git lỗi');
      }
      const r = at(ref);
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
    lastCommit: async (_root, sha) => ({ sha, author: sha.startsWith('a') ? 'Dev' : 'Mai' }),
    teamConfigDiffers: async () => true,
    uncommitted: async () => [],
  };
  const set = (ref: string, c: string, docs: Record<string, unknown>) => void refs.set(ref, { sha: c.repeat(40), docs });
  set(LOCAL, 'a', local);
  set(TEAM, 'b', team);
  const repo = fakeRepo();
  repo.add(ROOT);
  repo.fetchOk = fetchOk;
  registerProjectHandlers(env.router, { repo, config });
  const reg = await env.call('project.register', { path: ROOT });
  const projectId = reg.project.id;
  const info = () => env.call('project.trustInfo', { projectId });
  const gate = createProjectGate(env.services, { config, appVersion: '2.1.0' });
  const workflow = { schema: 'aidev/workflow@1', id: 'w', title: 'W', steps: [{ id: 's', uses: 'agent', with: { role: 'builder' } }] } as Workflow;
  return {
    refs, set, reg, projectId, info,
    breakGit: (on: boolean | 'once') => void (broken = on),
    /** `.aidev/` quá 500 file: danh sách `files` bị cắt, không còn tên file cấu hình. */
    cutFileList: () => void (cutFiles = true),
    trust: async () => {
      const { configSha, commandsHash } = await info();
      return env.call('project.trust', { projectId, configSha, commandsHash });
    },
    check: async () => (await gate.check({ projectId, entry: { workflow, source: 'built-in', hash: '' }, writes: false, pin: null }))?.error ?? null,
    state: async () => (await env.call('projects.list', {})).items[0]?.project.trust.state,
    required: () => env.events.filter((e) => e.type === 'trust_required'),
  };
}

describe('service-project — tin cậy lệnh guard của bản nhóm (T-12-50)', () => {
  it('AC-12-25, INV-21: register, trustInfo, trust và cổng dùng chung một tập: lệnh ở commit cấu hình ∪ guard chỉ có ở bản nhóm', async () => {
    const t = await setup({ ...CHECKS, ...guards(['rieng', 'r.js']) }, guards(['nhom', 'n.js']));
    expect(t.reg.trust).toMatchObject({ configSha: 'a'.repeat(40), commands: [UNIT, cmd('nhom', 'n.js'), cmd('rieng', 'r.js')] });
    expect(Object.keys(t.reg.trust).sort()).toEqual(['commands', 'commandsHash', 'configSha', 'files']);
    expect(await t.info()).toMatchObject({ commandsHash: t.reg.trust.commandsHash, commands: t.reg.trust.commands });
    await t.trust();
    expect(await t.check()).toBeNull();
    expect(() => assertTrusted(env.services, t.projectId)).not.toThrow();
    // Base local đuổi kịp bản nhóm (guard vào cả commit cấu hình): cùng lệnh, không phải tin cậy lại.
    t.set(LOCAL, 'c', { ...CHECKS, ...guards(['rieng', 'r.js'], ['nhom', 'n.js']) });
    expect(await t.check()).toBeNull();
    expect(t.required()).toEqual([]);
  });

  it('INV-21: guard trùng tên khác lệnh → tập lệnh có bản của nhóm (bản sẽ chạy), không có bản ở máy', async () => {
    const t = await setup(guards(['g', 'local.js']), guards(['g', 'team.js']));
    expect(t.reg.trust.commands).toEqual([cmd('g', 'team.js')]);
  });

  it('AC-12-25: diff hỏi tác giả ở đúng commit: guard của nhóm ở bản nhóm (thêm / đổi / bỏ), lệnh ở máy ở commit cấu hình', async () => {
    const t = await setup(CHECKS, guards(['doi', '1.js'], ['bo', 'b.js']));
    await t.trust();
    t.set(TEAM, 'd', guards(['doi', '2.js'], ['them', 't.js']));
    t.set(LOCAL, 'a', { '.aidev/checks.yaml': { schema: 'aidev/checks@1', checks: { unit: { run: 'pnpm t', timeout: 60 } } } });
    const { state, diff } = await t.info();
    const mai = { sha: 'd'.repeat(40), author: 'Mai' };
    expect(state).toBe('needs_retrust');
    expect(diff?.added).toEqual([{ ...cmd('them', 't.js'), lastCommit: mai }]);
    expect(diff?.removed).toEqual([{ ...cmd('bo', 'b.js'), lastCommit: mai }]);
    expect(diff?.changed).toEqual([
      { before: UNIT, after: { ...UNIT, run: 'pnpm t' }, lastCommit: { sha: 'a'.repeat(40), author: 'Dev' } },
      { before: cmd('doi', '1.js'), after: cmd('doi', '2.js'), lastCommit: mai },
    ]);
    expect(t.required()).toHaveLength(1);
  });

  it('AC-10-26, INV-21: đồng đội đổi `pr.create` trên origin → cần tin cậy lại, có lệnh cũ và mới; chưa tin cậy lại thì không tạo được session', async () => {
    const prYaml = (...create: string[]) => ({ '.aidev/project.yaml': { schema: 'aidev/project@1', pr: { create } } });
    const t = await setup(prYaml('glab', 'cu'), prYaml('glab', 'cu'), true);
    const prCmd = (run: string): TrustCommand => ({ kind: 'pr.create', name: 'pr.create', run, file: '.aidev/project.yaml' });
    expect((await t.info()).commands).toEqual([prCmd('glab cu')]);
    await t.trust();
    expect(await t.check()).toBeNull();
    t.set(TEAM, 'd', prYaml('glab', 'moi'));
    expect(await t.info()).toMatchObject({ state: 'needs_retrust', diff: { added: [], removed: [], changed: [{ before: prCmd('glab cu'), after: prCmd('glab moi'), lastCommit: { author: 'Mai' } }] } });
    expect(await t.check()).toMatchObject({ code: 'trust_required' });
  });

  it('INV-21: không đọc được bản nhóm (git lỗi / file hỏng) → chưa tin cậy ở mọi chỗ, không event; đọc lại được, lệnh như cũ → đã tin cậy', async () => {
    const t = await setup(CHECKS, guards(['nhom', 'n.js']));
    await t.trust();
    const { configSha, commandsHash } = await t.info();
    const breaks = [
      () => t.breakGit(true),
      () => t.set(TEAM, 'e', { [GUARDS]: undefined }),
      () => t.set(TEAM, 'e', { [GUARDS]: null }),
      () => t.set(TEAM, 'e', { [GUARDS]: [] }),
    ];
    for (const b of breaks) {
      b();
      const denied = { code: 'conflict', reason: 'team_config_invalid' };
      expect(await env.callError('project.trustInfo', { projectId: t.projectId })).toMatchObject(denied);
      expect(await env.callError('project.trust', { projectId: t.projectId, configSha, commandsHash })).toMatchObject(denied);
      expect(await t.state()).toBe('needs_retrust');
      expect(() => assertTrusted(env.services, t.projectId)).toThrow();
      if (b !== breaks[0]) expect(await t.check()).toMatchObject({ code: 'validation_failed', reason: 'constraints_invalid' });
      t.breakGit(false);
      t.set(TEAM, 'b', guards(['nhom', 'n.js']));
      expect(await t.info()).toMatchObject({ state: 'trusted', commandsHash });
    }
    expect(t.required()).toEqual([]);
  });

  it('INV-21: git lỗi đúng lần đọc tập lệnh, các lần đọc sau được → cổng vẫn chặn (trust_required)', async () => {
    const t = await setup(CHECKS, guards(['nhom', 'n.js']));
    await t.trust();
    t.breakGit('once');
    expect(await t.check()).toMatchObject({ code: 'trust_required' });
    expect(await t.check()).toBeNull();
  });

  it('INV-21: đã fetch mà origin/<base> mất → team_ref_missing, chưa tin cậy lần nào thì không tin cậy được; guards.yaml hỏng ngay ở commit cấu hình = bản nhóm cũng vậy', async () => {
    const t = await setup(CHECKS, { ...CHECKS, ...guards(['nhom', 'n.js']) }, true);
    const { configSha, commandsHash } = t.reg.trust;
    t.refs.delete(TEAM);
    expect(await env.callError('project.trust', { projectId: t.projectId, configSha, commandsHash })).toMatchObject({ code: 'conflict', reason: 'team_ref_missing' });
    expect(await t.state()).toBe('untrusted');
    t.set(TEAM, 'b', { ...CHECKS, [GUARDS]: undefined });
    expect(await env.callError('project.trustInfo', { projectId: t.projectId })).toMatchObject({ reason: 'team_config_invalid' });
    t.cutFileList();
    expect(await env.callError('project.trustInfo', { projectId: t.projectId })).toMatchObject({ reason: 'team_config_invalid' });
  });
});

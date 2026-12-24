import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS, ProjectUpdateInputSchema, type ProjectSettingsV2, zodFieldErrors } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerProjectHandlers } from '../src/index.ts';
import { parseProjectSettings, projectSettingKey, settingsChangeEvents } from '../src/settings.ts';
import { fakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const OPUS = { chain: [{ provider: 'claude', model: 'opus' }] };

async function setup() {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(A);
  registerProjectHandlers(env.router, { repo });
  return (await env.call('project.register', { path: A })).project;
}

const storedJson = (id: string) =>
  env.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(id)?.s ?? '';
const listed = async () => (await env.call('projects.list', {})).items[0]?.project.settings;

describe('service-project — cấu hình project Phase 2 (T-12-14)', () => {
  it('merge-patch lưu vào settings_json, đọc lại qua projects.list; khoá thường → settings_changed {keys}', async () => {
    const a = await setup();
    const n = env.events.length;
    const out = await env.call('project.update', {
      projectId: a.id,
      settings: {
        namespace: 'le-ba-mui',
        sparse: ['apps/web', 'packages/ui'],
        readAllow: ['D:\\shared\\specs'],
        workflowSuggest: true,
        agents: { roles: { reviewer: { ...OPUS, diversity: 'provider' } } },
      },
    });
    const want: ProjectSettingsV2 = {
      ...DEFAULT_PROJECT_SETTINGS,
      namespace: 'le-ba-mui',
      sparse: ['apps/web', 'packages/ui'],
      readAllow: ['D:\\shared\\specs'],
      workflowSuggest: true,
      agents: { roles: { reviewer: { chain: [{ provider: 'claude', model: 'opus' }], diversity: 'provider' } } },
    };
    expect(out.project.settings).toEqual(want);
    expect(await listed()).toEqual(want);
    expect(JSON.parse(storedJson(a.id)).settings).toEqual(want);
    expect(env.events.slice(n).map((e) => [e.type, e.payload])).toEqual([
      ['settings_changed', {
        keys: ['namespace', 'sparse', 'readAllow', 'workflowSuggest', 'agents.roles.reviewer'].map((k) => projectSettingKey(a.id, k)),
      }],
    ]);
  });

  it('F12 R15, R16, R19: readScope / allowUnscopedProviders / decisions → settings_changed ghi giá trị cũ / mới, cùng project_updated', async () => {
    const a = await setup();
    const n = env.events.length;
    await env.call('project.update', {
      projectId: a.id,
      name: 'Cửa hàng',
      settings: { readScope: 'unrestricted', allowUnscopedProviders: true, decisions: { mode: 'on' } },
    });
    expect(env.events.slice(n).map((e) => [e.type, e.payload])).toEqual([
      ['project_updated', { projectId: a.id, changes: { name: { before: 'web-shop', after: 'Cửa hàng' } } }],
      ['settings_changed', { projectId: a.id, key: 'project.readScope', before: null, after: 'unrestricted' }],
      ['settings_changed', { projectId: a.id, key: 'project.allowUnscopedProviders', before: false, after: true }],
      ['settings_changed', { projectId: a.id, key: 'project.decisions', before: { mode: 'off', shadow: false }, after: { mode: 'on', shadow: false } }],
    ]);
    const m = env.events.length;
    // `null` = về theo app; vai trò `null` = bỏ ghi đè.
    await env.call('project.update', { projectId: a.id, settings: { agents: { roles: { reviewer: OPUS } } } });
    await env.call('project.update', { projectId: a.id, settings: { readScope: null, agents: { roles: { reviewer: null } } } });
    expect(await listed()).toMatchObject({ readScope: null, agents: { roles: {} }, allowUnscopedProviders: true });
    expect(env.events.slice(m).map((e) => e.payload)).toEqual([
      { keys: [projectSettingKey(a.id, 'agents.roles.reviewer')] },
      { projectId: a.id, key: 'project.readScope', before: 'unrestricted', after: null },
      { keys: [projectSettingKey(a.id, 'agents.roles.reviewer')] },
    ]);
  });

  it('patch không đổi giá trị nào → không ghi event; agents / decisions null → mặc định', async () => {
    const a = await setup();
    await env.call('project.update', { projectId: a.id, settings: { workflowSuggest: true, decisions: { shadow: true } } });
    const n = env.events.length;
    await env.call('project.update', { projectId: a.id, settings: { workflowSuggest: true, decisions: { shadow: true }, agents: { roles: {} } } });
    expect(env.events).toHaveLength(n);
    await env.call('project.update', { projectId: a.id, settings: { decisions: null, workflowSuggest: null } });
    expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('F12 R3b: settings.memory lưu / đọc lại, settings_changed {keys} có khoá memory; bản cũ không có memory hay memory sai → {}', async () => {
    const a = await setup();
    const n = env.events.length;
    await env.call('project.update', { projectId: a.id, settings: { memory: { enabled: false, level: 'lean' } } });
    expect((await listed())?.memory).toEqual({ enabled: false, level: 'lean' });
    await env.call('project.update', { projectId: a.id, settings: { memory: { level: null, holdout: 20 } } });
    expect((await listed())?.memory).toEqual({ enabled: false, holdout: 20 });
    expect(env.events.slice(n).map((e) => e.payload)).toEqual([
      { keys: [projectSettingKey(a.id, 'memory')] },
      { keys: [projectSettingKey(a.id, 'memory')] },
    ]);
    const err = await env.callError('project.update', { projectId: a.id, settings: { memory: { holdout: 200 } } });
    expect(err.code).toBe('invalid_input');
    const meta = JSON.parse(storedJson(a.id));
    delete meta.settings.memory;
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), a.id);
    expect((await listed())?.memory).toEqual({});
    meta.settings.memory = { level: 'huge', enabled: false };
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), a.id);
    expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('AC-12-32 (engine): namespace sai (dấu, khoảng trắng, /, > 20 ký tự) → invalid_input tại settings.namespace, không lưu', async () => {
    const a = await setup();
    const n = env.events.length;
    for (const bad of ['Lê Bá Mùi', 'le ba mui', 'le/ba', 'a'.repeat(21), '-le', 'Le']) {
      const input = { projectId: a.id, settings: { namespace: bad } };
      const parsed = ProjectUpdateInputSchema.safeParse(input);
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(Object.keys(zodFieldErrors(parsed.error))).toEqual(['settings.namespace']);
      expect((await env.callError('project.update', input)).code).toBe('invalid_input');
    }
    expect(env.events).toHaveLength(n);
    expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
    await env.call('project.update', { projectId: a.id, settings: { namespace: 'a'.repeat(20) } });
    expect((await listed())?.namespace).toBe('a'.repeat(20));
  });

  it('readAllow phải là đường dẫn tuyệt đối; sparse không có ..', async () => {
    const a = await setup();
    expect((await env.callError('project.update', { projectId: a.id, settings: { readAllow: ['specs'] } })).code).toBe('invalid_input');
    expect((await env.callError('project.update', { projectId: a.id, settings: { sparse: ['../x'] } })).code).toBe('invalid_input');
    expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('đọc settings_json: bản Phase 1 không có settings → mặc định; khoá sai → riêng khoá đó về mặc định', async () => {
    const a = await setup();
    const meta = JSON.parse(storedJson(a.id));
    meta.settings = { namespace: 'Sai Dấu', readScope: 'worktree', workflowSuggest: 'yes', unknownKey: 1 };
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), a.id);
    expect(await listed()).toEqual({ ...DEFAULT_PROJECT_SETTINGS, readScope: 'worktree' });
    delete meta.settings;
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(JSON.stringify(meta), a.id);
    expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
    for (const junk of ['null', '[]', '7']) {
      env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(junk, a.id);
      expect(await listed()).toEqual(DEFAULT_PROJECT_SETTINGS);
    }
    expect(parseProjectSettings('rác')).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect(parseProjectSettings(null)).not.toBe(DEFAULT_PROJECT_SETTINGS);
  });

  it('gỡ rồi đăng ký lại → cùng id, cấu hình về mặc định (không khôi phục ghi đè bảo mật cũ)', async () => {
    const a = await setup();
    await env.call('project.update', { projectId: a.id, settings: { readScope: 'unrestricted', namespace: 'mui' } });
    await env.call('project.remove', { projectId: a.id });
    const again = (await env.call('project.register', { path: A })).project;
    expect(again.id).toBe(a.id);
    expect(again.settings).toEqual(DEFAULT_PROJECT_SETTINGS);
  });

  it('nhiều vai trò cùng đổi → {keys} chia lô ≤ 50 khoá mỗi event', () => {
    const roles: Record<string, typeof OPUS> = {};
    for (let i = 0; i < 60; i++) roles[`role-${String(i).padStart(2, '0')}`] = OPUS;
    const after = { ...DEFAULT_PROJECT_SETTINGS, agents: { roles } } as ProjectSettingsV2;
    const evs = settingsChangeEvents('P', DEFAULT_PROJECT_SETTINGS, after);
    expect(evs.map((e) => (e.payload as { keys: string[] }).keys.length)).toEqual([50, 10]);
    expect(settingsChangeEvents('P', after, structuredClone(after))).toEqual([]);
  });
});

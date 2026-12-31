import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { registerProjectHandlers } from '../src/index.ts';
import { fakeRepo, type FakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
let repo: FakeRepo;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const B = path.resolve('D:/repos/api server');
const MISSING = '01JF0000000000000000000000';

function init(withRepo: boolean) {
  env = kernelEnv();
  repo = fakeRepo();
  repo.add(A);
  repo.add(B, { identity: null });
  registerProjectHandlers(env.router, withRepo ? { repo } : {});
}

/** Môi trường có cổng git và project A đã đăng ký. */
async function setup() {
  init(true);
  return (await env.call('project.register', { path: A })).project;
}

function addSession(id: string, seq: number, projectId: string, state: string, archived = 0) {
  env.db.prepare('INSERT OR IGNORE INTO workflow_snapshots (hash, workflow_json, created_at) VALUES (?, ?, ?)').run('h', '{}', 1);
  env.db
    .prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, archived, created_at, updated_at)
      VALUES (?, ?, ?, 'h', 't', '{}', ?, ?, 1, 1)`)
    .run(id, seq, projectId, state, archived);
}

describe('service-project — projects.list (F12 R22)', () => {
  it('liệt kê project còn trong app kèm số session đang chạy / chờ người (bỏ session lưu trữ)', async () => {
    const a = await setup();
    const b = (await env.call('project.register', { path: B })).project;
    addSession('01JF0000000000000000000001', 1, a.id, 'running');
    addSession('01JF0000000000000000000002', 2, a.id, 'running');
    addSession('01JF0000000000000000000003', 3, a.id, 'waiting');
    addSession('01JF0000000000000000000004', 4, a.id, 'running', 1);
    addSession('01JF0000000000000000000005', 5, b.id, 'succeeded');
    const { items } = await env.call('projects.list', {});
    expect(items.map((i) => [i.project.name, i.running, i.waiting])).toEqual([['web-shop', 2, 1], ['api server', 0, 0]]);
    expect(items[1]?.project.health.identityMissing).toBe(true);
  });
});

describe('service-project — project.update / project.remove (F12 R3, R4)', () => {
  it('đổi tên + branch base → event project_updated ghi cũ / mới; không đổi gì → không ghi event', async () => {
    const a = await setup();
    const out = await env.call('project.update', { projectId: a.id, name: 'Cửa hàng', baseBranch: 'develop' });
    expect(out.project).toMatchObject({ name: 'Cửa hàng', baseBranch: 'develop' });
    expect(env.events.at(-1)).toMatchObject({
      type: 'project_updated',
      payload: { projectId: a.id, changes: { name: { before: 'web-shop', after: 'Cửa hàng' }, baseBranch: { before: 'main', after: 'develop' } } },
    });
    const n = env.events.length;
    await env.call('project.update', { projectId: a.id, name: 'Cửa hàng' });
    expect(env.events).toHaveLength(n);
    expect((await env.callError('project.update', { projectId: MISSING, name: 'x' })).code).toBe('not_found');
  });

  it('INV-12: khoá trong đường dẫn, tên, branch base bị che ở mọi event của project; dữ liệu project giữ nguyên', async () => {
    init(true);
    // Khoá giả dựng lúc chạy để secret-scan không báo nhầm.
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const dir = path.resolve(`D:/repos/${key}`);
    repo.add(dir);
    const { project } = await env.call('project.register', { path: dir });
    const out = await env.call('project.update', { projectId: project.id, name: `x ${key}`, baseBranch: `thu/${key}` });
    expect(out.project).toMatchObject({ path: dir, name: `x ${key}`, baseBranch: `thu/${key}` });
    await env.call('project.remove', { projectId: project.id });
    const own = env.events.filter((e) => e.type.startsWith('project_'));
    expect(own.map((e) => e.type)).toEqual(['project_registered', 'project_updated', 'project_removed']);
    for (const e of own) {
      expect(JSON.stringify(e.payload)).toContain('[REDACTED]');
      expect(JSON.stringify(e.payload)).not.toContain(key);
    }
  });

  it('T-12-45: project mới có settings mặc định; T-12-14: project.update kèm settings lưu được', async () => {
    const a = await setup();
    expect(a.settings).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect(a.health.teamConfigDiffers).toBe(false);
    const out = await env.call('project.update', { projectId: a.id, name: 'x', settings: { workflowSuggest: true } });
    expect(out.project).toMatchObject({ name: 'x', settings: { workflowSuggest: true } });
    const { items } = await env.call('projects.list', {});
    expect(items[0]?.project.settings.workflowSuggest).toBe(true);
  });

  it('gỡ project: không còn trong danh sách, session cũ vẫn giữ project_id; đăng ký lại → cùng id', async () => {
    const a = await setup();
    addSession('01JF0000000000000000000001', 1, a.id, 'succeeded');
    expect(await env.call('project.remove', { projectId: a.id })).toEqual({ ok: true });
    expect(env.events.at(-1)).toMatchObject({ type: 'project_removed', payload: { projectId: a.id } });
    expect((await env.call('projects.list', {})).items).toEqual([]);
    expect((await env.callError('project.remove', { projectId: a.id })).code).toBe('not_found');
    expect(env.db.prepare('SELECT project_id AS p FROM sessions').get<{ p: string }>()?.p).toBe(a.id);
    const again = await env.call('project.register', { path: A });
    expect(again.project.id).toBe(a.id);
  });
});

describe('service-project — projects.health (F12 R22, F01 R3b)', () => {
  it('AC-12-30 (engine): badge thiếu danh tính đọc lại từ git; lọc theo projectId; project lạ → not_found', async () => {
    const a = await setup();
    const b = (await env.call('project.register', { path: B })).project;
    let h = await env.call('projects.health', {});
    expect(h.items).toEqual([
      { projectId: a.id, health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false }, trust: { state: 'untrusted' } },
      { projectId: b.id, health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: true, teamConfigDiffers: false }, trust: { state: 'untrusted' } },
    ]);
    repo.add(B, { identity: { name: 'Mùi', email: 'm@example.invalid' } });
    h = await env.call('projects.health', { projectId: b.id });
    expect(h.items).toEqual([{ projectId: b.id, health: expect.objectContaining({ identityMissing: false }), trust: { state: 'untrusted' } }]);
    expect((await env.call('projects.list', {})).items[1]?.project.identity).toEqual({ name: 'Mùi', email: 'm@example.invalid' });
    expect((await env.callError('projects.health', { projectId: MISSING })).code).toBe('not_found');
  });

  it('không có cổng git → list / health vẫn chạy bằng dữ liệu đã lưu', async () => {
    init(false);
    expect((await env.call('projects.list', {})).items).toEqual([]);
    expect((await env.call('projects.health', {})).items).toEqual([]);
  });
});

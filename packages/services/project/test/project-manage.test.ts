import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROJECT_SETTINGS } from '@aidev/contracts';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { createProjectService, registerProjectHandlers } from '../src/index.ts';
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
/** Quá 2 048 ký tự: git vẫn dùng được, API thì không. */
const LONG_URL = `https://example.com/${'x'.repeat(2_048)}`;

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

  /** Sửa thẳng dữ liệu đã lưu của project A, như bản app cũ hoặc tay người để lại. */
  const damage = (id: string, sql: string, value: string | number) => env.db.prepare(`UPDATE projects SET ${sql} WHERE id = ?`).run(value, id);
  const meta = (id: string, over: object) => {
    const { s } = env.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(id) as { s: string };
    damage(id, 'settings_json = ?', JSON.stringify({ ...(JSON.parse(s) as object), ...over }));
  };

  it.each([
    ['tên branch quá 255 ký tự', { baseBranch: 'x'.repeat(256) }, { baseBranch: null }],
    ['tên người dùng git quá 200 ký tự', { identity: { name: 'x'.repeat(201), email: 'a@example.invalid' } }, { identity: { name: 'x'.repeat(200), email: 'a@example.invalid' } }],
    ['địa chỉ remote quá 2 048 ký tự', { remote: LONG_URL }, { remote: LONG_URL.slice(0, 2_048) }],
    ['sai kiểu', { baseBranch: 7, remote: {}, identity: 'x', lastFetchAt: 'hôm qua', suggestedBase: 'x'.repeat(256), configHealth: { requiresUpdate: 'có' } }, { baseBranch: null, remote: null, identity: null, lastFetchAt: null }],
  ])('dữ liệu đã lưu có %s → chỉ sửa giá trị đó ở bản trả ra, cả hai project vẫn hiện, vẫn sửa được', async (_n, bad, shown) => {
    const a = await setup();
    await env.call('project.register', { path: B });
    meta(a.id, bad);
    const { items } = await env.call('projects.list', {});
    expect(items.map((i) => i.project.name)).toEqual(['web-shop', 'api server']);
    const { health, trust: _trust, ...rest } = a;
    expect(items[0]?.project).toMatchObject({ ...rest, ...shown });
    expect(health.requiresUpdate).toBe(false);
    expect((await env.call('projects.health', {})).items).toHaveLength(2);
    expect((await env.call('project.update', { projectId: a.id, baseBranch: 'dev' })).project.baseBranch).toBe('dev');
  });

  it.each([
    ['tên quá 200 ký tự', 'name = ?', 'x'.repeat(300), ['x'.repeat(200), 'api server']],
    ['tên trống', 'name = ?', ' ', ['ID', 'api server']],
    ['lúc thêm sai kiểu', 'created_at = ?', 'hôm qua', ['api server', 'web-shop']],
    ['phần còn lại không phải JSON', 'settings_json = ?', '{', ['web-shop', 'api server']],
    ['id sai khuôn', 'id = ?', 'x', ['api server']],
    ['đường dẫn trống', 'path = ?', '', ['api server']],
  ])('một project hỏng (%s) không làm mất cả danh sách', async (_n, sql, value, names) => {
    const a = await setup();
    await env.call('project.register', { path: B });
    damage(a.id, sql, value);
    expect((await env.call('projects.list', {})).items.map((i) => i.project.name)).toEqual(names.map((n) => (n === 'ID' ? a.id : n)));
    expect((await env.call('projects.health', {})).items).toHaveLength(names.length);
  });

  /** Mọi giá trị đang lưu, để so trước và sau. */
  const saved = (id: string) => JSON.parse(env.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(id)?.s ?? '{}') as Record<string, unknown>;

  it.each(['hỏng', ''])('thêm lại thư mục của project bị ẩn vì `id` là "%s" → từ chối với lý do riêng, không báo đã có trong app; dữ liệu cũ giữ nguyên, kể cả khi project đã gỡ', async (bad) => {
    const a = await setup();
    const rows = () => env.db.prepare('SELECT * FROM projects').all();
    const removed = JSON.stringify({ ...saved(a.id), removedAt: 1 });
    damage(a.id, 'id = ?', bad);
    const refused = { error: { code: 'conflict', reason: 'saved_project_invalid' } };
    const before = rows();
    await expect(env.call('project.register', { path: A })).rejects.toMatchObject(refused);
    expect([rows(), (await env.call('projects.list', {})).items]).toEqual([before, []]);
    env.db.prepare('UPDATE projects SET settings_json = ?').run(removed);
    await expect(env.call('project.register', { path: A })).rejects.toMatchObject(refused);
  });

  it('đường dẫn đã lưu bị hỏng → không khớp thư mục nào: thêm thư mục khác vẫn được, thêm lại thư mục cũ thành project mới', async () => {
    const a = await setup();
    damage(a.id, 'path = ?', '');
    const cwd = path.resolve('.');
    repo.add(cwd);
    expect((await env.call('project.register', { path: cwd })).project.id).not.toBe(a.id);
    expect((await env.call('project.register', { path: A })).project.id).not.toBe(a.id);
    expect((await env.call('projects.list', {})).items).toHaveLength(2);
  });

  it('có project bị ẩn → mỗi lần mở app ghi đúng một dòng nhật ký, không kèm giá trị hỏng; không có thì không ghi', async () => {
    const a = await setup();
    await env.call('project.register', { path: B });
    const errors: unknown[] = [];
    const reopen = () => registerProjectHandlers({ services: env.services, handle: () => undefined } as never, { repo, onError: (e) => errors.push(e) });
    reopen();
    expect(errors).toEqual([]);
    damage(a.id, 'path = ?', '');
    damage((await env.call('projects.list', {})).items[0]?.project.id ?? '', 'id = ?', 'giá-trị-hỏng');
    reopen();
    await env.call('projects.list', {});
    expect(errors.map(String)).toEqual(['Error: 2 project không hiện vì id hoặc đường dẫn đã lưu không hợp lệ']);
  });

  it('phần khác của app đọc project thì thấy tên gốc, không phải tên đã cắt', async () => {
    const a = await setup();
    damage(a.id, 'name = ?', 'x'.repeat(300));
    const svc = createProjectService(env.services);
    expect([svc.get(a.id)?.name.length, svc.require(a.id).name.length]).toEqual([300, 200]);
  });

  it('remote, branch base quá dài: dữ liệu đã lưu giữ nguyên khi xem danh sách, đọc sức khoẻ và lưu lại vì lý do khác; vẫn fetch được', async () => {
    const a = await setup();
    const bad = { remote: LONG_URL, baseBranch: 'x'.repeat(256) };
    meta(a.id, bad);
    await env.call('projects.list', {});
    await env.call('projects.health', {});
    await env.call('project.update', { projectId: a.id, name: 'tên mới' });
    expect(saved(a.id)).toMatchObject(bad);
    const before = repo.fetches.length;
    await env.call('project.fetch', { projectId: a.id });
    expect(repo.fetches.slice(before)).toEqual([{ root: A, branch: bad.baseBranch }]);
    expect(saved(a.id)).toMatchObject(bad);
  });

  it('thêm project có remote, danh tính hay tên thư mục quá dài → không báo "không có remote", vẫn fetch; màn hình thấy bản cắt ngắn', async () => {
    init(true);
    const dir = path.resolve(`D:/repos/${'t'.repeat(230)}`);
    repo.add(dir, { remote: LONG_URL, remoteDefaultBranch: 'main', identity: { name: 'x'.repeat(201), email: 'a@example.invalid' } });
    const out = await env.call('project.register', { path: dir });
    expect(out.warnings).toEqual([]);
    expect(out.project).toMatchObject({ name: 't'.repeat(200), remote: LONG_URL.slice(0, 2_048), identity: { name: 'x'.repeat(200) } });
    expect(saved(out.project.id)).toMatchObject({ remote: LONG_URL });
    expect(repo.fetches).toHaveLength(1);
    expect((await env.call('project.fetch', { projectId: out.project.id })).project.id).toBe(out.project.id);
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

  it('địa chỉ remote đã lưu được đưa về dạng gọn lúc đọc, lần lưu kế tiếp ghi dạng đó (INV-12)', async () => {
    const a = await setup();
    const saved = () => env.db.prepare('SELECT settings_json AS s FROM projects WHERE id = ?').get<{ s: string }>(a.id)?.s ?? '';
    const old = JSON.stringify({ ...(JSON.parse(saved()) as object), remote: 'https://an:p@ss/w0rd@example.com/r.git?token=t0k' });
    env.db.prepare('UPDATE projects SET settings_json = ? WHERE id = ?').run(old, a.id);
    expect((await env.call('projects.list', {})).items[0]?.project.remote).toBe('https://example.com/r.git');
    await env.call('project.update', { projectId: a.id, name: 'tên mới' });
    expect(JSON.parse(saved())).toMatchObject({ remote: 'https://example.com/r.git' });
    expect(saved()).not.toMatch(/ss\/w0rd|t0k/);
  });
});

import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import type { ConfigDoc, ConfigGitPort } from '@aidev/service-config';
import { createProjectStore, registerProjectHandlers } from '../src/index.ts';
import { fakeRepo, type FakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const A = path.resolve('D:/repos/web-shop');
const B = path.resolve('D:/repos/api');

/** Fixture đặt theo tên ngắn (`origin/main`, `main`); code phải hỏi ref đầy đủ (`refs/remotes/origin/main`, `refs/heads/main`).
 * Hỏi tên ngắn (bị branch / tag local cùng tên che, review #252) → khoá không bao giờ khớp. */
const keyOf = (ref: string): string =>
  ref === 'HEAD' ? ref : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** `.aidev/project.yaml` theo repo + ref; không khai → commit có nhưng không có file. */
function fakeConfig() {
  const docs = new Map<string, { sha: string; data: unknown }>();
  const state = { treeDiffers: false };
  const port: ConfigGitPort = {
    teamConfigDiffers: async () => state.treeDiffers,
    uncommitted: async () => [],
    read: async () => null,
    lastCommit: async () => null,
    async readDoc(root, ref, file): Promise<ConfigDoc | null> {
      const d = docs.get(`${root}|${keyOf(ref)}|${file}`);
      return d ? { sha: d.sha, present: true, data: d.data } : { sha: 'f'.repeat(40), present: false };
    },
  };
  return { port, state, set: (root: string, ref: string, sha: string, data: unknown, file = '.aidev/project.yaml') => docs.set(`${root}|${ref}|${file}`, { sha, data }) };
}

function setup(appVersion: string | undefined): { repo: FakeRepo; cfg: ReturnType<typeof fakeConfig> } {
  env = kernelEnv();
  const repo = fakeRepo();
  repo.add(A);
  repo.add(B);
  const cfg = fakeConfig();
  registerProjectHandlers(env.router, { repo, config: cfg.port, appVersion });
  return { repo, cfg };
}

describe('service-project — projects.health Phase 2 (F12 R22; T-12-44)', () => {
  it('AC-12-27 (engine): requires ">=99.0" → requiresUpdate chỉ ở project đó, lưu lại để projects.list thấy cùng giá trị', async () => {
    const { cfg } = setup('2.1.0');
    const a = (await env.call('project.register', { path: A })).project;
    const b = (await env.call('project.register', { path: B })).project;
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@1', requires: '>=99.0' });
    const { items } = await env.call('projects.health', {});
    expect(items.map((i) => [i.projectId, i.health.requiresUpdate])).toEqual([[a.id, true], [b.id, false]]);
    const listed = await env.call('projects.list', {});
    expect(listed.items.find((i) => i.project.id === a.id)?.project.health.requiresUpdate).toBe(true);

    cfg.set(A, 'origin/main', 'b'.repeat(40), { schema: 'aidev/project@1', requires: '>=2.1' });
    expect((await env.call('projects.health', { projectId: a.id })).items[0]?.health.requiresUpdate).toBe(false);
  });

  it('không biết phiên bản app → requires có khai coi là không thoả; major lạ cũng là cần cập nhật', async () => {
    const { cfg } = setup(undefined);
    const a = (await env.call('project.register', { path: A })).project;
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@1', requires: '>=1' });
    expect((await env.call('projects.health', { projectId: a.id })).items[0]?.health.requiresUpdate).toBe(true);
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@3' });
    expect((await env.call('projects.health', { projectId: a.id })).items[0]?.health.requiresUpdate).toBe(true);
  });

  it('chưa fetch được base: teamConfigDiffers khi .aidev/ ở branch base local khác bản nhóm (badge ⓘ)', async () => {
    const { repo, cfg } = setup('2.1.0');
    repo.fetchOk = false;
    cfg.state.treeDiffers = true;
    const a = (await env.call('project.register', { path: A })).project;
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@1', restrict: { decisions: 'deny' } });
    cfg.set(A, 'main', 'b'.repeat(40), { schema: 'aidev/project@1' });
    const h = (await env.call('projects.health', { projectId: a.id })).items[0]?.health;
    expect(h).toMatchObject({ teamConfigDiffers: true, fetchStale: true, requiresUpdate: false });
  });

  it('fetchStale (F10 R1c): đăng ký mà fetch lỗi → base có thể cũ; fetch lại được → hết; fetch lại lỗi → có lại', async () => {
    const { repo } = setup('2.1.0');
    repo.fetchOk = false;
    const a = (await env.call('project.register', { path: A })).project;
    expect(a.health.fetchStale).toBe(true);
    repo.fetchOk = true;
    expect((await env.call('project.fetch', { projectId: a.id })).project.health.fetchStale).toBe(false);
    repo.fetchOk = false;
    await expect(env.call('project.fetch', { projectId: a.id })).rejects.toMatchObject({ error: { reason: 'fetch_failed' } });
    expect((await env.call('projects.health', { projectId: a.id })).items[0]?.health.fetchStale).toBe(true);
  });

  it('không có remote → không có badge base cũ', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(A, { remote: null, remoteDefaultBranch: null });
    registerProjectHandlers(env.router, { repo });
    expect((await env.call('project.register', { path: A })).project.health.fetchStale).toBe(false);
  });

  it('T-07-30: thêm remote sau khi đăng ký → projects.health nhận ra và báo base có thể cũ; Fetch lại được thì hết', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(A, { remote: null, remoteDefaultBranch: null });
    registerProjectHandlers(env.router, { repo });
    const { id } = (await env.call('project.register', { path: A })).project;
    expect(await env.callError('project.fetch', { projectId: id })).toMatchObject({ reason: 'no_remote' });
    repo.add(A, {});
    expect((await env.call('projects.health', { projectId: id })).items[0]?.health.fetchStale).toBe(true);
    expect((await env.call('project.fetch', { projectId: id })).project).toMatchObject({ remote: 'https://example.com/r.git', health: { fetchStale: false } });
  });

  it('F10 R5: lúc thêm project ghi nhận nơi lấy về và nơi đẩy lên thật của origin, không có đăng nhập', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(A, { origin: { fetch: ['https://mirror.example.com/r.git'], push: ['https://dev:matkhau@example.com/me/r.git'] } });
    registerProjectHandlers(env.router, { repo });
    const { id } = (await env.call('project.register', { path: A })).project;
    expect(createProjectStore(env.services.db).get(id)?.meta.origin).toEqual({ fetch: ['https://mirror.example.com/r.git'], push: ['https://example.com/me/r.git'] });
  });

  it('F10 R5: project thêm trước khi app ghi nhận → mọi địa chỉ là repo chính thì ghi luôn; có địa chỉ khác thì không ghi, hỏi một lần', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(A, { origin: null });
    registerProjectHandlers(env.router, { repo });
    const { id } = (await env.call('project.register', { path: A })).project;
    const store = createProjectStore(env.services.db);
    expect(store.get(id)?.meta.origin).toBeNull();
    const same = { fetch: ['https://example.com/r.git'], push: ['git@example.com:r.git'] };
    repo.add(A, { origin: same });
    expect((await env.call('projects.health', { projectId: id })).items[0]?.originToConfirm).toBeUndefined();
    expect(store.get(id)?.meta).toMatchObject({ origin: same, originToConfirm: null });

    store.patch(id, () => ({ origin: null }));
    const fork = { fetch: ['https://example.com/r.git'], push: ['https://example.com/me/r.git'] };
    repo.add(A, { origin: fork });
    const ask = { kept: { fetch: ['https://example.com/r.git'], push: ['https://example.com/r.git'] }, now: fork };
    expect((await env.call('projects.health', { projectId: id })).items[0]?.originToConfirm).toEqual(ask);
    expect(store.get(id)?.meta).toMatchObject({ origin: null, originToConfirm: fork });
    expect((await env.call('projects.list', {})).items[0]?.project).toMatchObject({ originToConfirm: ask });
  });

  it('F10 R5: xác nhận đúng địa chỉ đã hiện → ghi làm mốc, hết hỏi, có event; origin vừa đổi nữa → conflict, không ghi gì; repo chuyển địa chỉ cũng dùng cách này', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    const first = { fetch: ['https://example.com/r.git'], push: ['https://example.com/r.git'] };
    repo.add(A, { origin: first });
    registerProjectHandlers(env.router, { repo });
    const { id } = (await env.call('project.register', { path: A })).project;
    const moved = { fetch: ['https://new.example.com/team/r.git'], push: ['https://new.example.com/team/r.git'] };
    repo.add(A, { origin: moved });
    expect((await env.call('projects.health', { projectId: id })).items[0]?.originToConfirm).toEqual({ kept: first, now: moved });
    const store = createProjectStore(env.services.db);
    expect(await env.callError('project.confirmOrigin', { projectId: id, ...first })).toMatchObject({ code: 'conflict', reason: 'origin_changed' });
    expect(store.get(id)?.meta.origin).toEqual(first);
    const out = await env.call('project.confirmOrigin', { projectId: id, ...moved });
    expect(out.project.originToConfirm).toBeUndefined();
    expect(store.get(id)?.meta).toMatchObject({ origin: moved, originToConfirm: null });
    expect((await env.call('projects.health', { projectId: id })).items[0]?.originToConfirm).toBeUndefined();
    const changes = env.services.db.prepare("SELECT payload_json AS p FROM events WHERE type = 'project_updated'").all<{ p: string }>().map((r) => JSON.parse(r.p) as { changes: object });
    expect(changes.at(-1)?.changes).toEqual({ origin: { before: 'fetch: https://example.com/r.git; push: https://example.com/r.git', after: 'fetch: https://new.example.com/team/r.git; push: https://new.example.com/team/r.git' } });
  });

  it('AC-10-71: origin đổi nữa giữa lúc hiện và lúc bấm → conflict, địa chỉ cần hỏi là địa chỉ mới nhất; trả origin về địa chỉ cũ → hết hỏi', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    const first = { fetch: ['https://example.com/r.git'], push: ['https://example.com/r.git'] };
    repo.add(A, { origin: first });
    registerProjectHandlers(env.router, { repo });
    const { id } = (await env.call('project.register', { path: A })).project;
    const store = createProjectStore(env.services.db);
    const shown = { fetch: first.fetch, push: ['https://example.com/me/r.git'] };
    repo.add(A, { origin: shown });
    await env.call('projects.health', { projectId: id });
    const latest = { fetch: first.fetch, push: ['https://example.com/khac/r.git'] };
    repo.add(A, { origin: latest });
    expect(await env.callError('project.confirmOrigin', { projectId: id, ...shown })).toMatchObject({ code: 'conflict', reason: 'origin_changed' });
    expect(store.get(id)?.meta).toMatchObject({ origin: first, originToConfirm: latest });
    repo.add(A, { origin: first });
    expect(await env.callError('project.confirmOrigin', { projectId: id, ...latest })).toMatchObject({ reason: 'origin_changed' });
    expect(store.get(id)?.meta).toMatchObject({ origin: first, originToConfirm: null });
    repo.add(A, { origin: shown });
    await env.call('projects.health', { projectId: id });
    repo.add(A, { origin: first });
    expect((await env.call('projects.health', { projectId: id })).items[0]?.originToConfirm).toBeUndefined();
    expect(store.get(id)?.meta.originToConfirm).toBeNull();
  });

  it('có remote mà không có branch base (HEAD rời, remote không báo branch mặc định) → không có gì để fetch, không bật badge mãi', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    repo.add(A, { remoteDefaultBranch: null, headBranch: null });
    registerProjectHandlers(env.router, { repo });
    const a = (await env.call('project.register', { path: A })).project;
    expect(a.health.fetchStale).toBe(false);
    expect((await env.call('projects.health', { projectId: a.id })).items[0]?.health.fetchStale).toBe(false);
  });

  it('nhiều project: đọc git song song có giới hạn (≤ 8 cùng lúc), kết quả giữ thứ tự danh sách', async () => {
    env = kernelEnv();
    const repo = fakeRepo();
    const roots = Array.from({ length: 20 }, (_, i) => path.resolve(`D:/repos/p${String(i).padStart(2, '0')}`));
    for (const r of roots) repo.add(r);
    let inFlight = 0;
    let peak = 0;
    const port: ConfigGitPort = {
      teamConfigDiffers: async () => false,
      uncommitted: async () => [],
      read: async () => null,
      lastCommit: async () => null,
      async readDoc(): Promise<ConfigDoc | null> {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return null;
      },
    };
    registerProjectHandlers(env.router, { repo, config: port, appVersion: '2.1.0' });
    const ids: string[] = [];
    for (const r of roots) ids.push((await env.call('project.register', { path: r })).project.id);
    peak = 0;
    const { items } = await env.call('projects.health', {});
    expect(items.map((i) => i.projectId)).toEqual(ids);
    // Mỗi project đọc 2 file cùng lúc (bản nhóm + commit cấu hình) → tối đa 8 × 2.
    expect(peak).toBeGreaterThan(2);
    expect(peak).toBeLessThanOrEqual(16);
  });
});

describe('service-project — nối project.config của service-config (T-12-17)', () => {
  it('có cổng cấu hình → project.config đọc theo đường dẫn / remote của project; project đã gỡ → not_found', async () => {
    const { cfg } = setup('2.1.0');
    const a = (await env.call('project.register', { path: A })).project;
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@1', restrict: { decisions: 'deny' } });
    const out = await env.call('project.config', { projectId: a.id });
    expect(out.teamConstraints).toMatchObject({ restrict: { decisions: 'deny' }, source: { decisions: 'team' } });
    expect(out.guards).toEqual({ items: [], errors: [] });
    await env.call('project.remove', { projectId: a.id });
    await expect(env.call('project.config', { projectId: a.id })).rejects.toMatchObject({ error: { code: 'not_found' } });
  });

  it('bản nhóm và bản local cùng khai requires nhiều bộ ||: chuỗi range vẫn trong giới hạn 130 của contracts, project.config mở được', async () => {
    const { repo, cfg } = setup('2.1.0');
    repo.fetchOk = false;
    const a = (await env.call('project.register', { path: A })).project;
    const range = '1.2.3 - 2.3.4 || 3.0.0 - 4.0.0 || 5.0.0 - 6.0.0';
    cfg.set(A, 'origin/main', 'a'.repeat(40), { schema: 'aidev/project@1', requires: range });
    cfg.set(A, 'main', 'b'.repeat(40), { schema: 'aidev/project@1', requires: range });
    const out = await env.call('project.config', { projectId: a.id });
    expect(out.teamConstraints.requires).toEqual({ range: `${range}; ${range}`, satisfied: true });
  });
});

describe('service-project — nối project.checks của service-config (T-08-06)', () => {
  it('có cổng cấu hình → project.checks đọc checks.yaml ở commit cấu hình của project', async () => {
    const { cfg } = setup('2.1.0');
    const a = (await env.call('project.register', { path: A })).project;
    const file = { schema: 'aidev/checks@1', checks: { lint: { run: 'npm run lint', timeout: 60 } } };
    for (const ref of ['main', 'origin/main']) cfg.set(A, ref, 'c'.repeat(40), file, '.aidev/checks.yaml');
    const out = await env.call('project.checks', { projectId: a.id });
    expect(out).toMatchObject({ configSha: 'c'.repeat(40), problem: null, checks: [{ name: 'lint', run: 'npm run lint', timeoutSec: 60 }] });
    const missing = await env.call('project.checks', { projectId: (await env.call('project.register', { path: B })).project.id });
    expect(missing).toMatchObject({ problem: 'missing', checks: [] });
  });
});

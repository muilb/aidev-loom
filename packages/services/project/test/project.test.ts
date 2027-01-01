import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import { commandsHash, registerProjectHandlers } from '../src/index.ts';
import { pathKey, redactRemote } from '../src/store.ts';
import { fakeRepo, type FakeRepo } from './helpers/fake-repo.ts';

let env: KernelEnv;
let repo: FakeRepo;
afterEach(() => {
  env?.close();
  env = undefined as never;
});

const ROOT = path.resolve('D:/repos/web shop dự án');

function setup(withRepo = true) {
  env = kernelEnv();
  repo = fakeRepo();
  registerProjectHandlers(env.router, withRepo ? { repo } : {});
  return env;
}

describe('service-project — project.register (F12 R1)', () => {
  it('AC-12-01: thư mục con của repo → invalid_input not_repo_root kèm đường dẫn gốc đúng', async () => {
    setup();
    repo.add(ROOT);
    const err = await env.callError('project.register', { path: path.join(ROOT, 'src') });
    expect(err).toMatchObject({ code: 'invalid_input', reason: 'not_repo_root', details: { repoRoot: ROOT } });
    expect(env.events).toEqual([]);
  });

  it('không phải repo → not_repo; chưa có commit → no_commits', async () => {
    setup();
    expect(await env.callError('project.register', { path: 'D:/khác' })).toMatchObject({ code: 'invalid_input', reason: 'not_repo' });
    repo.add(ROOT, { hasCommit: false });
    expect(await env.callError('project.register', { path: ROOT })).toMatchObject({ code: 'invalid_input', reason: 'no_commits' });
  });

  it('thêm được: tên mặc định = tên thư mục, base = branch mặc định remote, fetch một lần, event project_registered', async () => {
    setup();
    repo.add(ROOT, { remote: 'https://user:tok3n@example.com/r.git' });
    const out = await env.call('project.register', { path: ROOT });
    expect(out.warnings).toEqual([]);
    expect(out.project).toMatchObject({
      name: 'web shop dự án', path: ROOT, remote: 'https://example.com/r.git', baseBranch: 'main', trust: { state: 'untrusted' },
      lastFetchAt: 1_700_000_000_000, identity: { name: 'Dev', email: 'dev@example.invalid' },
      health: { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false },
    });
    expect(out.trust).toEqual({ configSha: null, files: [], commands: [], commandsHash: commandsHash([]) });
    expect(repo.fetches).toEqual([{ root: ROOT, branch: 'main' }]);
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({ type: 'project_registered', actor: 'user', payload: { projectId: out.project.id, path: ROOT } });
    expect(JSON.stringify(env.events)).not.toContain('tok3n');
  });

  it('AC-12-31 (P1, engine): thiếu user.email + không có origin → thêm được, 2 cảnh báo, badge thiếu danh tính', async () => {
    setup();
    repo.add(ROOT, { identity: null, remote: null, remoteDefaultBranch: null, headBranch: 'dev' });
    const out = await env.call('project.register', { path: ROOT, name: 'Web' });
    expect(out.warnings).toEqual(['identity_missing', 'no_remote']);
    expect(out.project).toMatchObject({ name: 'Web', baseBranch: 'dev', remote: null, lastFetchAt: null, identity: null });
    expect(out.project.health.identityMissing).toBe(true);
    expect(repo.fetches).toEqual([]);
  });

  it('cảnh báo: remote không rõ branch mặc định, LFS thiếu, submodule, fetch lỗi', async () => {
    setup();
    repo.add(ROOT, { remoteDefaultBranch: null, usesLfs: true, lfsAvailable: false, hasSubmodules: true });
    expect((await env.call('project.register', { path: ROOT })).warnings).toEqual(['no_remote_default_branch', 'lfs_missing', 'submodules']);
    const other = path.resolve('D:/repos/khác');
    repo.add(other);
    repo.fetchOk = false;
    const out = await env.call('project.register', { path: other });
    expect(out.warnings).toEqual(['fetch_failed']);
    expect(out.project.lastFetchAt).toBeNull();
  });

  it('T-12-64: origin không trả lời → vẫn thêm được, không fetch, báo rõ; branch base lấy từ dữ liệu trên máy', async () => {
    setup();
    repo.add(ROOT, { remoteDefaultBranch: null, remoteReachable: false, headBranch: 'dev' });
    const guessed = await env.call('project.register', { path: ROOT });
    expect(guessed.warnings).toEqual(['no_remote_default_branch', 'fetch_failed']);
    expect(guessed.project).toMatchObject({ baseBranch: 'dev', lastFetchAt: null, health: { fetchStale: true } });
    const other = path.resolve('D:/repos/khác');
    repo.add(other, { remoteDefaultBranch: 'trunk', remoteReachable: false, headBranch: 'dev' });
    const known = await env.call('project.register', { path: other });
    expect(known.warnings).toEqual(['fetch_failed']);
    expect(known.project).toMatchObject({ baseBranch: 'trunk', lastFetchAt: null });
    expect(repo.fetches).toEqual([]);
  });

  it('review #261: branch mặc định remote / branch hiện tại không phải tên branch hợp lệ → coi như không có, không fetch', async () => {
    setup();
    repo.add(ROOT, { remoteDefaultBranch: 'main~1', headBranch: 'dev' });
    const out = await env.call('project.register', { path: ROOT });
    expect(out.warnings).toEqual(['no_remote_default_branch']);
    expect(out.project).toMatchObject({ baseBranch: 'dev', lastFetchAt: null });
    expect(repo.fetches).toEqual([]);
    const other = path.resolve('D:/repos/khác');
    repo.add(other, { remoteDefaultBranch: '-x', headBranch: 'x^' });
    const two = await env.call('project.register', { path: other });
    expect(two.warnings).toEqual(['no_remote_default_branch']);
    expect(two.project).toMatchObject({ baseBranch: null, lastFetchAt: null });
    expect(repo.fetches).toEqual([]);
  });

  it('T-12-69: tên branch quá 255 ký tự → coi như không có, không fetch; danh sách project vẫn đọc được. Đúng 255 thì dùng được', async () => {
    setup();
    const [long, most] = ['x'.repeat(256), 'y'.repeat(255)];
    repo.add(ROOT, { remoteDefaultBranch: long, headBranch: 'dev' });
    const out = await env.call('project.register', { path: ROOT });
    expect([out.warnings, out.project.baseBranch, repo.fetches]).toEqual([['no_remote_default_branch'], 'dev', []]);
    const other = path.resolve('D:/repos/khác');
    repo.add(other, { remoteDefaultBranch: long, headBranch: long });
    expect((await env.call('project.register', { path: other })).project.baseBranch).toBeNull();
    const third = path.resolve('D:/repos/ba');
    repo.add(third, { remoteDefaultBranch: most });
    expect((await env.call('project.register', { path: third })).project.baseBranch).toBe(most);
    expect((await env.call('projects.list', {})).items).toHaveLength(3);
  });

  it('trùng đường dẫn (khác hoa thường, có \\ cuối) → conflict duplicate', async () => {
    setup();
    repo.add(ROOT);
    const first = await env.call('project.register', { path: ROOT });
    const err = await env.callError('project.register', { path: `${ROOT.toUpperCase()}\\` });
    expect(err).toMatchObject({ code: 'conflict', reason: 'duplicate', details: { projectId: first.project.id } });
  });

  it('engine chưa nối adapters/git → unsupported not_configured', async () => {
    setup(false);
    expect(await env.callError('project.register', { path: ROOT })).toMatchObject({ code: 'unsupported', reason: 'not_configured' });
  });
});

describe('service-project — project.fetch', () => {
  it('fetch branch base, cập nhật lần fetch và danh tính; lỗi → conflict fetch_failed; không có → not_found', async () => {
    setup();
    repo.add(ROOT);
    const { project } = await env.call('project.register', { path: ROOT });
    env.setNow(1_700_000_100_000);
    repo.add(ROOT, { identity: null });
    const out = await env.call('project.fetch', { projectId: project.id });
    expect(out.project).toMatchObject({ lastFetchAt: 1_700_000_100_000, identity: null, health: { identityMissing: true } });
    repo.fetchOk = false;
    expect(await env.callError('project.fetch', { projectId: project.id })).toMatchObject({ code: 'conflict', reason: 'fetch_failed', details: { why: 'login', text: 'fatal: could not read Username' } });
    expect(await env.callError('project.fetch', { projectId: '01JF0000000000000000000000' })).toMatchObject({ code: 'not_found' });
  });
});

describe('service-project — tiện ích', () => {
  it('pathKey: Windows bỏ phân biệt hoa thường và \\ cuối; redactRemote bỏ user:pass', () => {
    expect(pathKey('D:\\A\\b\\', 'win32')).toBe(pathKey('d:/a/B', 'win32'));
    expect(pathKey('/a/B/', 'linux')).not.toBe(pathKey('/a/b', 'linux'));
    expect(redactRemote('https://x:y@h/r.git')).toBe('https://h/r.git');
    expect(redactRemote(null)).toBeNull();
  });
});

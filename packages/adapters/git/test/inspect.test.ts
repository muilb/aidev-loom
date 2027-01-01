import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createProcessRunner } from '@aidev/adapter-process';
import type { ProcessRunner } from '@aidev/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDefaultGit, createRepoInspector, NETWORK_TIMEOUT_MS, stripCredentials } from '../src/index.ts';
import { initRepo, tmp } from './helpers.ts';

// Cô lập cấu hình git toàn cục của máy để kiểm "thiếu danh tính" (AC-12-31).
const prevGlobal = process.env.GIT_CONFIG_GLOBAL;
const prevNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
let globalCfg: string;

function kit({ runner, ...o }: { remoteHeadTimeoutMs?: number; runner?: ProcessRunner } = {}) {
  const { git } = createDefaultGit({
    emptyHooksDir: path.join(tmp('f12 hooks '), 'empty'),
    extraConfig: { 'commit.gpgsign': 'false', 'core.autocrlf': 'false', 'protocol.file.allow': 'always' },
    passEnv: ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'],
    ...(runner ? { runner } : {}),
  });
  return { git, repo: createRepoInspector({ git, ...o }) };
}

/**
 * Runner thật, nhưng hạn của `ls-remote` chỉ bắt đầu tính khi remote đã nhận kết nối. Hạn thật tính từ lúc mở process: máy chậm
 * thì git bị dừng trước khi kịp nối, và test không còn kiểm được remote im lặng.
 */
function clockFromConnect(connected: Promise<void>, limits: number[]): ProcessRunner {
  const real = createProcessRunner();
  return {
    ...real,
    run: async (req) => {
      if (!req.args.includes('ls-remote')) return real.run(req);
      limits.push(req.timeoutMs);
      const stop = new AbortController();
      void connected.then(() => setTimeout(() => stop.abort(), req.timeoutMs));
      const res = await real.run({ ...req, timeoutMs: 45_000, signal: stop.signal });
      return res.outcome === 'aborted' ? { ...res, outcome: 'timeout' } : res;
    },
  };
}

beforeAll(() => {
  globalCfg = path.join(tmp('f12 global '), 'gitconfig');
  fs.writeFileSync(globalCfg, '');
  process.env.GIT_CONFIG_GLOBAL = globalCfg;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  if (prevGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
  else process.env.GIT_CONFIG_GLOBAL = prevGlobal;
  if (prevNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
  else process.env.GIT_CONFIG_NOSYSTEM = prevNoSystem;
});

describe('adapters/git — kiểm repo khi thêm project (F12 R1)', () => {
  it('AC-12-01: thư mục con của repo → not_root kèm gốc đúng; thư mục thường → not_repo', async () => {
    const { git, repo } = kit();
    const root = path.join(tmp(), 'repo dự án');
    await initRepo(git, root, { 'src/a.ts': 'x\n' });
    const res = await repo.inspect(path.join(root, 'src'));
    expect(res.kind).toBe('not_root');
    if (res.kind === 'not_root') expect(fs.realpathSync.native(res.root)).toBe(fs.realpathSync.native(root));
    expect((await repo.inspect(tmp('không repo '))).kind).toBe('not_repo');
    expect((await repo.inspect(path.join(root, 'không có'))).kind).toBe('not_repo');
  }, 60_000);

  it('gốc repo có commit, danh tính, branch đang checkout; chưa có remote', async () => {
    const { git, repo } = kit();
    const root = path.join(tmp(), 'repo');
    await initRepo(git, root);
    const res = await repo.inspect(root);
    expect(res).toMatchObject({
      kind: 'ok', hasCommit: true, identity: { name: 'S6 Test', email: 's6@example.invalid' }, remote: null,
      remoteDefaultBranch: null, headBranch: 'main', usesLfs: false, hasSubmodules: false,
    });
    // T-07-30: remote thêm sau, đọc lại được và bỏ thông tin đăng nhập.
    expect(await repo.remote(root)).toBeNull();
    await git.run(root, ['remote', 'add', 'origin', 'https://dev:khoa@example.com/r.git']);
    expect(await repo.remote(root)).toBe('https://example.com/r.git');
  }, 60_000);

  it('AC-12-31 (adapter): repo chưa commit, thiếu user.email → hasCommit false, identity null', async () => {
    const { git, repo } = kit();
    const root = path.join(tmp(), 'repo trống');
    fs.mkdirSync(root, { recursive: true });
    await git.run(root, ['init', '-q', '-b', 'main']);
    await git.run(root, ['config', 'user.name', 'Chỉ Tên']);
    expect(await repo.inspect(root)).toMatchObject({ kind: 'ok', hasCommit: false, identity: null });
  }, 60_000);

  it('review #252: branch / tag local tên origin/trunk không che origin/HEAD → branch mặc định vẫn đọc từ ref local, không cần mạng', async () => {
    const { git, repo } = kit();
    const base = tmp();
    const remote = path.join(base, 'remote.git');
    await git.run(base, ['init', '-q', '--bare', '-b', 'trunk', remote]);
    const seed = path.join(base, 'seed');
    await initRepo(git, seed, { 'README.md': '# r\n' });
    await git.run(seed, ['push', '-q', remote, 'main:trunk']);
    const root = path.join(base, 'clone');
    await git.run(base, ['clone', '-q', remote, root]);
    // Remote không tới được: chỉ `refs/remotes/origin/HEAD` của lần clone cho biết branch mặc định.
    await git.run(root, ['remote', 'set-url', 'origin', path.join(base, 'mất.git')]);
    await git.run(root, ['branch', 'origin/trunk']);
    await git.run(root, ['tag', 'origin/trunk']);
    expect(await repo.inspect(root)).toMatchObject({ kind: 'ok', remoteDefaultBranch: 'trunk', remoteReachable: false });
    // T-12-69: hỏi lại thì chỉ tin câu trả lời của remote, không tin `origin/HEAD` cũ trên máy.
    expect(await repo.remoteDefault(root)).toEqual({ reachable: false, branch: null });
    await git.run(remote, ['branch', 'main', 'trunk']);
    await git.run(remote, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    await git.run(root, ['remote', 'set-url', 'origin', remote]);
    expect(await repo.remoteDefault(root)).toEqual({ reachable: true, branch: 'main' });
  }, 60_000);

  it('T-12-64: remote nhận kết nối mà không trả lời → hết hạn ngắn thì xong, không có branch mặc định, báo không tới được', async () => {
    const sockets: net.Socket[] = [];
    const limits: number[] = [];
    const server = net.createServer((s) => void sockets.push(s.on('error', () => undefined)));
    const connected = new Promise<void>((done) => void server.once('connection', () => done()));
    const { git, repo } = kit({ remoteHeadTimeoutMs: 1_500, runner: clockFromConnect(connected, limits) });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const root = path.join(tmp(), 'repo');
      await initRepo(git, root);
      await git.run(root, ['remote', 'add', 'origin', `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/r.git`]);
      expect(await repo.inspect(root)).toMatchObject({ kind: 'ok', remoteDefaultBranch: null, remoteReachable: false, headBranch: 'main' });
      expect(sockets.length).toBeGreaterThan(0);
      expect(limits, 'chỉ hỏi remote một lần, với hạn ngắn').toEqual([1_500]);
    } finally {
      for (const s of sockets) s.destroy();
      server.close();
    }
  }, 60_000);

  it('T-12-69: hỏi ngầm thì chờ với hạn mạng thường, và dừng ngay lệnh git khi có tín hiệu', async () => {
    const seen: { limit: number; aborted: boolean }[] = [];
    const real = createProcessRunner();
    const closing = new AbortController();
    const runner: ProcessRunner = {
      ...real,
      run: async (req) => {
        if (!req.args.includes('ls-remote')) return real.run(req);
        // Remote im lặng: chỉ tín hiệu dừng mới kết thúc được lệnh.
        const { signal } = req;
        if (signal) await new Promise<void>((stop) => signal.addEventListener('abort', () => stop()));
        seen.push({ limit: req.timeoutMs, aborted: signal?.aborted ?? false });
        return real.run({ ...req, args: ['--version'] }).then((r) => ({ ...r, outcome: 'aborted' as const }));
      },
    };
    const { git, repo } = kit({ remoteHeadTimeoutMs: 1_500, runner });
    const root = path.join(tmp(), 'repo');
    await initRepo(git, root);
    await repo.remoteDefault(root);
    const asking = repo.remoteDefault(root, closing.signal);
    setTimeout(() => closing.abort(), 50);
    expect(await asking).toEqual({ reachable: false, branch: null });
    expect(seen).toEqual([{ limit: 1_500, aborted: false }, { limit: NETWORK_TIMEOUT_MS, aborted: true }]);
  }, 60_000);

  it('remote origin: branch mặc định qua ls-remote, fetch được; URL bỏ thông tin đăng nhập; LFS + submodule', async () => {
    const { git, repo } = kit();
    const base = tmp();
    const remote = path.join(base, 'remote.git');
    await git.run(base, ['init', '-q', '--bare', '-b', 'trunk', remote]);
    const seed = path.join(base, 'seed');
    await initRepo(git, seed, { '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n', '.gitmodules': '' });
    await git.run(seed, ['push', '-q', remote, 'main:trunk']);
    const root = path.join(base, 'clone');
    await git.run(base, ['clone', '-q', remote, root]);
    const res = await repo.inspect(root);
    expect(res).toMatchObject({ kind: 'ok', remoteDefaultBranch: 'trunk', remoteReachable: true, usesLfs: true, hasSubmodules: true });
    expect(await repo.fetchBranch(root, 'trunk')).toEqual({ ok: true });
    expect(await repo.fetchBranch(root, 'không-có')).toMatchObject({ ok: false, why: 'no_branch' });
    expect(await repo.fetchBranch(root, '--upload-pack=x')).toMatchObject({ ok: false, why: 'other' });
    await git.run(root, ['remote', 'set-url', 'origin', path.join(base, 'mất.git')]);
    expect(await repo.fetchBranch(root, 'trunk')).toMatchObject({ ok: false, why: 'access' });
    expect(stripCredentials('https://user:tok3n@example.com/a.git')).toBe('https://example.com/a.git');
    expect(stripCredentials('git@example.com:a/b.git')).toBe('git@example.com:a/b.git');
  }, 120_000);
});

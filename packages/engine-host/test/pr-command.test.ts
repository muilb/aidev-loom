// T-10-28 (F10 R6, R6e; INV-21): thứ tự so tin cậy → làm sạch cây → chạy lệnh tạo PR của project → link kèm lý do.
import { CleanCopyRemoteError, type OriginAddress, originHash } from '@aidev/adapter-git';
import type { ProcessResult, ProcessRunRequest, WorkspacePin } from '@aidev/contracts';
import type { SessionGitPort } from '@aidev/kernel';
import { createRuntimeTrust, prCommand } from '@aidev/service-config';
import { describe, expect, it, vi } from 'vitest';
import type { PrCopyRequest } from '../src/pr-clean-copy.ts';
import { withPrCommand } from '../src/pr-command.ts';

const CREATE = ['glab', 'mr', 'create', '--title={title}'];
const SHA = 'c'.repeat(40);
const at = (url: string): OriginAddress => ({ fetch: [url], push: [url] });
const ORIGIN = 'git@git.example.test:team/app.git';
const pinAt = (url?: string): WorkspacePin => ({
  user: 'a', baseSha: SHA, baseBranch: 'main', baseRef: 'origin/main', lfs: false, submodules: false, projectBase: true, ...(url === undefined ? {} : { originHash: originHash(SHA, at(url)) }),
});
const URL = 'https://git.example.test/team/app/-/merge_requests/12';
const LINK = { kind: 'compare', via: 'link', url: 'https://git.example.test/new' } as const;
const exited = (over: Partial<ProcessResult> = {}): ProcessResult =>
  ({ outcome: 'exited', exitCode: 0, stdout: `${URL}\n`, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...over });

function setup(o: { trusted?: string[] | null; clean?: () => Promise<void>; result?: ProcessResult; remote?: string; onRun?: () => void; trustedEnv?: string[]; neverPassEnv?: string[]; pin?: WorkspacePin | null; copy?: () => Promise<void> } = {}) {
  const steps: string[] = [];
  const ran: ProcessRunRequest[] = [];
  const copied: PrCopyRequest[] = [];
  const linked: Parameters<SessionGitPort['createPr']>[0][] = [];
  const base = { createPr: (r) => (steps.push('link'), linked.push(r), Promise.resolve(LINK)) } as Partial<SessionGitPort> as SessionGitPort;
  const trusted = o.trusted === undefined ? CREATE : o.trusted;
  const port = withPrCommand(base, {
    trust: createRuntimeTrust((hash) => (hash === 'H' && trusted ? [prCommand(trusted, undefined, o.trustedEnv)] : null)),
    cleanSession: (id) => (steps.push(`clean ${id}`), o.clean?.() ?? Promise.resolve()),
    neverPassEnv: () => o.neverPassEnv ?? [],
    startPin: () => (o.pin === undefined ? pinAt(o.remote ?? ORIGIN) : o.pin),
    cleanCopy: async (r, fn) => {
      steps.push('copy');
      copied.push(r);
      await o.copy?.();
      return fn('D:/sach/1');
    },
    origin: () => Promise.resolve(at(o.remote ?? ORIGIN)),
    runner: {
      run: (req) => (steps.push('run'), ran.push(req), o.onRun?.(), Promise.resolve(o.result ?? exited())),
      runShell: () => Promise.reject(new Error('không dùng')),
    },
  });
  const ac = new AbortController();
  const create = (pr: { host?: 'gitlab'; create?: string[]; env?: string[] } | undefined = { host: 'gitlab', create: CREATE }) => port.createPr({
    path: 'D:/wt/1', gitDir: 'C:/r/.git/worktrees/1', session: { id: 'S1', snapshotHash: 'H' }, branch: 'aidev/a/1-x', user: 'a', baseBranch: 'main',
    title: 'Sửa', body: 'b', pr, signal: ac.signal,
  });
  return { create, steps, ran, linked, copied, ac };
}

describe('engine-host — lệnh tạo PR của project (T-10-28)', () => {
  it('R6, AC-10-24: đã tin cậy → làm sạch cây rồi chạy trong worktree, kết quả `pr`, không lấy link', async () => {
    const t = setup();
    expect(await t.create()).toEqual({ kind: 'pr', url: URL, via: 'command' });
    expect(t.steps).toEqual(['clean S1', 'run']);
    expect(t.ran[0]).toMatchObject({ command: 'glab', args: ['mr', 'create', '--title=Sửa'], cwd: 'D:/wt/1' });
  });

  it('AC-10-64, AC-10-65: truyền đúng tên ở `pr.env`, trừ khoá của app; tin cậy bản không có biến này thì không chạy', async () => {
    const t = setup({ trustedEnv: ['T1052_A', 'T1052_JEV'], neverPassEnv: ['T1052_JEV'] });
    for (const n of ['T1052_A', 'T1052_JEV']) vi.stubEnv(n, 'khoarieng-123');
    try {
      expect(await t.create({ create: CREATE, env: ['T1052_A', 'T1052_JEV'] })).toEqual({ kind: 'pr', url: URL, via: 'command' });
      expect(t.ran[0]?.passEnv).toEqual(['T1052_A']);
      expect(await setup().create({ create: CREATE, env: ['T1052_A'] })).toEqual({ ...LINK, fallbackReason: 'untrusted_command' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  const ENV_PR = { create: CREATE, env: ['T1052_A'] };
  it('AC-10-69: khai `pr.env` → chạy từ bản sạch ở commit cấu hình, không đụng worktree của session; không khai thì vẫn chạy trong worktree', async () => {
    const t = setup({ trustedEnv: ['T1052_A'] });
    expect(await t.create(ENV_PR)).toEqual({ kind: 'pr', url: URL, via: 'command' });
    expect(t.steps).toEqual(['copy', 'run']);
    expect(t.ran[0]?.cwd).toBe('D:/sach/1');
    expect(t.copied).toMatchObject([{ gitDir: 'C:/r/.git/worktrees/1', sha: SHA, branch: 'aidev/a/1-x', baseBranch: 'main', origin: at(ORIGIN) }]);
    const plain = setup();
    await plain.create();
    expect([plain.steps, plain.ran[0]?.cwd]).toEqual([['clean S1', 'run'], 'D:/wt/1']);
  });

  it.each<[string, Parameters<typeof setup>[0], string, string[]]>([
    ['không biết commit cấu hình', { pin: null }, 'untrusted_command', ['link']],
    ['AC-10-71: địa chỉ `origin` khác lúc tạo session', { pin: pinAt('git@khac.example.test:team/app.git') }, 'remote_changed', ['link']],
    ['AC-10-71: session cũ chưa ghi địa chỉ', { pin: pinAt() }, 'remote_changed', ['link']],
    ['không dựng được bản sạch', { copy: () => Promise.reject(new Error('hỏng')) }, 'command_failed', ['copy', 'link']],
    ['AC-10-73: bản sạch có địa chỉ khác hay remote khác', { copy: () => Promise.reject(new CleanCopyRemoteError('x')) }, 'remote_changed', ['copy', 'link']],
  ])('AC-10-69: %s → lệnh không chạy, link kèm lý do', async (_name, over, fallbackReason, steps) => {
    const t = setup({ trustedEnv: ['T1052_A'], ...over });
    expect(await t.create(ENV_PR)).toEqual({ ...LINK, fallbackReason });
    expect([t.steps, t.ran]).toEqual([steps, []]);
  });

  it('AC-10-71: không khai `pr.env` → không so địa chỉ, lệnh chạy như cũ', async () => {
    expect(await setup({ pin: pinAt() }).create()).toEqual({ kind: 'pr', url: URL, via: 'command' });
  });

  it('AC-10-70: biến trùng tên máy chủ hay tên nhóm trong địa chỉ `origin` → vẫn nhận link', async () => {
    vi.stubEnv('T1052_A', 'git.example.test');
    try {
      const t = setup({ trustedEnv: ['T1052_A'], remote: 'https://dev:matkhau@git.example.test/team/app.git' });
      expect(await t.create(ENV_PR)).toEqual({ kind: 'pr', url: URL, via: 'command' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('project không khai `pr.create` → như cũ, không chạy gì', async () => {
    const t = setup();
    expect(await t.create({ host: 'gitlab' })).toEqual(LINK);
    expect(t.steps).toEqual(['link']);
    expect(t.linked[0]?.linkOnly).toBeUndefined();
  });

  it.each<[string, string[] | null]>([['snapshot không có tập đã tin cậy', null], ['lệnh khác một đối số', [...CREATE, '--yes']]])(
    'AC-10-26, INV-21: %s → không làm sạch, không chạy, link kèm `untrusted_command`',
    async (_name, trusted) => {
      const t = setup({ trusted });
      expect(await t.create()).toEqual({ ...LINK, fallbackReason: 'untrusted_command' });
      expect(t.steps).toEqual(['link']);
      expect(t.linked[0]?.linkOnly).toBe(true);
    },
  );

  it.each<[string, ProcessResult, object]>([
    ['exit khác 0', exited({ exitCode: 1, stderr: 'thiếu quyền\n' }), { fallbackReason: 'command_failed', commandStderrTail: 'thiếu quyền' }],
    ['không in URL', exited({ stdout: 'xong\n' }), { fallbackReason: 'command_no_url' }],
    ['quá giờ', exited({ outcome: 'timeout', exitCode: null }), { fallbackReason: 'command_timeout' }],
  ])('AC-10-25: %s → link, không thử gh, kèm lý do', async (_name, result, why) => {
    const t = setup({ result });
    expect(await t.create()).toEqual({ ...LINK, ...why });
    expect(t.steps).toEqual(['clean S1', 'run', 'link']);
    expect(t.linked[0]?.linkOnly).toBe(true);
  });

  it.each<[string, string, boolean]>([
    ['cùng máy chủ, remote https có cổng', 'https://dev@git.example.test:8443/team/app.git', true],
    ['cùng máy chủ, khác hoa thường', 'ssh://git@GIT.example.test:22/team/app.git', true],
    ['máy chủ khác', 'https://git.khac.test/team/app.git', false],
    ['tên máy chủ chỉ giống phần đuôi', 'https://example.test/team/app.git', false],
    ['remote là thư mục', 'D:/kho/app.git', false],
  ])('R6e: link PR chỉ nhận khi cùng máy chủ với remote: %s', async (_name, remote, ok) => {
    expect(await setup({ remote }).create()).toEqual(ok ? { kind: 'pr', url: URL, via: 'command' } : { ...LINK, fallbackReason: 'command_no_url' });
  });

  it('R6e: không làm sạch được cây → không chạy lệnh, `command_failed`', async () => {
    const t = setup({ clean: () => Promise.reject(new Error('dirty_tree')) });
    expect(await t.create()).toEqual({ ...LINK, fallbackReason: 'command_failed' });
    expect(t.steps).toEqual(['clean S1', 'link']);
  });

  it('session bị dừng lúc làm sạch hoặc lúc chạy → ném lỗi, không rơi về link', async () => {
    const a = setup({ clean: () => (a.ac.abort(), Promise.reject(new Error('dừng'))) });
    await expect(a.create()).rejects.toThrow();
    const b = setup({ onRun: () => b.ac.abort(), result: exited({ outcome: 'aborted', exitCode: null }) });
    await expect(b.create()).rejects.toThrow();
    expect([a.steps, b.steps]).toEqual([['clean S1'], ['clean S1', 'run']]);
  });
});

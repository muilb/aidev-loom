// T-10-28 (F10 R6, R6e; INV-21): thứ tự so tin cậy → làm sạch cây → chạy lệnh tạo PR của project → link kèm lý do.
import type { ProcessResult, ProcessRunRequest } from '@aidev/contracts';
import type { SessionGitPort } from '@aidev/kernel';
import { createRuntimeTrust, prCommand } from '@aidev/service-config';
import { describe, expect, it, vi } from 'vitest';
import { withPrCommand } from '../src/pr-command.ts';

const CREATE = ['glab', 'mr', 'create', '--title={title}'];
const URL = 'https://git.example.test/team/app/-/merge_requests/12';
const LINK = { kind: 'compare', via: 'link', url: 'https://git.example.test/new' } as const;
const exited = (over: Partial<ProcessResult> = {}): ProcessResult =>
  ({ outcome: 'exited', exitCode: 0, stdout: `${URL}\n`, stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object', ...over });

function setup(o: { trusted?: string[] | null; clean?: () => Promise<void>; result?: ProcessResult; remote?: string; onRun?: () => void; trustedEnv?: string[]; neverPassEnv?: string[] } = {}) {
  const steps: string[] = [];
  const ran: ProcessRunRequest[] = [];
  const linked: Parameters<SessionGitPort['createPr']>[0][] = [];
  const base = { createPr: (r) => (steps.push('link'), linked.push(r), Promise.resolve(LINK)) } as Partial<SessionGitPort> as SessionGitPort;
  const trusted = o.trusted === undefined ? CREATE : o.trusted;
  const port = withPrCommand(base, {
    trust: createRuntimeTrust((hash) => (hash === 'H' && trusted ? [prCommand(trusted, undefined, o.trustedEnv)] : null)),
    cleanSession: (id) => (steps.push(`clean ${id}`), o.clean?.() ?? Promise.resolve()),
    neverPassEnv: () => o.neverPassEnv ?? [],
    remoteUrl: () => Promise.resolve(o.remote ?? 'git@git.example.test:team/app.git'),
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
  return { create, steps, ran, linked, ac };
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

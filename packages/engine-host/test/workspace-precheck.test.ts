// Cổng tiền kiểm workspace (T-10-08) nối adapter-git: kiểm đúng lệnh git và cách đổi lỗi chốt base. git giả (lệnh git
// thật của các hàm adapter đã được test ở `adapters/git`).
import type { ProcessResult } from '@aidev/contracts';
import { type GitClient, WorkspaceError } from '@aidev/adapter-git';
import { describe, expect, it } from 'vitest';
import { workspacePrecheckPort } from '../src/index.ts';

const SHA = 'a'.repeat(40);
const res = (exitCode: number, stdout = ''): ProcessResult => ({ exitCode, stdout, stderr: '', durationMs: 1 }) as ProcessResult;

/** git giả theo đối số đầu; ghi lại lệnh đã chạy. */
function fakeGit(answers: Record<string, ProcessResult | Error>): GitClient & { calls: string[] } {
  const calls: string[] = [];
  const run = async (_cwd: string, args: readonly string[]) => {
    calls.push(args.join(' '));
    const key = Object.keys(answers).find((k) => args.join(' ').startsWith(k));
    const a = key ? answers[key] : res(1);
    if (a instanceof Error) throw a;
    return a ?? res(1);
  };
  return { calls, run, out: async (cwd, args) => (await run(cwd, args)).stdout.trim() };
}

describe('engine-host workspacePrecheckPort (T-10-08)', () => {
  it('namespace: cài đặt → user.email (không có gh); không xác định được → null', async () => {
    const git = fakeGit({ 'config --get user.email': res(0, 'Le.Ba-Mui@example.invalid\n') });
    const port = workspacePrecheckPort({ git, workspace: { resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await port.namespace({ repo: '/r', configured: 'mui' })).toBe('mui');
    expect(await port.namespace({ repo: '/r', configured: null })).toBe('le-ba-mui');
    const none = workspacePrecheckPort({ git: fakeGit({}), workspace: { resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await none.namespace({ repo: '/r', configured: null })).toBeNull();
  });

  it('resolveBase: giữ fetchedAt / stale; fetch_failed, git_failed → base_unavailable; lỗi khác ném tiếp', async () => {
    const git = fakeGit({});
    let next: () => Promise<{ baseSha: string; baseRef: string; stale: boolean; fetchedAt?: number }> = async () => ({ baseSha: SHA, baseRef: 'origin/main', fetchedAt: 9, stale: false });
    const port = workspacePrecheckPort({ git, workspace: { resolveBase: () => next() } });
    expect(await port.resolveBase({ repo: '/r', baseBranch: 'main', mode: 'remote' })).toEqual({ baseSha: SHA, baseRef: 'origin/main', fetchedAt: 9, stale: false });
    next = async () => ({ baseSha: SHA, baseRef: 'origin/main', stale: true });
    expect(await port.resolveBase({ repo: '/r', baseBranch: 'main', mode: 'remote' })).toEqual({ baseSha: SHA, baseRef: 'origin/main', stale: true });
    next = async () => {
      throw new WorkspaceError('fetch_failed', 'Chưa fetch được origin/main');
    };
    expect(await port.resolveBase({ repo: '/r', baseBranch: 'main', mode: 'remote' })).toEqual({ error: 'base_unavailable', message: 'Chưa fetch được origin/main' });
    next = async () => {
      throw new WorkspaceError('git_failed', "Không có branch base local 'x'");
    };
    expect(await port.resolveBase({ repo: '/r', baseBranch: 'x', mode: 'local' })).toMatchObject({ error: 'base_unavailable' });
    next = async () => {
      throw new WorkspaceError('lock_busy', 'khoá');
    };
    await expect(port.resolveBase({ repo: '/r', baseBranch: 'main', mode: 'remote' })).rejects.toThrow('khoá');
  });

  it('LFS / submodule ở commit base (không đọc working tree) và git lfs trên máy', async () => {
    const git = fakeGit({ grep: res(0), 'cat-file -e': res(1), 'lfs version': res(0, 'git-lfs/3.5') });
    const port = workspacePrecheckPort({ git, workspace: { resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await port.baseFeatures({ repo: '/r', sha: SHA })).toEqual({ lfs: true, submodules: false });
    expect(git.calls.some((c) => c.startsWith('grep') && c.includes(SHA))).toBe(true);
    expect(git.calls).toContain(`cat-file -e ${SHA}:.gitmodules`);
    expect(await port.lfsAvailable('/r')).toBe(true);
    const noLfs = workspacePrecheckPort({ git: fakeGit({ 'lfs version': new Error('không có git-lfs') }), workspace: { resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await noLfs.lfsAvailable('/r')).toBe(false);
  });
});

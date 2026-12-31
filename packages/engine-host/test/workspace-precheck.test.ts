// Cổng tiền kiểm workspace (T-10-08) nối adapter-git: kiểm đúng lệnh git và cách đổi lỗi chốt base. git giả, riêng phần
// đọc commit base dùng git thật.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ProcessResult } from '@aidev/contracts';
import { type GitClient, WorkspaceError } from '@aidev/adapter-git';
import { describe, expect, it } from 'vitest';
import { defaultEngineGit, workspacePrecheckPort } from '../src/index.ts';
import { tempHome } from './helpers.ts';

/** Phần của workspace mà các ca này không dùng tới. */
const NO_PR = { dropHalfRecords: async () => [], fetchPrHead: () => Promise.reject(new Error('không dùng')) };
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
    const port = workspacePrecheckPort({ git, workspace: { ...NO_PR, resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await port.namespace({ repo: '/r', configured: 'mui' })).toBe('mui');
    expect(await port.namespace({ repo: '/r', configured: null })).toBe('le-ba-mui');
    const none = workspacePrecheckPort({ git: fakeGit({}), workspace: { ...NO_PR, resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await none.namespace({ repo: '/r', configured: null })).toBeNull();
  });

  it('resolveBase: giữ fetchedAt / stale; fetch_failed, git_failed → base_unavailable; lỗi khác ném tiếp', async () => {
    const git = fakeGit({});
    let next: () => Promise<{ baseSha: string; baseRef: string; stale: boolean; fetchedAt?: number }> = async () => ({ baseSha: SHA, baseRef: 'origin/main', fetchedAt: 9, stale: false });
    const port = workspacePrecheckPort({ git, workspace: { ...NO_PR, resolveBase: () => next() } });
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
    // Đọc object có kiểm mã băm nên phần base dùng repo thật.
    const repo = tempHome('aidev precheck ');
    const raw = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    raw('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, '.gitattributes'), '*.bin filter=lfs\n');
    raw('add', '-A');
    raw('commit', '-q', '-m', 'x');
    fs.rmSync(path.join(repo, '.gitattributes'));
    fs.writeFileSync(path.join(repo, '.gitmodules'), '');
    const real = defaultEngineGit(tempHome(), () => {});
    if (!real) throw new Error('không có git');
    const base = workspacePrecheckPort({ git: real.git, workspace: { ...NO_PR, resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await base.baseFeatures({ repo, sha: raw('rev-parse', 'HEAD') })).toEqual({ lfs: true, submodules: false });
    await expect(base.baseFeatures({ repo, sha: SHA })).rejects.toMatchObject({ reason: 'git_failed', message: expect.stringContaining('git fsck') });
    const port = workspacePrecheckPort({ git: fakeGit({ 'lfs version': res(0, 'git-lfs/3.5') }), workspace: { ...NO_PR, resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await port.lfsAvailable('/r')).toBe(true);
    const noLfs = workspacePrecheckPort({ git: fakeGit({ 'lfs version': new Error('không có git-lfs') }), workspace: { ...NO_PR, resolveBase: async () => ({ baseSha: SHA, baseRef: 'main', stale: false }) } });
    expect(await noLfs.lfsAvailable('/r')).toBe(false);
  });
});

// Biến xác thực git chỉ truyền cho lệnh ra mạng (review #246 nit 1, F10 R5).
import { describe, expect, it } from 'vitest';
import type { ProcessResult, ProcessRunRequest, ProcessRunner } from '@aidev/contracts';
import { createGitClient, gitSubcommand, pinGit } from '../src/index.ts';

function recorder(): { runner: ProcessRunner; calls: ProcessRunRequest[] } {
  const calls: ProcessRunRequest[] = [];
  const ok: ProcessResult = { outcome: 'exited', exitCode: 0, stdout: '', stderr: '', truncated: false, durationMs: 1, treeKill: 'job-object' };
  return {
    calls,
    runner: {
      run: async (req) => {
        calls.push(req);
        return ok;
      },
      runShell: async () => ok,
    },
  };
}

describe('createGitClient: env theo lệnh', () => {
  it('F10 R2: gitSubcommand bỏ qua -c / -C và option dạng --x=', () => {
    expect(gitSubcommand(['-c', 'a=b', '--git-dir=/g', '--work-tree=/w', 'status', '-z'])).toBe('status');
    expect(gitSubcommand(['-C', 'push', 'fetch'])).toBe('fetch');
    expect(gitSubcommand(['--version'])).toBeUndefined();
  });

  it('AC-10-03, AC-10-17 (một phần: xác thực cho push / LFS): networkPassEnv chỉ cho lệnh ra mạng; passEnv cho mọi lệnh', async () => {
    const { runner, calls } = recorder();
    const git = createGitClient({ runner, gitPath: 'C:\\git.exe', emptyHooksDir: 'C:\\h', passEnv: ['GIT_CONFIG_GLOBAL'], networkPassEnv: ['SSH_AUTH_SOCK'] });
    const pinned = pinGit(git, 'C:\\wt', 'C:\\gd');
    for (const args of [['status'], ['add', '-A'], ['commit', '-m', 'push'], ['push', 'origin'], ['fetch'], ['ls-remote', 'origin'], ['lfs', 'push']]) {
      await git.run('C:\\r', args);
    }
    await pinned.run('C:\\r', ['diff']);
    await pinned.run('C:\\r', ['push', 'origin']);
    const env = calls.map((c) => c.passEnv);
    const all = ['GIT_CONFIG_GLOBAL'];
    const net = ['GIT_CONFIG_GLOBAL', 'SSH_AUTH_SOCK'];
    expect(env).toEqual([all, all, all, net, net, net, net, all, net]);
  });

  it('T-10-49: git luôn viết tiếng Anh, kể cả lệnh có biến riêng hoặc đã ghim', async () => {
    const { runner, calls } = recorder();
    const git = createGitClient({ runner, gitPath: 'C:\\git.exe', emptyHooksDir: 'C:\\h' });
    await git.run('C:\\r', ['status']);
    await git.run('C:\\r', ['status'], { env: { GIT_INDEX_FILE: 'i' } });
    await pinGit(git, 'C:\\wt', 'C:\\gd', 'C:\\common').run('C:\\r', ['status']);
    expect(calls.map((c) => c.setEnv)).toEqual([{ LC_MESSAGES: 'C' }, { LC_MESSAGES: 'C', GIT_INDEX_FILE: 'i' }, { LC_MESSAGES: 'C', GIT_COMMON_DIR: 'C:\\common' }]);
  });

  it('F10 R2: không có biến nào → không đặt passEnv', async () => {
    const { runner, calls } = recorder();
    const git = createGitClient({ runner, gitPath: 'C:\\git.exe', emptyHooksDir: 'C:\\h', networkPassEnv: ['GIT_ASKPASS'] });
    await git.run('C:\\r', ['status']);
    await git.run('C:\\r', ['push']);
    expect(calls.map((c) => c.passEnv)).toEqual([undefined, ['GIT_ASKPASS']]);
  });
});

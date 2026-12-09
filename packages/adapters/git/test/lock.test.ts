// S6: INV-19 — mutex theo repo, không bao giờ xoá `.lock`, thử lại 1/2/4 s (02 §14.1).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCK_RETRY_DELAYS_MS, RepoMutex, WorkspaceError } from '../src/index.ts';
import { makeKit, repoWithRemote, write } from './helpers.ts';

const win = process.platform === 'win32';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('RepoMutex', () => {
  it('INV-19: cùng khoá chạy tuần tự FIFO, khác khoá chạy song song', async () => {
    const m = new RepoMutex();
    const active = new Map<string, number>();
    let maxSame = 0;
    let maxAll = 0;
    const order: number[] = [];
    const job = (key: string, i: number) =>
      m.run(key, async () => {
        active.set(key, (active.get(key) ?? 0) + 1);
        maxSame = Math.max(maxSame, active.get(key) ?? 0);
        maxAll = Math.max(maxAll, [...active.values()].reduce((a, b) => a + b, 0));
        await sleep(15);
        if (key === 'a') order.push(i);
        active.set(key, (active.get(key) ?? 1) - 1);
      });
    await Promise.all([0, 1, 2, 3].flatMap((i) => [job('a', i), job('b', i)]));
    expect(maxSame).toBe(1);
    expect(maxAll).toBe(2);
    expect(order).toEqual([0, 1, 2, 3]);
  });

  it('lỗi trong fn vẫn nhả khoá; huỷ khi đang chờ thì bỏ chờ; chờ lâu → onWait', async () => {
    const m = new RepoMutex();
    await expect(m.run('k', () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    let release!: () => void;
    const holder = m.run('k', () => new Promise<void>((r) => (release = r)));
    const ac = new AbortController();
    const waited: number[] = [];
    const waiter = m.run('k', async () => 'never', { signal: ac.signal, onWait: (ms) => waited.push(ms), warnAfterMs: 20 });
    await sleep(60);
    expect(waited.length).toBe(1);
    ac.abort();
    await expect(waiter).rejects.toThrow(/aborted/);
    release();
    await holder;
    expect(await m.run('k', async () => 'ok')).toBe('ok');
  });

  it('mặc định thử lại sau 1 s, 2 s, 4 s (02 §14.1)', () => {
    expect(LOCK_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 4_000]);
  });
});

describe.runIf(win)('file .lock của process ngoài (AC-10-11)', { timeout: 60_000 }, () => {
  it('INV-19: index.lock giả → thử lại 3 lần rồi lock_busy; file .lock vẫn còn nguyên', async () => {
    const retries: number[] = [];
    const { git, ws } = makeKit({ lockRetryDelaysMs: [10, 20, 40], onLockRetry: (n) => retries.push(n) });
    const { root, repo, base } = await repoWithRemote(git);
    const wt = path.join(root, 'wt');
    await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/lock', startSha: base });
    const gitDir = await git.out(wt, ['rev-parse', '--absolute-git-dir']);
    const lock = path.join(gitDir, 'index.lock');
    fs.writeFileSync(lock, 'process ngoài');
    write(wt, { 'a.txt': 'a' });
    const err = await ws.commitAll({ worktree: wt, message: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkspaceError);
    expect((err as WorkspaceError).reason).toBe('lock_busy');
    expect(retries).toEqual([1, 2, 3]);
    expect(fs.readFileSync(lock, 'utf8')).toBe('process ngoài');
    // Process ngoài nhả khoá → lần sau thành công.
    fs.rmSync(lock);
    expect((await ws.commitAll({ worktree: wt, message: 'x' })).sha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('INV-19 (rút gọn, bản đầy đủ ở test:slow): 2 worktree song song, mỗi cái 2 commit → không lỗi .lock, fsck sạch', async () => {
    const { git, ws } = makeKit({ lockRetryDelaysMs: [] });
    const { root, repo, base } = await repoWithRemote(git);
    await Promise.all(
      [1, 2].map(async (n) => {
        const wt = path.join(root, `wt ${n}`);
        await ws.addWorktree({ repo, path: wt, branch: `aidev/s6/p${n}`, startSha: base });
        for (let c = 0; c < 2; c++) {
          write(wt, { [`f${n}.txt`]: `${n}-${c}` });
          await ws.commitAll({ worktree: wt, message: `${n}-${c}` });
        }
      }),
    );
    expect((await git.run(repo, ['fsck', '--no-progress'])).exitCode).toBe(0);
  });
});

// Khoá repo trong engine (INV-19) + thử lại khi gặp `.lock` của process ngoài (02 §14.1). Spike S6.
import type { AbortSignalLike } from '@aidev/contracts';
import { GitCommandError, WorkspaceError } from './git.ts';

/** 02 §14.1: thử lại 3 lần sau 1 s, 2 s, 4 s rồi `failed: workspace_error`. */
export const LOCK_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000];
/** 02 §14.1: chờ khoá quá 60 s → event `repo_lock_wait`, vẫn chờ tiếp. */
export const LOCK_WAIT_WARN_MS = 60_000;

const LOCK_ERROR = /Unable to create '[^'\n]*\.lock'|\.lock': File exists|could not lock config file|cannot lock ref/i;

/** Lỗi do file `.lock` của process khác (IDE, git của người dùng). */
export function isGitLockError(e: unknown): boolean {
  return e instanceof GitCommandError && e.result.outcome === 'exited' && LOCK_ERROR.test(e.result.stderr);
}

function delay(ms: number, signal?: AbortSignalLike): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const onAbort = (): void => {
      clearTimeout(t);
      reject(new Error('aborted'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Chạy `fn`; gặp lỗi `.lock` thì chờ theo `delays` rồi thử lại. Hết lượt → {@link WorkspaceError} `lock_busy`.
 * **Không bao giờ** xoá file `.lock` (INV-19).
 */
export async function withLockRetry<T>(
  fn: () => Promise<T>,
  delays: readonly number[] = LOCK_RETRY_DELAYS_MS,
  signal?: AbortSignalLike,
  onRetry?: (attempt: number, e: unknown) => void,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!isGitLockError(e)) throw e;
      const wait = delays[attempt];
      if (wait === undefined) {
        throw new WorkspaceError('lock_busy', `File .lock do process khác giữ sau ${attempt + 1} lần thử: ${(e as Error).message}`);
      }
      onRetry?.(attempt + 1, e);
      await delay(wait, signal);
    }
  }
}

export interface AcquireOptions {
  signal?: AbortSignalLike | undefined;
  /** Gọi một lần khi đã chờ quá `warnAfterMs` (event `repo_lock_wait`). */
  onWait?: (waitedMs: number) => void;
  warnAfterMs?: number;
}

/** Mutex theo khoá (đường dẫn chuẩn của thư mục `.git` chung). FIFO; huỷ thì bỏ chờ. */
export class RepoMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>, opts: AcquireOptions = {}): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const tail = prev.then(() => mine);
    this.tails.set(key, tail);
    try {
      await this.waitTurn(prev, opts);
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  private waitTurn(prev: Promise<void>, opts: AcquireOptions): Promise<void> {
    const started = Date.now();
    return new Promise<void>((resolve, reject) => {
      const warn = setTimeout(() => opts.onWait?.(Date.now() - started), opts.warnAfterMs ?? LOCK_WAIT_WARN_MS);
      const onAbort = (): void => {
        clearTimeout(warn);
        reject(new Error('aborted while waiting for repo lock'));
      };
      if (opts.signal?.aborted) return onAbort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      void prev.then(() => {
        clearTimeout(warn);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }
}

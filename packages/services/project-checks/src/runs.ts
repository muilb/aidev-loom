// Các lần Self-test và Chạy thử đang chạy, theo project: nút Dừng (F08 R7, R15) dừng mọi lần chạy của project đó.
export interface CheckRuns {
  /** Chạy `fn` với tín hiệu dừng của riêng lần chạy này. */
  run<T>(projectId: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** Dừng các lần đang chạy; `false` = không có gì đang chạy. */
  cancel(projectId: string): boolean;
}

export function createCheckRuns(): CheckRuns {
  const active = new Map<AbortController, string>();
  return {
    async run(projectId, fn) {
      const stop = new AbortController();
      active.set(stop, projectId);
      try {
        return await fn(stop.signal);
      } finally {
        active.delete(stop);
      }
    },
    cancel(projectId) {
      const mine = [...active].filter(([stop, id]) => id === projectId && !stop.signal.aborted);
      for (const [stop] of mine) stop.abort();
      return mine.length > 0;
    },
  };
}

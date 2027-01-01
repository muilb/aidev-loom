// Phần chung của hai lần so cấu hình git trong một bước: quanh lượt agent (`git-config-guard.ts`) và quanh lệnh check (`origin-guard.ts`).
import type { GitConfigEnforceResult, GitConfigErrorCause } from '@aidev/contracts';

/** Vì sao bước bị dừng: agent hay lệnh check đổi cấu hình git, hoặc không kiểm được (chụp / so lỗi, vượt trần). */
export interface GitConfigFailure {
  cause: GitConfigErrorCause;
  message: string;
  /** Kết quả so (khi so được). */
  result?: GitConfigEnforceResult;
}

export const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Mô tả cho dev (không chứa bí mật: khoá đã che subsection URL, không có giá trị). */
export function describeChanges(who: string, r: GitConfigEnforceResult): string {
  const all = r.changes.every((c) => c.restored);
  const keys = r.changes.slice(0, 10).map((c) => `${c.scope === 'global' ? '(toàn cục) ' : ''}${c.key || c.file}`).join(', ');
  const more = r.changes.length > 10 || r.truncated ? ', …' : '';
  return `${who} đổi cấu hình git trong lúc chạy (${all ? 'đã khôi phục' : 'chưa khôi phục hết, dev cần tự xem'}): ${keys}${more}`;
}

/** Một giá trị dùng chung cho các lượt cùng lúc: `open` trước lượt đầu, `close` sau lượt cuối. Lượt tới lúc đang `close` thì chờ xong rồi mới `open` lại. */
export function shared<T>(open: () => Promise<T>, close: (v: T) => Promise<void>) {
  let running = 0;
  let value: Promise<T> | null = null;
  let closing: Promise<void> | null = null;
  const end = async (v: Promise<T>): Promise<void> => {
    try {
      await close(await v);
    } finally {
      value = closing = null;
    }
  };
  return {
    async use<R>(fn: (v: T) => Promise<R>): Promise<R> {
      // Từ lúc thấy không còn `closing` tới `running++` không được `await`.
      while (closing) await closing;
      running++;
      const mine = (value ??= open());
      try {
        return await fn(await mine);
      } finally {
        running--;
        if (running === 0) await (closing = end(mine));
      }
    },
  };
}

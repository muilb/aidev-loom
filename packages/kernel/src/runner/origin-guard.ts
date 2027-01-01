// So địa chỉ `origin` trước và sau lệnh check (F10 R2b, AC-10-72).
// Chỉ tính khi địa chỉ thật sự đổi, vì công cụ của project có thể ghi khoá khác một cách bình thường. Không lưu gì vào DB.
import type { SessionWorktreePort } from '../session/worktree-port.ts';
import { describeChanges, errMessage, type GitConfigFailure, shared } from './config-compare.ts';
import type { StepGateways } from './step-type.ts';

export interface OriginGuard {
  /** Bọc gateway check của bước; đã có lỗi thì các lệnh sau không chạy. */
  wrap(checks: StepGateways['checks']): StepGateways['checks'];
  failure(): GitConfigFailure | null;
}

export function createOriginGuard(port: Pick<SessionWorktreePort, 'watchOrigin'>, pinned: () => { path: string; gitDir: string }): OriginGuard {
  let failed: GitConfigFailure | null = null;
  const unchecked = (when: string, err: unknown): null => {
    failed = { cause: 'git_config_unchecked', message: `Không kiểm được địa chỉ origin ${when} lệnh check: ${errMessage(err)}` };
    return null;
  };
  /** Lệnh chạy cùng lúc dùng chung một lần so; null = không được chạy. */
  const watch = shared(
    async () => {
      if (failed) return null;
      try {
        return (await port.watchOrigin?.(pinned())) ?? null;
      } catch (err) {
        return unchecked('trước', err);
      }
    },
    async (settle) => {
      const result = (await settle?.().catch((err: unknown) => unchecked('sau', err))) ?? null;
      if (result === null) return;
      if (result.changes.length === 0) unchecked('sau', 'địa chỉ đã đổi mà không thấy khoá nào đổi');
      else failed = { cause: 'git_config_changed', message: describeChanges('Lệnh check', result), result };
    },
  );
  return {
    wrap: (checks) => (port.watchOrigin === undefined ? checks : {
      ...checks,
      run: (req, signal) => watch.use((settle) => (settle ? checks.run(req, signal) : Promise.reject(new Error(failed?.message ?? '')))),
    }),
    failure: () => failed,
  };
}

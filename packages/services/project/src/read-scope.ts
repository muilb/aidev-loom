// Phạm vi đọc hiệu lực của project (F12 R15, R2c; 02 §7.3, §12.1; T-06-49): giá trị project ghi đè, không có thì theo app, rồi
// siết theo `min_read_scope` của nhóm. engine-host nối hàm này vào `KernelRuntime.readScope` và tầng project của `resolveAgent`.
import type { Db } from '@aidev/contracts';
import type { ReadScopeInfo } from '@aidev/kernel';
import type { ConfigGitPort } from '@aidev/service-config';
import { createProjectStore } from './store.ts';
import { readTeamLock } from './team-lock.ts';

export interface ReadScopeDeps {
  db: Db;
  /** Vắng (chưa nối git) → không biết nhóm bắt gì → project luôn là `worktree`. */
  config?: ConfigGitPort | undefined;
  /** `security.readScope` cấp app, đọc mỗi lần. */
  app(): ReadScopeInfo['readScope'];
}

/** `null` = không project (theo app). Project không còn, hoặc không đọc được ràng buộc nhóm → chỉ worktree. */
export function createProjectReadScope(d: ReadScopeDeps): (projectId: string | null) => Promise<ReadScopeInfo> {
  const store = createProjectStore(d.db);
  const wanted = (projectId: string): ReadScopeInfo => {
    const s = store.getActive(projectId)?.meta.settings;
    return s ? { readScope: s.readScope ?? d.app(), readAllow: s.readAllow } : { readScope: 'worktree', readAllow: [] };
  };
  return async (projectId) => {
    if (projectId === null) return { readScope: d.app(), readAllow: [] };
    const row = store.getActive(projectId);
    // Ràng buộc chỉ siết: đã là `worktree` thì không cần đọc git.
    if (!row || wanted(projectId).readScope === 'worktree') return wanted(projectId);
    const lock = d.config ? await readTeamLock(d.config, row) : null;
    const open = lock !== null && !lock.unreadable && lock.restrict.minReadScope === undefined;
    // Đọc lại cài đặt sau `await`: có thể vừa bị siết trong lúc đọc git.
    const now = wanted(projectId);
    return open ? now : { ...now, readScope: 'worktree' };
  };
}

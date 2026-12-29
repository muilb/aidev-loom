// Phạm vi đọc hiệu lực của project (F12 R15, R2c; 02 §7.3, §12.1; T-06-49): giá trị project ghi đè, không có thì theo app, rồi
// siết theo `min_read_scope` của nhóm. engine-host nối hàm này vào `KernelRuntime.readScope` và tầng project của `resolveAgent`.
// Cờ `allowUnscopedProviders` (F12 R16, T-06-32) đi cùng giá trị này để mọi nơi đọc một nguồn; nhóm cấm → như chưa bật.
import type { Db } from '@aidev/contracts';
import { type ReadScopeInfo, teamReadScope } from '@aidev/kernel';
import type { ConfigGitPort } from '@aidev/service-config';
import { createProjectStore } from './store.ts';
import { readTeamLock, STRICTEST } from './team-lock.ts';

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
    if (!s) return { readScope: 'worktree', readAllow: [] };
    return { readScope: s.readScope ?? d.app(), readAllow: s.readAllow, ...(s.allowUnscopedProviders ? { allowUnscoped: true } : {}) };
  };
  return async (projectId) => {
    if (projectId === null) return { readScope: d.app(), readAllow: [] };
    const row = store.getActive(projectId);
    // Ràng buộc chỉ siết: đã chặt nhất thì không cần đọc git.
    const first = wanted(projectId);
    if (!row || (first.readScope === 'worktree' && !first.allowUnscoped)) return first;
    const lock = d.config ? await readTeamLock(d.config, row) : null;
    // Đọc lại cài đặt sau `await`: có thể vừa bị siết trong lúc đọc git.
    return teamReadScope(wanted(projectId), lock !== null && !lock.unreadable ? lock.restrict : STRICTEST);
  };
}

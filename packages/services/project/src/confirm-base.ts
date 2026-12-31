// Hỏi lại branch mặc định của `origin` cho project thêm lúc nó không trả lời (F12 R3, T-12-69). Chỉ ghi lời nhắc, không đổi branch base.
import type { KernelServices } from '@aidev/kernel';
import { isBranchName } from '@aidev/service-config';
import type { RepoInspector } from './repo-port.ts';
import type { ProjectRow, ProjectStore } from './store.ts';

/** Hỏi một lần cho tới khi được trả lời; project không cần hỏi thì không gọi mạng. `false` = `origin` vẫn chưa trả lời. */
export async function confirmBase(
  services: Pick<KernelServices, 'db'>, store: ProjectStore, repo: Pick<RepoInspector, 'remoteDefault'>, row: ProjectRow,
): Promise<boolean> {
  if (!row.meta.baseUnconfirmed) return true;
  const { reachable, branch } = await repo.remoteDefault(row.path);
  if (!reachable) return false;
  // Người dùng có thể vừa tự chọn branch trong lúc chờ: khi đó không nhắc nữa.
  services.db.tx(() => store.patch(row.id, ({ meta }) => {
    if (!meta.baseUnconfirmed) return {};
    return { baseUnconfirmed: false, suggestedBase: branch !== null && branch !== meta.baseBranch && isBranchName(branch) ? branch : null };
  }));
  return true;
}

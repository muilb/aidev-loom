// Hỏi lại branch mặc định của `origin` cho project thêm lúc nó không trả lời (F12 R3, T-12-69). Chỉ ghi lời nhắc, không đổi branch base.
import type { KernelServices } from '@aidev/kernel';
import { usableBranch } from './branch.ts';
import type { RepoInspector } from './repo-port.ts';
import type { ProjectRow, ProjectStore } from './store.ts';

/** Hỏi một lần cho tới khi được trả lời; project không cần hỏi thì không gọi mạng. */
export async function confirmBase(
  services: Pick<KernelServices, 'db'>, store: ProjectStore, repo: Pick<RepoInspector, 'remoteDefault'>, row: ProjectRow,
): Promise<void> {
  if (!row.meta.baseUnconfirmed) return;
  const { reachable, branch } = await repo.remoteDefault(row.path);
  if (!reachable) return;
  const found = usableBranch(branch);
  // Người dùng có thể vừa tự chọn branch trong lúc chờ: khi đó không nhắc nữa.
  services.db.tx(() => store.patch(row.id, ({ meta }) => {
    if (!meta.baseUnconfirmed) return {};
    return { baseUnconfirmed: false, suggestedBase: found === meta.baseBranch ? null : found };
  }));
}

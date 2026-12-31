// Hỏi lại branch mặc định của `origin` cho project thêm lúc nó không trả lời (F12 R3, T-12-69). Chỉ ghi lời nhắc, không đổi branch base.
import type { KernelServices } from '@aidev/kernel';
import { usableBranch } from './branch.ts';
import type { RepoInspector } from './repo-port.ts';
import type { ProjectRow, ProjectStore } from './store.ts';

/**
 * Hỏi một lần cho tới khi được trả lời; project không cần hỏi thì không gọi mạng. `fetched`: gọi lúc tạo session, ngay sau khi fetch được. Khi đó
 * không có câu trả lời nghĩa là `origin` luôn chậm: nhớ lại để các session sau không phải chờ thêm.
 */
export async function confirmBase(
  services: Pick<KernelServices, 'db'>, store: ProjectStore, repo: Pick<RepoInspector, 'remoteDefault'>, row: ProjectRow, fetched = false,
): Promise<void> {
  if (!row.meta.baseUnconfirmed || (fetched && row.meta.baseAskSlow)) return;
  const { reachable, branch } = await repo.remoteDefault(row.path);
  if (!reachable) {
    if (fetched) services.db.tx(() => store.patch(row.id, () => ({ baseAskSlow: true })));
    return;
  }
  const found = usableBranch(branch);
  // Người dùng có thể vừa tự chọn branch trong lúc chờ: khi đó không nhắc nữa.
  services.db.tx(() => store.patch(row.id, ({ meta }) => {
    if (!meta.baseUnconfirmed) return {};
    return { baseUnconfirmed: false, suggestedBase: found === meta.baseBranch ? null : found };
  }));
}

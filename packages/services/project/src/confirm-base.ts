// Hỏi lại branch mặc định của `origin` cho project thêm lúc nó không trả lời (F12 R3, T-12-69). Chỉ ghi lời nhắc, không đổi branch base.
import type { KernelServices } from '@aidev/kernel';
import { usableBranch } from './branch.ts';
import type { RepoInspector } from './repo-port.ts';
import type { ProjectRow, ProjectStore } from './store.ts';

type Ask = Pick<RepoInspector, 'remoteDefault'>;

/** Hỏi cho tới khi được trả lời; project không cần hỏi thì không gọi mạng. `background`: hỏi ngầm, dừng khi tín hiệu huỷ. */
export async function confirmBase(services: Pick<KernelServices, 'db'>, store: ProjectStore, repo: Ask, row: ProjectRow, background?: AbortSignal): Promise<void> {
  if (!row.meta.baseUnconfirmed) return;
  const { reachable, branch } = await repo.remoteDefault(row.path, background);
  if (!reachable || background?.aborted) return;
  const found = usableBranch(branch);
  // Người dùng có thể vừa tự chọn branch trong lúc chờ: khi đó không nhắc nữa.
  services.db.tx(() => store.patch(row.id, ({ meta }) => {
    if (!meta.baseUnconfirmed) return {};
    return { baseUnconfirmed: false, suggestedBase: found === meta.baseBranch ? null : found };
  }));
}

/** Hỏi ngầm lúc tạo session: không ai phải chờ, mỗi lúc một lần cho một project, lỗi thì để session sau hỏi lại. `closing`: app đang tắt. */
export function backgroundConfirm(services: Pick<KernelServices, 'db'>, store: ProjectStore, repo: Partial<Ask> = {}, closing: AbortSignal = new AbortController().signal) {
  const asking = new Set<string>();
  return (row: ProjectRow): void => {
    const { remoteDefault } = repo;
    if (!remoteDefault || asking.has(row.id)) return;
    asking.add(row.id);
    void confirmBase(services, store, { remoteDefault }, row, closing).catch(() => undefined).finally(() => asking.delete(row.id));
  };
}

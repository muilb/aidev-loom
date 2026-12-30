// Gỡ project khỏi app thì bỏ luôn bản sao bảng và bản nháp kế hoạch của nó trên máy này (F12 R4, F17 R24, R37). Dữ liệu trên trạm không đổi.
import type { KernelRouter } from '@aidev/kernel';
import type { PlanStore } from '@aidev/service-board-plan';
import type { BoardCache } from './cache.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps } from './ports.ts';

/** Trả hàm ngừng nghe. */
export function dropRemovedProjects({ bus }: Pick<KernelRouter['services'], 'bus'>, deps: BoardDeps, { cache, plans, mirror }: { cache: BoardCache; plans: PlanStore; mirror: Mirror }): () => void {
  // App tắt ngang ngay sau khi gỡ thì lần đó chưa kịp bỏ.
  const inApp = (id: string): boolean => deps.projects.get(id) !== undefined;
  cache.prune(inApp);
  plans.prune(inApp);
  return bus.subscribe((events) => {
    for (const e of events) {
      if (e.type !== 'project_removed') continue;
      const { projectId } = e.payload as { projectId: string };
      // Ngừng nghe trước: bảng đang tải dở về sau đó không được ghi lại.
      mirror.close(projectId);
      cache.forget(projectId);
      plans.forget(projectId);
    }
  });
}

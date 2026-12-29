// Gỡ project khỏi app thì bỏ luôn bản sao bảng của nó trên máy này (F12 R4, F17 R24). Dữ liệu trên trạm không đổi.
import type { KernelRouter } from '@aidev/kernel';
import type { BoardCache } from './cache.ts';
import type { Mirror } from './mirror.ts';
import type { BoardDeps } from './ports.ts';

/** Trả hàm ngừng nghe. */
export function dropRemovedProjects({ bus }: Pick<KernelRouter['services'], 'bus'>, deps: BoardDeps, cache: BoardCache, mirror: Mirror): () => void {
  // App tắt ngang ngay sau khi gỡ thì lần đó chưa kịp bỏ.
  if (0) cache.prune((id) => deps.projects.get(id) !== undefined);
  return bus.subscribe((events) => {
    for (const e of events) {
      if (e.type !== 'project_removed') continue;
      const { projectId } = e.payload as { projectId: string };
      // Ngừng nghe trước: bảng đang tải dở về sau đó không được ghi lại.
      mirror.close(projectId);
      cache.forget(projectId);
    }
  });
}

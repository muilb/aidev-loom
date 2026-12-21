// Phạm vi đọc hiệu lực (02 §7.3, §12.1; T-06-49): một nguồn `rt.readScope` cho guard của lượt agent, `project.files`, "Thử
// guard". Session chỉ có thể bị siết so với lúc tạo: nới cài đặt chỉ áp cho session mới (INV-04), siết áp từ lượt kế tiếp.
import type { Snapshot } from '../runner/snapshot.ts';
import type { KernelRuntime, ReadScopeInfo } from './runtime.ts';

const STRICT: ReadScopeInfo = { readScope: 'worktree', readAllow: [] };

/** Giá trị hiện tại; chưa nối hoặc đọc lỗi → chỉ worktree. */
export async function currentReadScope(rt: Pick<KernelRuntime, 'readScope' | 'onError'>, projectId: string | null): Promise<ReadScopeInfo> {
  try {
    return (await rt.readScope?.(projectId)) ?? STRICT;
  } catch (err) {
    rt.onError?.(err);
    return STRICT;
  }
}

/**
 * Phạm vi của một lượt: phần chung của giá trị hiện tại, giá trị lúc tạo session và ràng buộc nhóm trong snapshot (đọc ở
 * commit cấu hình của chính session). Snapshot trước T-06-49 không có giá trị lúc tạo → chỉ xét hai phần kia.
 */
export async function sessionReadScope(
  rt: Pick<KernelRuntime, 'readScope' | 'onError'>, snap: Pick<Snapshot, 'readScope' | 'team'>, projectId: string | null,
): Promise<ReadScopeInfo> {
  const now = await currentReadScope(rt, projectId);
  const then = snap.readScope;
  const locked = then?.readScope === 'worktree' || snap.team?.restrict.minReadScope === 'worktree';
  return {
    readScope: locked ? 'worktree' : now.readScope,
    readAllow: then?.readScope === 'worktree' ? now.readAllow.filter((p) => then.readAllow.includes(p)) : now.readAllow,
  };
}

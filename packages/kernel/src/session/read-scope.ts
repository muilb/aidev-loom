// Phạm vi đọc hiệu lực (02 §7.3, §12.1; T-06-49): một nguồn `rt.readScope` cho guard của lượt agent, `project.files`, "Thử
// guard". Session chỉ có thể bị siết so với lúc tạo: nới cài đặt chỉ áp cho session mới (INV-04), siết áp từ lượt kế tiếp.
import type { ProviderManifest, TeamRestrict } from '@aidev/contracts';
import type { Snapshot } from '../runner/snapshot.ts';
import type { KernelRuntime, ReadScopeInfo } from './runtime.ts';

/** Chỉ đọc trong thư mục của session, không có đường dẫn cho thêm. */
export const STRICT: ReadScopeInfo = { readScope: 'worktree', readAllow: [] };

type Scope = Pick<ReadScopeInfo, 'readScope' | 'allowUnscoped'>;
type Reader = Pick<ProviderManifest, 'id' | 'capabilities'>;

/** Phạm vi cho provider không ép được phạm vi đọc chạy (02 §7.3). */
const open = (s: Scope): boolean => s.readScope === 'unrestricted' || s.allowUnscoped === true;
const enforced = (m: Reader): boolean => m.capabilities.readScope === 'enforced';

/**
 * Luật duy nhất cho provider không ép được phạm vi đọc (02 §7.2, §7.3; T-06-32): resolve, `chat.setAgent`, thử model và lúc mở
 * lượt đều hỏi hàm này. Trả lý do; null = được chạy.
 */
export function scopeRefusal(scope: Scope, m: Reader): string | null {
  return enforced(m) || open(scope) ? null
    : `${m.id} không ép được phạm vi đọc nên không chạy khi chỉ cho đọc trong worktree; muốn dùng: bật "provider không ép được phạm vi đọc" ở Projects › Bảo mật (nhóm có thể cấm) rồi tạo session mới`;
}

/** Được chạy ở `worktree` chỉ nhờ `allowUnscoped` → session cần nhãn cảnh báo (AC-06-18). */
export const runsUnscoped = (scope: Scope, m: Reader): boolean => !enforced(m) && scope.readScope === 'worktree' && scope.allowUnscoped === true;

/** Áp ràng buộc nhóm lên phạm vi đọc: chỉ siết (02 §12.1). */
export function teamReadScope<S extends Scope>(s: S, restrict: TeamRestrict): S {
  const { allowUnscoped, ...rest } = s;
  return {
    ...rest, ...(restrict.minReadScope === 'worktree' ? { readScope: 'worktree' } : {}),
    ...(allowUnscoped === true && restrict.allowUnscopedProviders !== false ? { allowUnscoped } : {}),
  } as S;
}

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
 * `allowUnscoped`: cả lúc tạo và hiện tại đều phải cho provider đó chạy, không biết lúc tạo → không.
 */
export async function sessionReadScope(
  rt: Pick<KernelRuntime, 'readScope' | 'onError'>, snap: Pick<Snapshot, 'readScope' | 'team'>, projectId: string | null,
): Promise<ReadScopeInfo> {
  const team = snap.team?.restrict ?? {};
  const now = teamReadScope(await currentReadScope(rt, projectId), team);
  const then = snap.readScope;
  const readScope = then?.readScope === 'worktree' ? 'worktree' : now.readScope;
  return {
    readScope,
    readAllow: then?.readScope === 'worktree' ? now.readAllow.filter((p) => then.readAllow.includes(p)) : now.readAllow,
    ...(readScope === 'worktree' && open(now) && then && open(teamReadScope(then, team)) ? { allowUnscoped: true } : {}),
  };
}

// Logic thuần của tab Agent (F12 R6b, R6c; T-12-29) trên `roles.list({projectId})` và ghi đè đã lưu của project.
import type { AgentRef, RoleAssignment, RoleListItem } from '@aidev/contracts';

export const ROLES_FILE = '.aidev/roles.yaml';

export type RoleOverrides = Partial<Record<string, RoleAssignment>>;

/** Mỗi id một dòng: vai trò của project thay vai trò cấp app cùng id (01 §3.3), giữ thứ tự của engine. */
export function effectiveRoles(items: readonly RoleListItem[]): RoleListItem[] {
  const own = new Map(items.filter((i) => i.source === 'project').map((i) => [i.id, i]));
  return items.filter((i) => i.source === 'project' || !own.has(i.id));
}

/** Chuỗi đang dùng khi project không ghi đè vai trò này, và chuỗi đó từ đâu (cùng thứ tự với `resolveAgent`, 02 §7.2). */
export function inheritedChain(role: RoleListItem, items: readonly RoleListItem[], overrides: RoleOverrides): { chain: readonly AgentRef[]; from: 'app' | 'role' | 'base' } {
  if (role.source === 'builtin') return { chain: role.chain ?? [], from: 'app' };
  if (role.chain) return { chain: role.chain, from: 'role' };
  const base = overrides[role.base]?.chain ?? items.find((i) => i.id === role.base && i.source === 'builtin')?.chain;
  return { chain: base ?? [], from: 'base' };
}

/**
 * Giá trị gửi khi lưu chuỗi. Engine dùng nguyên bản ghi đè thay cho bản cấp app của vai trò gốc, nên lần ghi đè đầu chép
 * theo `diversity` / `onUnavailable` đang dùng: sửa chuỗi không được âm thầm đổi hai thuộc tính này. Vai trò tuỳ chỉnh thì
 * engine tự lấy phần vắng từ định nghĩa vai trò.
 */
export function overrideWith(chain: AgentRef[], role: RoleListItem, current: RoleAssignment | undefined): RoleAssignment {
  if (current) return { ...current, chain };
  if (role.source !== 'builtin') return { chain };
  return { chain, ...(role.diversity ? { diversity: role.diversity } : {}), ...(role.onUnavailable ? { onUnavailable: role.onUnavailable } : {}) };
}

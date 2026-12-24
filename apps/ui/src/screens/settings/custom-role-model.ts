// Logic thuần của vai trò tuỳ chỉnh ở Settings › Agent (F12 R6c, 01 §3.3; T-12-35) trên `roles.list({})` và `role.save`.
import { AGENT_ROLES, agentSteps, CustomRoleIdSchema, type AgentRef, type AgentRole, type RoleDefinition, type RoleListItem, type Workflow } from '@aidev/contracts';

/** Lỗi ô id: sai dạng `[a-z][a-z0-9-]{1,30}`, trùng vai trò gốc, trùng vai trò tuỳ chỉnh cấp app đã có. */
export type RoleIdProblem = 'format' | 'builtin' | 'taken';

export function roleIdProblem(id: string, items: readonly RoleListItem[]): RoleIdProblem | null {
  if ((AGENT_ROLES as readonly string[]).includes(id)) return 'builtin';
  if (!CustomRoleIdSchema.safeParse(id).success) return 'format';
  // Vai trò của project cùng id là bản ghi đè bản app (nhãn "ghi đè"), không chặn tạo bản app.
  return items.some((i) => i.id === id && i.source !== 'project') ? 'taken' : null;
}

/** Nội dung hộp "Thêm vai trò". `chain` rỗng = dùng chuỗi của vai trò gốc. */
export interface RoleForm {
  id: string;
  label: string;
  description: string;
  base: AgentRole;
  chain: readonly AgentRef[];
  diversity?: RoleDefinition['diversity'] | undefined;
  onUnavailable?: RoleDefinition['onUnavailable'] | undefined;
}

export const EMPTY_ROLE_FORM: RoleForm = { id: '', label: '', description: '', base: 'implementer', chain: [] };

/** Hộp gửi được: id hợp lệ, có nhãn, mọi dòng chuỗi có provider và model. */
export const formValid = (f: RoleForm, items: readonly RoleListItem[]) =>
  f.id !== '' && roleIdProblem(f.id, items) === null && f.label.trim() !== '' && f.chain.every((r) => r.provider !== '' && r.model.trim() !== '');

/** Định nghĩa gửi `role.save`: bỏ phần trống; `diversity` chỉ khi base là `reviewer` (01 §3.3). */
export function toDefinition(f: RoleForm): RoleDefinition {
  const description = f.description.trim();
  return {
    id: f.id,
    base: f.base,
    label: f.label.trim(),
    ...(description !== '' ? { description } : {}),
    ...(f.chain.length > 0 ? { chain: f.chain.map((r) => ({ ...r, model: r.model.trim() })) } : {}),
    ...(f.base === 'reviewer' && f.diversity ? { diversity: f.diversity } : {}),
    ...(f.onUnavailable ? { onUnavailable: f.onUnavailable } : {}),
  };
}

/**
 * Định nghĩa của một vai trò cấp app đọc từ `roles.list`, đổi một phần rồi lưu lại: `chain` = `null` → bỏ chuỗi riêng (dùng
 * chuỗi của vai trò gốc), vắng → giữ chuỗi đang có.
 */
export function definitionOf(item: RoleListItem, patch: { chain?: AgentRef[] | null } & Pick<RoleDefinition, 'diversity' | 'onUnavailable'> = {}): RoleDefinition {
  const chain = patch.chain === undefined ? item.chain : patch.chain;
  const diversity = patch.diversity ?? item.diversity;
  const onUnavailable = patch.onUnavailable ?? item.onUnavailable;
  return {
    id: item.id,
    base: item.base,
    label: item.label ?? item.id,
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(chain ? { chain } : {}),
    ...(item.base === 'reviewer' && diversity ? { diversity } : {}),
    ...(onUnavailable ? { onUnavailable } : {}),
  };
}

/** Vai trò tuỳ chỉnh cấp app có vai trò gốc `base` (hiện lồng dưới vai trò gốc đó). */
export const customRolesOf = (base: AgentRole, items: readonly RoleListItem[]) => items.filter((i) => i.source === 'app' && i.base === base);

/** Workflow có bước `agent` dùng vai trò `id` (cùng cách đếm `workflowsUsing` của engine, T-12-19). */
export const usesRole = (workflow: Pick<Workflow, 'steps'>, id: string) => agentSteps(workflow).some((s) => s.with.role === id);

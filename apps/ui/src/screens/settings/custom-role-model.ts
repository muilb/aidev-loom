// Logic thuần của vai trò tuỳ chỉnh ở Settings › Agent (F12 R6c, 01 §3.3; T-12-35) trên `roles.list({})` và `role.save`.
import { AGENT_ROLES, agentSteps, CustomRoleIdSchema, type AgentRef, type AgentRole, type ApiError, type RoleDefinition, type RoleLabel, type RoleListItem, type Workflow } from '@aidev/contracts';

/** Lỗi ô id: sai dạng `[a-z][a-z0-9-]{1,30}`, trùng vai trò gốc, trùng vai trò tuỳ chỉnh cấp app đã có. */
export type RoleIdProblem = 'format' | 'builtin' | 'taken';

export function roleIdProblem(id: string, items: readonly RoleListItem[]): RoleIdProblem | null {
  if ((AGENT_ROLES as readonly string[]).includes(id)) return 'builtin';
  if (!CustomRoleIdSchema.safeParse(id).success) return 'format';
  // Vai trò của project cùng id là bản ghi đè bản app (nhãn "ghi đè"), không chặn tạo bản app.
  return items.some((i) => i.id === id && i.source !== 'project') ? 'taken' : null;
}

/** Hai ô nhãn VI / JA (Q7 của plan F12, Owner 24/12: chỉ cần một trong hai ô). */
export interface LabelFields {
  labelVi: string;
  labelJa: string;
}

/** Ô nhãn từ nhãn đã lưu: nhãn chuỗi (dạng cũ) vào ô VI, ô JA trống. */
export function labelFieldsOf(label: RoleLabel | null): LabelFields {
  const l = label === null ? {} : typeof label === 'string' ? { vi: label } : label;
  return { labelVi: l.vi ?? '', labelJa: l.ja ?? '' };
}

/** Có ít nhất một ô nhãn không trống sau trim. */
export const labelValid = (f: LabelFields) => f.labelVi.trim() !== '' || f.labelJa.trim() !== '';

/** Nhãn gửi `role.save`: luôn dạng `{vi?, ja?}`; ô trống bỏ hẳn khoá (gửi `''` bị `invalid_input`). */
export function toLabel(f: LabelFields): RoleLabel {
  const vi = f.labelVi.trim();
  const ja = f.labelJa.trim();
  return { ...(vi !== '' ? { vi } : {}), ...(ja !== '' ? { ja } : {}) };
}

/** Lỗi engine theo ô nhãn: `fieldErrors` khoá `label.vi` / `label.ja` vào ô đó, `label` (cả nhãn) hiện chung dưới hai ô. */
export function labelErrors(err: ApiError | null): { vi?: string; ja?: string; all?: string } {
  const f = err?.fieldErrors ?? {};
  return { ...(f['label.vi'] ? { vi: f['label.vi'] } : {}), ...(f['label.ja'] ? { ja: f['label.ja'] } : {}), ...(f.label ? { all: f.label } : {}) };
}

/** Nội dung hộp "Thêm vai trò". `chain` rỗng = dùng chuỗi của vai trò gốc. */
export interface RoleForm extends LabelFields {
  id: string;
  description: string;
  base: AgentRole;
  chain: readonly AgentRef[];
  diversity?: RoleDefinition['diversity'] | undefined;
  onUnavailable?: RoleDefinition['onUnavailable'] | undefined;
}

export const EMPTY_ROLE_FORM: RoleForm = { id: '', labelVi: '', labelJa: '', description: '', base: 'implementer', chain: [] };

/** Hộp gửi được: id hợp lệ, có nhãn VI hoặc JA, mọi dòng chuỗi có provider và model. */
export const formValid = (f: RoleForm, items: readonly RoleListItem[]) =>
  f.id !== '' && roleIdProblem(f.id, items) === null && labelValid(f) && f.chain.every((r) => r.provider !== '' && r.model.trim() !== '');

/** Định nghĩa gửi `role.save`: bỏ phần trống; `diversity` chỉ khi base là `reviewer` (01 §3.3). */
export function toDefinition(f: RoleForm): RoleDefinition {
  const description = f.description.trim();
  return {
    id: f.id,
    base: f.base,
    label: toLabel(f),
    ...(description !== '' ? { description } : {}),
    ...(f.chain.length > 0 ? { chain: f.chain.map((r) => ({ ...r, model: r.model.trim() })) } : {}),
    ...(f.base === 'reviewer' && f.diversity ? { diversity: f.diversity } : {}),
    ...(f.onUnavailable ? { onUnavailable: f.onUnavailable } : {}),
  };
}

/**
 * Định nghĩa của một vai trò cấp app đọc từ `roles.list`, đổi một phần rồi lưu lại: `chain` = `null` → bỏ chuỗi riêng (dùng
 * chuỗi của vai trò gốc), vắng → giữ chuỗi đang có. `label` vắng → giữ nguyên dạng đã lưu (chuỗi cũ vẫn là chuỗi).
 */
export function definitionOf(item: RoleListItem, patch: { chain?: AgentRef[] | null; label?: RoleLabel } & Pick<RoleDefinition, 'diversity' | 'onUnavailable'> = {}): RoleDefinition {
  const chain = patch.chain === undefined ? item.chain : patch.chain;
  const diversity = patch.diversity ?? item.diversity;
  const onUnavailable = patch.onUnavailable ?? item.onUnavailable;
  return {
    id: item.id,
    base: item.base,
    label: patch.label ?? item.label ?? item.id,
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

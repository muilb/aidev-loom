// `roles.list` giả (F12 R6b, R6c) cho dev server và test UI, cùng cách ghép với engine thật (`listRoles` của service-agents, T-12-19):
// vai trò gốc + cấp app, có `projectId` thì thêm vai trò của project; `overriddenBy` xét mọi project. `role.save` / `role.remove`
// (T-12-35) như engine: không đổi `base` (`conflict`), xoá vai trò không có → `not_found`; vắng `setCustomRoles` thì không có hai lệnh này.
import { AGENT_ROLES, ApiFailure, DEFAULT_ROLE_ASSIGNMENTS, apiError, type ApiInput, type AppSettings, type Project, type RoleConfigError, type RoleDefinition, type RoleListItem, type RolesListOutput } from '@aidev/contracts';

/** `.aidev/roles.yaml` của một project ở commit cấu hình. */
export interface FakeProjectRoles {
  items?: readonly RoleDefinition[];
  errors?: readonly Omit<RoleConfigError, 'projectId'>[];
  uncommitted?: boolean;
}

export interface FakeRolesSources {
  settings(): AppSettings;
  projects(): readonly Project[];
  roles?: Readonly<Record<string, FakeProjectRoles>>;
  /** Ghi vai trò tuỳ chỉnh cấp app (`FakeSettingsStore.setCustomRoles`). */
  setCustomRoles?(roles: RoleDefinition[]): void;
  /** Vai trò dùng trong từng workflow cấp app, để đếm `workflowsUsing` như engine; vắng = 0. */
  workflowRoles?(): readonly (readonly string[])[];
}

/** Vai trò mẫu của dev server: một vai trò trùng id với cấp app nếu app có `security-reviewer`, một vai trò dùng chuỗi của gốc (nhãn VI / JA). */
export const DEV_PROJECT_ROLES: FakeProjectRoles = {
  items: [
    { id: 'security-reviewer', base: 'reviewer', label: 'Reviewer bảo mật', description: 'Soát quyền truy cập, secret, dữ liệu người dùng.', chain: [{ provider: 'claude', model: 'opus' }] },
    { id: 'tester', base: 'implementer', label: { vi: 'Kiểm thử', ja: 'テスト担当' } },
  ],
  uncommitted: true,
};

export function createFakeRoles({ settings, projects, roles = {}, setCustomRoles, workflowRoles }: FakeRolesSources) {
  const usage = (id: string) => (workflowRoles?.() ?? []).filter((r) => r.includes(id)).length;
  const list = ({ projectId }: ApiInput<'roles.list'>): RolesListOutput => {
    if (projectId !== undefined && !projects().some((p) => p.id === projectId)) throw new ApiFailure(apiError('not_found', 'fake: project', { reason: 'project_not_found' }));
    const { agents } = settings();
    const app = agents.customRoles ?? [];
    const common = (id: string) => ({
      workflowsUsing: usage(id),
      overriddenBy: projects().filter((p) => id in p.settings.agents.roles).map((p) => ({ projectId: p.id, name: p.name })),
      uncommitted: false,
      overridesApp: false,
    });
    const custom = (r: RoleDefinition, source: 'app' | 'project'): RoleListItem => ({ ...r, source, projectId: null, chain: r.chain ?? null, ...common(r.id) });
    const items: RoleListItem[] = AGENT_ROLES.map((role) => ({ id: role, base: role, source: 'builtin', projectId: null, label: null, ...(agents.roles[role] ?? DEFAULT_ROLE_ASSIGNMENTS[role]), ...common(role) }));
    items.push(...app.map((r) => custom(r, 'app')));
    // Vắng `projectId`: như engine, chỉ lỗi đổi `base` của mọi project (Settings › Agent cảnh báo, AC-12-21).
    if (projectId === undefined) return { items, errors: Object.entries(roles).flatMap(([pid, r]) => (r.errors ?? []).filter((e) => e.reason === 'base_changed').map((e) => ({ ...e, projectId: pid }))) };
    const own = roles[projectId] ?? {};
    items.push(...(own.items ?? []).map((r) => ({ ...custom(r, 'project'), projectId, uncommitted: own.uncommitted ?? false, overridesApp: app.some((a) => a.id === r.id) })));
    return { items, errors: (own.errors ?? []).map((e) => ({ ...e, projectId })) };
  };
  const current = () => settings().agents.customRoles ?? [];
  const save = (def: ApiInput<'role.save'>): RoleDefinition => {
    const prev = current().find((r) => r.id === def.id);
    if (prev && prev.base !== def.base) throw new ApiFailure(apiError('conflict', 'fake: base', { reason: 'role_base_changed' }));
    setCustomRoles?.(prev ? current().map((r) => (r.id === def.id ? def : r)) : [...current(), def]);
    return def;
  };
  const remove = ({ id }: ApiInput<'role.remove'>) => {
    if (!current().some((r) => r.id === id)) throw new ApiFailure(apiError('not_found', 'fake: role', { reason: 'role_not_found' }));
    setCustomRoles?.(current().filter((r) => r.id !== id));
    return { ok: true as const };
  };
  return { handlers: { 'roles.list': list, ...(setCustomRoles ? { 'role.save': save, 'role.remove': remove } : {}) } };
}

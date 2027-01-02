// Vai trò tuỳ chỉnh (F12 R6c, 01 §3.3; T-12-19): `role.save / role.remove` (cấp app, lưu ở `settings.agents.customRoles`)
// và `roles.list({projectId?})` (vai trò gốc + cấp app + của project). Vai trò của project đọc từ `.aidev/roles.yaml` ở commit
// cấu hình qua cổng do engine-host nối (ADR-013 §3: service-agents không import service-config / service-project).
// Vai trò project trùng id vai trò cấp app mà khác `base` → mục đó bị bỏ, ghi lỗi `base_changed` (AC-12-21): Settings
// thấy qua `roles.list`, tạo session thấy qua `withProjectRoleCheck`. Vai trò base `implementer` có Codex trong chuỗi → bỏ mục,
// ghi lỗi (AC-06-11): `roles.list({projectId})` hiện lỗi, tạo session / Xem trước báo `role_capability`.
import {
  CONFIG_FILES, AGENT_ROLES, AgentSettingsSchema, ApiFailure, apiError, CUSTOM_ROLES_MAX,
  type AgentRef, type AgentRole, type ApiInput, type ApiOutput, type AppSettings, type ConfigFileError, type RoleConfigError, type RoleDefinition,
  type RoleListItem,
} from '@aidev/contracts';
import type { AgentResolver, KernelServices, ProviderRegistry } from '@aidev/kernel';
import { createSettingsStore } from '@aidev/service-settings';
import { roleAssignment } from './resolve.ts';

/** `.aidev/roles.yaml` của một project ở commit cấu hình (mục sai đã bị bỏ, ghi `errors`). */
export interface ProjectRolesRead {
  items: readonly RoleDefinition[];
  errors: readonly ConfigFileError[];
  /** File đã đọc (`.yaml` hay `.yml`, 02 §3.9); vắng = `roles.yaml`. */
  file?: string;
  /** Id mục sai có khai file hướng dẫn (F12 R6d); vắng = không có. */
  rejected?: readonly string[];
  /** File có mặt mà cả file không đọc được (YAML hỏng, `schema` sai hay mới hơn app). */
  unreadable?: true;
  /** File ở working tree khác commit cấu hình (thay đổi chưa có hiệu lực). */
  uncommitted: boolean;
}

/** Cổng engine-host nối cho phần vai trò. */
export interface RolesPorts {
  /** Project còn trong app: id, tên, vai trò project đang ghi đè chuỗi (`settings.agents.roles`, R6b). */
  projects(): readonly { id: string; name: string; overrides: readonly string[] }[];
  /** Vai trò của project; vắng (chưa nối git) hoặc `null` (chưa có commit cấu hình) = project không có vai trò. */
  projectRoles?(projectId: string, at?: string): Promise<ProjectRolesRead | null>;
  /** Như `projectRoles` nhưng không xem file đã commit chưa (`uncommitted` luôn `false`): đủ để tìm vai trò đổi `base`, và rẻ hơn ba lần gọi git. Vắng = dùng `projectRoles`. */
  committedRoles?(projectId: string): Promise<ProjectRolesRead | null>;
  /** Vai trò dùng ở bước agent của từng workflow (app + project); vắng = không đếm được (0). */
  workflowRoles?(): readonly (readonly string[])[];
}

export const isBase = (id: string): id is AgentRole => (AGENT_ROLES as readonly string[]).includes(id);
const fail = (code: 'conflict' | 'invalid_input' | 'not_found' | 'validation_failed',message: string, extra: Parameters<typeof apiError>[2]) =>
  new ApiFailure(apiError(code, message, extra));

export const appCustomRoles = (settings: AppSettings): RoleDefinition[] => settings.agents.customRoles ?? [];

const UPSERT_SQL = 'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json';

/** Ghi danh sách vai trò cấp app + `settings_changed {keys}` cùng transaction (INV-03). */
function writeCustomRoles(services: Pick<KernelServices, 'db' | 'events'>, roles: RoleDefinition[], id: string): void {
  services.events.transact((emit) => {
    const current = createSettingsStore(services).get().agents;
    const parsed = AgentSettingsSchema.safeParse({ ...current, customRoles: roles });
    if (!parsed.success) throw fail('invalid_input', 'Vai trò không hợp lệ', { reason: 'settings_invalid' });
    services.db.prepare(UPSERT_SQL).run('agents', JSON.stringify(parsed.data));
    emit({ type: 'settings_changed', actor: 'user', payload: { keys: [`agents.customRoles.${id}`] } });
  });
}

/**
 * Mục chuỗi phải thoả năng lực của `base` (F12 R6c: base `implementer` không có Codex). Model không có trong `listModels()`
 * vẫn nhận (R6: model nhập tay, có nút "Kiểm tra model"); provider lạ / vai trò không hỗ trợ / thiếu năng lực → từ chối.
 */
export async function assertChains(registry: ProviderRegistry, chains: readonly { base: AgentRole; chain: readonly AgentRef[]; field: string }[]): Promise<void> {
  const fieldErrors: Record<string, string> = {};
  for (const { base, chain, field } of chains) {
    for (const [i, ref] of chain.entries()) {
      const r = await registry.check(base, ref);
      if (!r.ok && r.reason !== 'model_not_found') fieldErrors[`${field}.${i}`] = r.reason;
    }
  }
  if (Object.keys(fieldErrors).length) throw fail('invalid_input', 'Chuỗi agent không thoả năng lực của vai trò gốc', { reason: 'role_capability', fieldErrors });
}

/** `role.save`: tạo mới hoặc sửa theo `id`; không đổi `base` (01 §3.3). */
export async function saveRole(services: Pick<KernelServices, 'db' | 'events'>, registry: ProviderRegistry, def: RoleDefinition): Promise<RoleDefinition> {
  const roles = appCustomRoles(createSettingsStore(services).get());
  const i = roles.findIndex((r) => r.id === def.id);
  const prev = roles[i];
  if (prev && prev.base !== def.base) throw fail('conflict', 'Không đổi được vai trò gốc; xoá rồi tạo lại', { reason: 'role_base_changed' });
  if (!prev && roles.length >= CUSTOM_ROLES_MAX) throw fail('invalid_input', `Tối đa ${CUSTOM_ROLES_MAX} vai trò`, { reason: 'too_many_roles' });
  await assertChains(registry, [{ base: def.base, chain: def.chain ?? [], field: 'chain' }]);
  const next = prev ? roles.map((r, k) => (k === i ? def : r)) : [...roles, def];
  writeCustomRoles(services, next, def.id);
  return def;
}

/** `role.remove`. Cảnh báo workflow đang dùng là việc của UI (đọc `workflowsUsing` của `roles.list`). */
export function removeRole(services: Pick<KernelServices, 'db' | 'events'>, id: string): void {
  const roles = appCustomRoles(createSettingsStore(services).get());
  if (!roles.some((r) => r.id === id)) throw fail('not_found', `Không có vai trò ${id}`, { reason: 'role_not_found' });
  writeCustomRoles(services, roles.filter((r) => r.id !== id), id);
}

/** `/roles/<id>/...` → `<id>` (JSON pointer của `ConfigFileError.path`). */
function roleIdOf(pointer: string): string | null {
  const [, root, id] = pointer.split('/');
  return root === 'roles' && id ? id.replace(/~1/g, '/').replace(/~0/g, '~').slice(0, 64) : null;
}

/** Major `aidev/roles@N` lạ: service-config ghi lỗi ở `/schema` với câu "Cần aidev hỗ trợ ...". */
const reasonOf = (e: ConfigFileError): RoleConfigError['reason'] => (e.path === '/schema' && e.message.startsWith('Cần aidev') ? 'unsupported_version' : 'invalid');

/**
 * Vai trò của project đã đối chiếu với vai trò cấp app: cùng id mà khác `base` → bỏ mục, lỗi `base_changed` (AC-12-21);
 * cùng id cùng `base` → ghi đè (nhãn "ghi đè"). Base `implementer` mà chuỗi có provider đã biết là không làm được vai trò đó
 * (Codex, `write: false`) → bỏ mục, lỗi `invalid` tại mục chuỗi, id vào `rejected` (AC-06-11, AC-06-20). Provider chưa đăng ký
 * không phải lỗi của file: resolve bỏ qua với `unknown_provider`.
 */
export function checkProjectRoles(appRoles: readonly RoleDefinition[], read: ProjectRolesRead, projectId: string, registry: ProviderRegistry | undefined) {
  const file = read.file ?? CONFIG_FILES.roles;
  const rejected: string[] = [];
  const errors: RoleConfigError[] = read.errors.map((e) => ({ ...e, projectId, roleId: roleIdOf(e.path), reason: reasonOf(e) }));
  const items: (RoleDefinition & { overridesApp: boolean })[] = [];
  for (const r of read.items) {
    const app = appRoles.find((a) => a.id === r.id);
    const cannot = r.base === 'implementer' ? (r.chain ?? []).findIndex((c) => registry?.get(c.provider)?.manifest.roles.includes(r.base) === false) : -1;
    if (app && app.base !== r.base) {
      errors.push({ file, path: `/roles/${r.id}/base`, message: `Không đổi được base của vai trò ${r.id} (${app.base} → ${r.base})`, projectId, roleId: r.id, reason: 'base_changed' });
    } else if (cannot >= 0) {
      rejected.push(r.id);
      errors.push({
        file, path: `/roles/${r.id}/chain/${cannot}`, projectId, roleId: r.id, reason: 'invalid',
        message: `${r.chain?.[cannot]?.provider} không ghi được file nên không dùng được cho vai trò ${r.id} (base implementer); vai trò này bị bỏ`,
      });
    } else items.push({ ...r, overridesApp: app !== undefined });
  }
  return { items, errors, rejected };
}

/** Vai trò dùng trong workflow → số workflow. */
function usageCounts(ports: RolesPorts): Map<string, number> {
  const out = new Map<string, number>();
  for (const roles of ports.workflowRoles?.() ?? []) for (const id of new Set(roles)) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

type Projects = ReturnType<RolesPorts['projects']>;
const overriddenBy = (projects: Projects, id: string) =>
  projects.filter((p) => p.overrides.includes(id)).slice(0, 500).map((p) => ({ projectId: p.id, name: p.name.slice(0, 200) }));

function itemOf(def: RoleDefinition, source: 'app' | 'project', projectId: string | null, extra: Pick<RoleListItem, 'overridesApp' | 'workflowsUsing' | 'overriddenBy' | 'uncommitted'>): RoleListItem {
  return {
    id: def.id, base: def.base, source, projectId, label: def.label,
    ...(def.description !== undefined ? { description: def.description } : {}),
    ...(def.instructions !== undefined ? { instructions: def.instructions } : {}),
    chain: def.chain ?? null,
    ...(def.diversity ? { diversity: def.diversity } : {}),
    ...(def.onUnavailable ? { onUnavailable: def.onUnavailable } : {}),
    ...extra,
  };
}

/**
 * `roles.list({projectId?})`. Vắng `projectId`: vai trò gốc + cấp app, `errors` = lỗi `base_changed` của mọi project (Settings
 * › Agent cảnh báo); có `projectId`: thêm vai trò của project đó và mọi lỗi file của nó.
 */
export async function listRoles(services: Pick<KernelServices, 'db' | 'events'> & { providers?: ProviderRegistry }, ports: RolesPorts, input: ApiInput<'roles.list'>): Promise<ApiOutput<'roles.list'>> {
  const projects = ports.projects();
  if (input.projectId !== undefined && !projects.some((p) => p.id === input.projectId)) {
    throw fail('not_found', 'Không có project', { reason: 'project_not_found' });
  }
  const settings = createSettingsStore(services).get();
  const appRoles = appCustomRoles(settings);
  const usage = usageCounts(ports);
  const common = (id: string) => ({ workflowsUsing: usage.get(id) ?? 0, overriddenBy: overriddenBy(projects, id), uncommitted: false, overridesApp: false });
  const items: RoleListItem[] = AGENT_ROLES.map((role) => {
    const a = roleAssignment(role, settings);
    return {
      id: role, base: role, source: 'builtin', projectId: null, label: null, chain: a.chain.slice(0, 10),
      ...(a.diversity ? { diversity: a.diversity } : {}), ...(a.onUnavailable ? { onUnavailable: a.onUnavailable } : {}),
      ...common(role),
    };
  });
  items.push(...appRoles.map((r) => itemOf(r, 'app', null, common(r.id))));
  const errors: RoleConfigError[] = [];
  // Cấp app chỉ báo vai trò cấp app bị đổi `base`: chưa có vai trò cấp app nào thì không project nào sai được, khỏi đọc.
  const targets = input.projectId !== undefined ? [input.projectId] : appRoles.length > 0 ? projects.map((p) => p.id) : [];
  const read = (id: string) => (input.projectId === undefined && ports.committedRoles ? ports.committedRoles(id) : ports.projectRoles?.(id));
  const reads = await Promise.all(targets.map(async (id) => [id, (await read(id)) ?? null] as const));
  for (const [projectId, found] of reads) {
    if (!found) continue;
    const checked = checkProjectRoles(appRoles, found, projectId, services.providers);
    if (input.projectId === undefined) {
      errors.push(...checked.errors.filter((e) => e.reason === 'base_changed'));
      continue;
    }
    errors.push(...checked.errors);
    items.push(...checked.items.map((r) => itemOf(r, 'project', projectId, { ...common(r.id), overridesApp: r.overridesApp, uncommitted: found.uncommitted })));
  }
  return { items: items.slice(0, 200), errors: errors.slice(0, 100) };
}

/**
 * Bọc `AgentResolver` của runtime: vai trò tuỳ chỉnh mà `.aidev/roles.yaml` của project khai lại với `base` khác vai trò
 * cấp app → `session.create` lỗi `validation_failed` reason `role_base_changed` (AC-12-21), thay vì âm thầm dùng bản app.
 */
export function withProjectRoleCheck(
  inner: AgentResolver,
  services: Pick<KernelServices, 'db' | 'events'>,
  projectRoles: NonNullable<RolesPorts['projectRoles']>,
): AgentResolver {
  return {
    baseOf: (role, ctx) => inner.baseOf(role, ctx),
    async resolve(role, ctx) {
      if (!isBase(role) && ctx.projectId !== null) {
        const read = await projectRoles(ctx.projectId, ctx.configAt);
        const bad = read && checkProjectRoles(appCustomRoles(createSettingsStore(services).get()), read, ctx.projectId, undefined).errors.find((e) => e.reason === 'base_changed' && e.roleId === role);
        if (bad) throw fail('validation_failed', bad.message, { reason: 'role_base_changed', details: { roleId: role, file: bad.file } });
      }
      return inner.resolve(role, ctx);
    },
  };
}

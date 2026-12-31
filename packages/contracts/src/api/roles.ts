// API vai trò (02 §11, F12 R6c, R6b; plan F12 §5 mục 2): `role.save` / `role.remove` (vai trò tuỳ chỉnh cấp app) và
// `roles.list({projectId?})` (vai trò gốc, cấp app, của project; nhãn nguồn, ghi đè, số workflow dùng, lỗi cấu hình).
import { z } from 'zod';
import { AgentRefSchema, AgentRoleSchema } from '../agent.ts';
import { IdSchema } from '../common.ts';
import { AppRoleDefinitionSchema, CustomRoleIdSchema, RoleDefinitionSchema, RoleInstructionsPathSchema, RoleLabelSchema } from '../roles.ts';
import { ConfigFileErrorSchema } from './project-config.ts';
import { endpoint, OkOutputSchema } from './endpoint.ts';

const count = z.number().int().nonnegative();

/** Id vai trò ở danh sách: một trong 4 vai trò gốc hoặc vai trò tuỳ chỉnh. */
export const RoleIdSchema = z.union([AgentRoleSchema, CustomRoleIdSchema]);
export type RoleId = z.infer<typeof RoleIdSchema>;

/** Nguồn của một vai trò ở `roles.list`: built-in (4 vai trò gốc), cấp app (Settings › Agent), project (`.aidev/roles.yaml`). */
export const ROLE_LIST_SOURCES = ['builtin', 'app', 'project'] as const;
export const RoleListSourceSchema = z.enum(ROLE_LIST_SOURCES);

/** Project đang ghi đè chuỗi của vai trò (`projects.settings_json.agents.roles`, R6b) — chú thích ở Settings (AC-12-29). */
const ProjectRefNameSchema = z.strictObject({ projectId: IdSchema, name: z.string().min(1).max(200) });

/**
 * Một vai trò ở `roles.list`. `label` = `null` với vai trò gốc (UI lấy nhãn theo ngôn ngữ); vai trò tuỳ chỉnh giữ nguyên dạng đã lưu. `chain` = `null` → dùng chuỗi của
 * `base` (01 §3.3). `overridesApp` = vai trò project trùng id vai trò cấp app (nhãn "ghi đè"). `uncommitted` = định nghĩa ở
 * working tree khác commit cấu hình (chưa có hiệu lực, chỉ nguồn `project`).
 */
export const RoleListItemSchema = z.strictObject({
  id: RoleIdSchema,
  base: AgentRoleSchema,
  source: RoleListSourceSchema,
  /** Project của vai trò nguồn `project`; `null` với nguồn khác. */
  projectId: IdSchema.nullable(),
  /** Chuỗi hoặc `{vi?, ja?}` như định nghĩa (`roleLabelText` để hiện). */
  label: RoleLabelSchema.nullable(),
  description: z.string().max(500).optional(),
  /** File hướng dẫn (F12 R6d), nguyên văn trong `.aidev/roles.yaml`; chỉ nguồn `project`. */
  instructions: RoleInstructionsPathSchema.optional(),
  chain: z.array(AgentRefSchema).max(10).nullable(),
  diversity: z.enum(['model', 'provider', 'none']).optional(),
  onUnavailable: z.enum(['fail', 'next']).optional(),
  overridesApp: z.boolean(),
  /** Số workflow (của app và các project) có bước dùng vai trò này. */
  workflowsUsing: count,
  overriddenBy: z.array(ProjectRefNameSchema).max(500),
  uncommitted: z.boolean(),
});
export type RoleListItem = z.infer<typeof RoleListItemSchema>;

/** Lỗi `.aidev/roles.yaml` của một project (ví dụ đổi `base` của vai trò cấp app → mục đó bị bỏ, T-12-19). */
export const RoleConfigErrorSchema = ConfigFileErrorSchema.extend({
  projectId: IdSchema,
  roleId: z.string().max(64).nullable(),
  reason: z.enum(['invalid', 'unsupported_version', 'base_changed']),
});
export type RoleConfigError = z.infer<typeof RoleConfigErrorSchema>;

/**
 * `roles.list({projectId?})`: vắng `projectId` → vai trò gốc + cấp app; có → thêm vai trò của project đó. `overriddenBy`
 * luôn xét mọi project (Settings › Agent hiện "web-shop đang ghi đè", AC-12-29).
 */
export const RolesListInputSchema = z.strictObject({ projectId: IdSchema.optional() });
export const RolesListOutputSchema = z.strictObject({
  items: z.array(RoleListItemSchema).max(200),
  errors: z.array(RoleConfigErrorSchema).max(100),
});
export type RolesListOutput = z.infer<typeof RolesListOutputSchema>;

/**
 * `role.save` (vai trò tuỳ chỉnh cấp app): tạo mới hoặc sửa theo `id`. Sửa mà đổi `base` → `conflict` (01 §3.3);
 * năng lực trong `chain` lọc theo `base` (T-12-19). Engine ghi `settings_changed {keys}`.
 */
export const RoleSaveInputSchema = AppRoleDefinitionSchema;
export const RoleRemoveInputSchema = z.strictObject({ id: CustomRoleIdSchema });

export const roleCommands = {
  'role.save': endpoint(RoleSaveInputSchema, RoleDefinitionSchema),
  'role.remove': endpoint(RoleRemoveInputSchema, OkOutputSchema),
} as const;

export const roleQueries = {
  'roles.list': endpoint(RolesListInputSchema, RolesListOutputSchema),
} as const;

// Vai trò tuỳ chỉnh (01 §3.3, F12 R6c): định nghĩa dùng chung cho cấp app (Settings › Agent) và `.aidev/roles.yaml`
// (loại chức năng, đọc từ commit cấu hình — 02 §3.9). Vai trò chỉ đổi chuỗi model và nhãn, không mở thêm quyền.
import { z } from 'zod';
import { AGENT_ROLES, type AgentRef, AgentRefSchema, AgentRoleSchema, EffortSchema } from './agent.ts';

/** Id vai trò tuỳ chỉnh: `[a-z][a-z0-9-]{1,30}`, không trùng 4 vai trò gốc, không phải `constructor`. */
export const CustomRoleIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,30}$/)
  .refine((id) => !(AGENT_ROLES as readonly string[]).includes(id), { message: 'trùng vai trò gốc' })
  // Tên có sẵn của Object.prototype khớp regex (`constructor`): tra `roles[id]` trên object thường sẽ ra hàm thay vì vắng.
  .refine((id) => id !== 'constructor', { message: 'id dành riêng' });

const labelText = z.string().trim().min(1).max(60);

/**
 * Nhãn vai trò tuỳ chỉnh (F12 R6c, Q7 của plan F12): chuỗi (dạng cũ, 01 §3.3 — dữ liệu và `.aidev/roles.yaml` cũ vẫn hợp lệ)
 * hoặc `{vi?, ja?}` có ít nhất một ô (Owner 24/12: chỉ cần một trong hai). Ô trống → hiện ô kia. Hiện nhãn qua
 * `roleLabelText`, không đọc thẳng.
 */
export const RoleLabelSchema = z.union([
  labelText,
  z
    .strictObject({ vi: labelText.optional(), ja: labelText.optional() })
    .refine((l) => l.vi !== undefined || l.ja !== undefined, { message: 'cần nhãn VI hoặc JA' }),
]);
export type RoleLabel = z.infer<typeof RoleLabelSchema>;

/** Nhãn hiển thị theo ngôn ngữ (`ja` → `ja`, thiếu thì `vi`; còn lại → `vi`, thiếu thì `ja`); nhãn chuỗi trả nguyên. */
export function roleLabelText(label: RoleLabel, language: string): string {
  if (typeof label === 'string') return label;
  const [first, second] = language === 'ja' ? [label.ja, label.vi] : [label.vi, label.ja];
  return first ?? second ?? '';
}

const label = RoleLabelSchema;
const description = z.string().max(500);
/** Số vai trò tối đa đọc từ một `.aidev/roles.yaml`. */
export const ROLES_YAML_MAX = 50;

/**
 * File hướng dẫn của vai trò (F12 R6d), tính từ `.aidev/`: file `.md` dưới `roles/`. Không có đoạn `.` / `..`, `\\`, ký tự điều khiển hay
 * ký tự ẩn, để đường dẫn hiện ở màn tin cậy đúng là file được đọc.
 */
export const RoleInstructionsPathSchema = z
  .string()
  .max(260)
  .regex(/^roles(?:\/(?!\.{1,2}(?:\/|$))[^/\\\p{Cc}\p{Cf}\u2028\u2029]+)+$/u, { message: 'instructions phải là file .md dưới .aidev/roles/, dạng roles/<tên>.md' })
  .refine((p) => /[^/]\.md$/.test(p), { message: 'instructions phải là file .md dưới .aidev/roles/, dạng roles/<tên>.md' });

const DiversitySchema = z.enum(['model', 'provider', 'none']);
const OnUnavailableSchema = z.enum(['fail', 'next']);

/** `diversity` chỉ có nghĩa khi `base: reviewer` (01 §3.3). */
const diversityOnlyForReviewer = (r: { base: string; diversity?: unknown }) => r.diversity === undefined || r.base === 'reviewer';

/**
 * Định nghĩa vai trò tuỳ chỉnh (01 §3.3). `chain` vắng = dùng chuỗi của vai trò gốc. Nhãn: chuỗi hoặc `{vi?, ja?}` (ít nhất một ô)
 * (`RoleLabelSchema`, Q7 của plan F12); lưu nguyên dạng đã nhận, không đổi dạng.
 */
export const RoleDefinitionSchema = z
  .strictObject({
    id: CustomRoleIdSchema,
    base: AgentRoleSchema,
    label,
    description: description.optional(),
    chain: z.array(AgentRefSchema).min(1).max(10).optional(),
    diversity: DiversitySchema.optional(),
    onUnavailable: OnUnavailableSchema.optional(),
    /** Chỉ vai trò của project (`.aidev/roles.yaml`); vai trò cấp app theo `AppRoleDefinitionSchema`. */
    instructions: RoleInstructionsPathSchema.optional(),
  })
  .refine(diversityOnlyForReviewer, { message: 'diversity chỉ dùng cho base reviewer', path: ['diversity'] });
export type RoleDefinition = z.infer<typeof RoleDefinitionSchema>;

/** Vai trò cấp app (Settings › Agent, `role.save`): chưa có file hướng dẫn (F12 R6d), vì file nằm trong repo. */
export const AppRoleDefinitionSchema = RoleDefinitionSchema.refine((r) => r.instructions === undefined, { message: 'instructions_only_in_project', path: ['instructions'] });

/**
 * Mục chuỗi trong YAML: `provider/model` hoặc chỉ `provider` (= model `default` của provider, như chuỗi mặc định
 * 01 §3.3 "codex/(model mặc định)"), hoặc object `AgentRef` (có `effort`).
 */
export const YamlAgentRefSchema = z.union([
  z.string().regex(/^[a-z][a-z0-9-]{1,30}(\/[^\s/]+)?$/),
  z.strictObject({ provider: z.string().min(1), model: z.string().min(1), effort: EffortSchema.optional() }),
]);

/** Đổi mục chuỗi YAML sang `AgentRef`. */
export function agentRefFromYaml(v: z.infer<typeof YamlAgentRefSchema>): AgentRef {
  if (typeof v !== 'string') return v;
  const [provider = v, model = 'default'] = v.split('/');
  return { provider, model };
}

const RoleYamlEntrySchema = z
  .strictObject({
    base: AgentRoleSchema,
    label,
    description: description.optional(),
    chain: z.array(YamlAgentRefSchema).min(1).max(10).optional(),
    diversity: DiversitySchema.optional(),
    on_unavailable: OnUnavailableSchema.optional(),
    instructions: RoleInstructionsPathSchema.optional(),
  })
  .refine(diversityOnlyForReviewer, { message: 'diversity chỉ dùng cho base reviewer', path: ['diversity'] });

/** `.aidev/roles.yaml` (`aidev/roles@1`, 01 §3.3). Kiểm major bằng `checkSchemaVersion` trước khi parse. */
export const RolesYamlSchema = z.strictObject({
  schema: z.literal('aidev/roles@1'),
  roles: z.record(CustomRoleIdSchema, RoleYamlEntrySchema).refine((r) => Object.keys(r).length <= 50, { message: 'quá 50 vai trò' }),
});
export type RolesYaml = z.infer<typeof RolesYamlSchema>;

/** Danh sách `RoleDefinition` từ `.aidev/roles.yaml` đã parse (thứ tự khoá của file). */
export function rolesFromYaml(file: RolesYaml): RoleDefinition[] {
  return Object.entries(file.roles).map(([id, r]) => ({
    id,
    base: r.base,
    label: r.label,
    ...(r.description !== undefined ? { description: r.description } : {}),
    ...(r.chain ? { chain: r.chain.map(agentRefFromYaml) } : {}),
    ...(r.diversity ? { diversity: r.diversity } : {}),
    ...(r.on_unavailable ? { onUnavailable: r.on_unavailable } : {}),
    ...(r.instructions !== undefined ? { instructions: r.instructions } : {}),
  }));
}

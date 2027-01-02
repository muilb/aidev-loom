// Cấu hình project Phase 2 (F12 plan §3, §5 mục 3–5): `ProjectSettingsV2` + merge-patch của `project.update`,
// query `project.config` (cấu hình `.aidev/` đã hợp) và lệnh `guard.test` ("Thử guard", R17). 02 §11.
import { z } from 'zod';
import { AgentRoleSchema, RoleAssignmentSchema } from '../agent.ts';
import { ProjectBoardSettingsSchema } from '../board/settings.ts';
import { PolicyFileSchema } from '../checks.ts';
import { IdSchema } from '../common.ts';
import { GuardNameSchema } from '../event-payloads.ts';
import { GuardDefSchema } from '../guard.ts';
import { CustomRoleIdSchema, RoleDefinitionSchema } from '../roles.ts';
import { PrConfigViewSchema } from '../pr-config.ts';
import { TeamConstraintsSchema } from '../team.ts';
import { BranchUserSchema } from '../workspace.ts';
import { DEFAULT_PROJECT_DECISIONS_SETTINGS, ProjectDecisionsSettingsSchema } from './decisions.ts';
import { type ProjectMemorySettings, ProjectMemorySettingsSchema } from './memory.ts';
import { CONFIG_FILES } from '../config-files.ts';
import { memoryConfigShape } from '../memory.ts';

/** Namespace `<user>` của branch (F10 R1, F12 R3c): slug ≤ 20 ký tự, không trùng tên thiết bị Windows. */
export const NamespaceSchema = BranchUserSchema;
/** Đường dẫn tương đối, dấu `/`, không `..` (thư mục cone mode của `sparse`). */
const RelDirSchema = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\\:*?"<>|]+$/)
  .refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), { message: 'đường dẫn tương đối, không có ..' });
/** Thư mục `readAllow` (chỉ đọc): đường dẫn tuyệt đối do người dùng chọn. */
const AllowPathSchema = z
  .string()
  .min(3)
  .max(4096)
  .refine((p) => /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]+\\[^\\]+/.test(p) || p.startsWith('/'), { message: 'path_not_absolute' })
  .refine((p) => !p.includes('\0'), { message: 'path_invalid' });
const RoleKeySchema = z.union([AgentRoleSchema, CustomRoleIdSchema]);

/** Ghi đè chuỗi agent theo vai trò (R6b): khoá là vai trò gốc hoặc vai trò tuỳ chỉnh. */
export const ProjectAgentsSettingsSchema = z.strictObject({
  roles: z.partialRecord(RoleKeySchema, RoleAssignmentSchema),
});

/**
 * Cấu hình project Phase 2 (`projects.settings_json`). `null` ở `namespace` = tự xác định (F10 R1); ở `sparse` = checkout
 * đủ; ở `readScope` = theo app (F12 R15). Ràng buộc nhóm (`TeamConstraints`) áp lên trên, không lưu ở đây.
 */
export const ProjectSettingsV2Schema = z.strictObject({
  namespace: NamespaceSchema.nullable(),
  sparse: z.array(RelDirSchema).min(1).max(100).nullable(),
  readScope: z.enum(['worktree', 'unrestricted']).nullable(),
  readAllow: z.array(AllowPathSchema).max(50),
  allowUnscopedProviders: z.boolean(),
  agents: ProjectAgentsSettingsSchema,
  decisions: ProjectDecisionsSettingsSchema,
  /** Khoá cũ của gợi ý workflow: vẫn đọc và lưu được, không còn tác dụng (F02 R10e). Dùng `suggestWorkflow`. */
  workflowSuggest: z.boolean(),
  /** "Gợi ý workflow bằng Jev" trong hộp thoại Session mới (R19, F02 R10); vắng = tắt. */
  suggestWorkflow: z.boolean().optional(),
  /** Ghi đè memory của project (tab Memory, R3b; F15 R14): khoá vắng = theo `.aidev/memory.yaml` / mặc định. */
  memory: ProjectMemorySettingsSchema,
  /** Project tương ứng trên trạm (F17 R3); `null` = chưa ghép. Chỉ `board.linkProject` ghi, `project.update` không nhận khoá này. */
  board: ProjectBoardSettingsSchema.nullable(),
});
export type ProjectSettingsV2 = z.infer<typeof ProjectSettingsV2Schema>;

export const DEFAULT_PROJECT_SETTINGS: ProjectSettingsV2 = {
  namespace: null,
  sparse: null,
  readScope: null,
  readAllow: [],
  allowUnscopedProviders: false,
  agents: { roles: {} },
  decisions: DEFAULT_PROJECT_DECISIONS_SETTINGS,
  workflowSuggest: false,
  memory: {},
  board: null,
};

/** Merge-patch của phần `memory`: khoá `null` = bỏ ghi đè đó (về `.aidev/memory.yaml` / mặc định); `retrieval` thay nguyên. */
export const ProjectMemorySettingsPatchSchema = z.strictObject({
  enabled: z.boolean().nullable().optional(),
  level: memoryConfigShape.level.nullable().optional(),
  retrieval: memoryConfigShape.retrieval.nullable().optional(),
  consolidate: memoryConfigShape.consolidate.nullable().optional(),
  holdout: memoryConfigShape.holdout.nullable().optional(),
});

/**
 * Merge-patch (RFC 7396) của `project.update.settings`: khoá vắng = giữ nguyên, `null` = về mặc định (theo app);
 * `agents.roles.<vai trò>: null` = bỏ ghi đè vai trò đó; `memory: null` = bỏ mọi ghi đè memory. Mảng thay nguyên mảng.
 */
export const ProjectSettingsPatchSchema = z.strictObject({
  namespace: NamespaceSchema.nullable().optional(),
  sparse: z.array(RelDirSchema).min(1).max(100).nullable().optional(),
  readScope: z.enum(['worktree', 'unrestricted']).nullable().optional(),
  readAllow: z.array(AllowPathSchema).max(50).nullable().optional(),
  allowUnscopedProviders: z.boolean().nullable().optional(),
  agents: z.strictObject({ roles: z.partialRecord(RoleKeySchema, RoleAssignmentSchema.nullable()).optional() }).nullable().optional(),
  decisions: z.strictObject({ mode: z.enum(['on', 'off']).optional(), shadow: z.boolean().optional() }).nullable().optional(),
  workflowSuggest: z.boolean().nullable().optional(),
  suggestWorkflow: z.boolean().nullable().optional(),
  memory: ProjectMemorySettingsPatchSchema.nullable().optional(),
});
export type ProjectSettingsPatch = z.infer<typeof ProjectSettingsPatchSchema>;

/** Áp merge-patch (thuần; `service-project` kiểm và ghi). */
export function applyProjectSettingsPatch(cur: ProjectSettingsV2, patch: ProjectSettingsPatch): ProjectSettingsV2 {
  const d = DEFAULT_PROJECT_SETTINGS;
  const pick = <K extends 'namespace' | 'sparse' | 'readScope' | 'readAllow' | 'allowUnscopedProviders' | 'workflowSuggest'>(k: K): ProjectSettingsV2[K] => {
    const v = patch[k];
    if (v === undefined) return cur[k];
    return (v ?? d[k]) as ProjectSettingsV2[K];
  };
  let roles = cur.agents.roles;
  if (patch.agents === null) roles = {};
  else if (patch.agents?.roles) {
    const next: Record<string, unknown> = { ...roles };
    for (const [role, a] of Object.entries(patch.agents.roles)) {
      if (a === null) Reflect.deleteProperty(next, role);
      else if (a !== undefined) next[role] = a;
    }
    roles = next as ProjectSettingsV2['agents']['roles'];
  }
  const decisions = patch.decisions === null ? d.decisions : { ...cur.decisions, ...(patch.decisions ?? {}) };
  const memory: Record<string, unknown> = patch.memory === null ? {} : { ...cur.memory };
  for (const [k, v] of Object.entries(patch.memory ?? {})) {
    if (v === null) Reflect.deleteProperty(memory, k);
    else if (v !== undefined) memory[k] = v;
  }
  const suggest = patch.suggestWorkflow === undefined ? cur.suggestWorkflow : (patch.suggestWorkflow ?? undefined);
  return {
    namespace: pick('namespace'),
    sparse: pick('sparse'),
    readScope: pick('readScope'),
    readAllow: pick('readAllow'),
    allowUnscopedProviders: pick('allowUnscopedProviders'),
    agents: { roles },
    decisions,
    workflowSuggest: pick('workflowSuggest'),
    ...(suggest === undefined ? {} : { suggestWorkflow: suggest }),
    memory: memory as ProjectMemorySettings,
    board: cur.board,
  };
}

// ───────────────────────── project.config ─────────────────────────

/** Lỗi cấu hình một file `.aidev/` (mục sai bị bỏ, phần còn lại vẫn dùng). `path` = JSON pointer trong file. */
export const ConfigFileErrorSchema = z.strictObject({
  file: z.string().min(1).max(260),
  path: z.string().max(1024),
  message: z.string().max(1000),
});
export type ConfigFileError = z.infer<typeof ConfigFileErrorSchema>;

/** Nguồn của guard project: bản nhóm (`origin/<base>`), commit cấu hình, hay cả hai. `file` = file khai nó, vắng = `guards.yaml`. */
const ProjectGuardSchema = GuardDefSchema.extend({ source: z.enum(['team', 'local', 'both']), file: z.string().min(1).max(260).optional() });

/**
 * File ràng buộc (`project.yaml`, `policy.yaml`, `guards.yaml`) không đọc được ở bản nhóm hoặc ở commit cấu hình → engine
 * không tạo session (02 §3.9b) và từ chối nới. `team_ref_missing`: đã fetch được base mà `origin/<base>` không còn.
 */
export const TeamConfigProblemSchema = z.strictObject({
  source: z.enum(['team', 'local']),
  file: z.string().min(1).max(260),
  reason: z.enum(['unsupported_major', 'invalid', 'team_ref_missing']),
  message: z.string().max(1000),
});

/** Bản hợp của ba tầng (02 §8.2) có thể dài hơn trần 200 mục của một file. */
const policyGlobs = z.array(z.string().min(1).max(500)).max(1000);
/** Policy đang áp: mặc định ∪ bản nhóm ∪ commit cấu hình. Khoá snake_case như file YAML. */
export const EffectivePolicySchema = PolicyFileSchema.extend({
  protected_paths: policyGlobs,
  runner_config: policyGlobs,
  executables: z.strictObject({ deny_new: policyGlobs, allow: policyGlobs }),
  tests: z.strictObject({ forbid_new_skip: z.boolean(), forbid_test_count_drop: z.boolean() }),
});

/**
 * `project.config({projectId})` (Q3 của plan F12): cấu hình `.aidev/` đã đọc ở commit cấu hình, hợp với bản nhóm cho
 * loại ràng buộc (02 §3.9). `uncommitted` = working tree khác commit cấu hình → thay đổi CHƯA có hiệu lực (AC-12-13).
 */
export const ProjectConfigOutputSchema = z.strictObject({
  teamConstraints: TeamConstraintsSchema,
  guards: z.strictObject({ items: z.array(ProjectGuardSchema).max(64), errors: z.array(ConfigFileErrorSchema).max(100) }),
  roles: z.strictObject({ items: z.array(RoleDefinitionSchema).max(50), errors: z.array(ConfigFileErrorSchema).max(100) }),
  files: z.array(z.strictObject({ path: z.string().min(1).max(260), uncommitted: z.boolean() })).max(100),
  /**
   * File cấu hình đang dùng (02 §3.9), mỗi file ở mỗi nguồn một mục, và file `.yml` bị bỏ vì có `.yaml` cùng tên. `team` = bản nhóm, `local` = commit
   * cấu hình. Bản nhóm chỉ có file ràng buộc. Vắng = engine chưa điền.
   */
  configFiles: z.array(z.strictObject({ path: z.string().min(1).max(260), ignored: z.string().min(1).max(260).optional(), source: z.enum(['team', 'local']) })).max(2 * Object.keys(CONFIG_FILES).length).optional(),
  /**
   * Hai khoá thêm sau (T-12-30): vắng = engine chưa điền, UI không được hiểu là "không có vấn đề". `problems` rỗng = đọc được
   * hết; có mục của `.aidev/project.yaml` → UI khoá các điều khiển nhóm có thể ràng buộc. File policy lỗi không góp vào `policy`.
   */
  policy: EffectivePolicySchema.optional(),
  problems: z.array(TeamConfigProblemSchema).max(50).optional(),
  /** Loại host và cách tạo PR đang áp (F10 §6). Tuỳ chọn như hai khoá trên. */
  pr: PrConfigViewSchema.optional(),
});
export type ProjectConfigOutput = z.infer<typeof ProjectConfigOutputSchema>;

// ───────────────────────── guard.test ─────────────────────────

/** Guard chạy lâu hơn ngưỡng này → cảnh báo (F12 R17). */
export const GUARD_SLOW_MS = 300;
export const GuardLayerSchema = z.union([
  z.enum(['profile', 'sensitive', 'read_scope']),
  z.templateLiteral(['guard:', GuardNameSchema]),
]);

/**
 * `guard.test({projectId?, tool, input})` ("Thử guard", R17): chạy `dryRunToolGuard` của lõi — không cần session, không
 * ghi event. Là command vì chạy lệnh guard của người dùng. Không có `projectId` → chỉ các tầng cấp app.
 */
export const GuardTestInputSchema = z.strictObject({
  projectId: IdSchema.optional(),
  tool: z.string().min(1).max(200),
  input: z.unknown(),
});
export const GuardTestOutputSchema = z.strictObject({
  /** Theo thứ tự chạy; tầng sau một `deny` là `skipped` (AC-12-12). */
  layers: z
    .array(
      z.strictObject({
        layer: GuardLayerSchema,
        decision: z.enum(['allow', 'deny', 'skipped']),
        reason: z.string().max(1000).optional(),
        ms: z.number().nonnegative(),
      }),
    )
    .max(64),
  totalMs: z.number().nonnegative(),
});
export type GuardTestOutput = z.infer<typeof GuardTestOutputSchema>;

/** Tầng chạy chậm cần cảnh báo (chỉ guard, > `GUARD_SLOW_MS`). */
export function slowGuardLayers(out: GuardTestOutput): string[] {
  return out.layers.filter((l) => l.layer.startsWith('guard:') && l.decision !== 'skipped' && l.ms > GUARD_SLOW_MS).map((l) => l.layer);
}

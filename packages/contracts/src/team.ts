// Ràng buộc nhóm `.aidev/project.yaml` (02 §12.1, F12 R2c) và guard của project `.aidev/guards.yaml` (02 §7.3).
// Cả hai là loại RÀNG BUỘC (02 §3.9): áp HỢP bản nhóm (`origin/<base>`) và bản ở commit cấu hình — local chỉ siết thêm.
// Đọc file và tính `requires` (semver) ở `service-config` (T-12-16, T-12-44); ở đây chỉ schema và phép hợp thuần.
import { z } from 'zod';
import { ProviderIdSchema } from './api/endpoint.ts';
import { CommitShaSchema } from './api/trust.ts';
import { PrConfigSchema } from './pr-config.ts';
import { GuardDefSchema, uniqueGuardNames } from './guard.ts';

/** Dải semver của `requires` (ví dụ `">=2.1"`, `"^2.0.0"`, `">=2.1 <3"`); `service-config` kiểm thoả hay không. */
export const RequiresRangeSchema = z.string().trim().min(1).max(64).regex(/^[0-9A-Za-z.<>=^~*|\s-]+$/);

/** `.aidev/project.yaml` (`aidev/project@1`). Khoá snake_case như file YAML; `restrict` chỉ siết, không nới. */
export const ProjectYamlSchema = z.strictObject({
  schema: z.literal('aidev/project@1'),
  requires: RequiresRangeSchema.optional(),
  restrict: z
    .strictObject({
      decisions: z.literal('deny').optional(),
      providers: z.array(ProviderIdSchema).min(1).max(20).optional(),
      min_read_scope: z.literal('worktree').optional(),
      allow_unscoped_providers: z.literal(false).optional(),
      memory_proposals: z.literal('deny').optional(),
    })
    .optional(),
  /** Cách tạo PR (F10 R6b–R6e); không phải ràng buộc. */
  pr: PrConfigSchema.optional(),
});
export type ProjectYaml = z.infer<typeof ProjectYamlSchema>;

/** Ràng buộc đang áp (camelCase, dùng ở API: `project.config`, `workflow.preview.teamRestrictions`). Khoá vắng = không ràng buộc. */
export const TeamRestrictSchema = z.strictObject({
  decisions: z.literal('deny').optional(),
  providers: z.array(ProviderIdSchema).max(20).optional(),
  minReadScope: z.literal('worktree').optional(),
  allowUnscopedProviders: z.literal(false).optional(),
  memoryProposals: z.literal('deny').optional(),
});
export type TeamRestrict = z.infer<typeof TeamRestrictSchema>;
export const TEAM_RESTRICT_KEYS = ['decisions', 'providers', 'minReadScope', 'allowUnscopedProviders', 'memoryProposals'] as const;
export type TeamRestrictKey = (typeof TEAM_RESTRICT_KEYS)[number];

/** Nguồn của một ràng buộc: chỉ bản nhóm, chỉ bản local (commit cấu hình), hoặc cả hai. */
export const TEAM_SOURCES = ['team', 'local', 'both'] as const;
export const TeamSourceSchema = z.enum(TEAM_SOURCES);
export type TeamSource = z.infer<typeof TeamSourceSchema>;

/** Ràng buộc nhóm đã hợp của project (plan F12 §3): vào snapshot (02 §3.10) và tab Ràng buộc nhóm. */
export const TeamConstraintsSchema = z.strictObject({
  /**
   * `requires` đang áp; null = không file nào khai. Cả hai bản cùng khai → `service-config` ghép thành một dải
   * (nối bằng dấu cách = phải thoả cả hai, cú pháp semver). `satisfied: false` → badge ⚠, chặn tạo session (AC-12-27).
   */
  requires: z.strictObject({ range: z.string().trim().min(1).max(130), satisfied: z.boolean() }).nullable(),
  restrict: TeamRestrictSchema,
  /** Nguồn từng mục đang áp (khoá `requires` hoặc khoá của `restrict`). */
  source: z.partialRecord(z.enum(['requires', ...TEAM_RESTRICT_KEYS]), TeamSourceSchema),
  /** Commit của bản nhóm đã đọc; null = không có remote (không có cấu hình nhóm). */
  teamConfigSha: CommitShaSchema.nullable(),
});
export type TeamConstraints = z.infer<typeof TeamConstraintsSchema>;

/** `restrict` của file YAML → dạng API. */
export function teamRestrictFromYaml(file: ProjectYaml | null | undefined): TeamRestrict {
  const r = file?.restrict;
  if (!r) return {};
  return {
    ...(r.decisions ? { decisions: r.decisions } : {}),
    ...(r.providers ? { providers: [...r.providers] } : {}),
    ...(r.min_read_scope ? { minReadScope: r.min_read_scope } : {}),
    ...(r.allow_unscoped_providers === false ? { allowUnscopedProviders: false as const } : {}),
    ...(r.memory_proposals ? { memoryProposals: r.memory_proposals } : {}),
  };
}

/**
 * Hợp hai bộ ràng buộc (02 §3.9: local chỉ THÊM, không bớt được quy tắc nhóm): mục có ở bất kỳ bên nào đều áp;
 * `providers` có ở cả hai bên → giao (chặt hơn; giao rỗng = không provider nào được dùng). Trả kèm nguồn từng mục.
 */
export function mergeTeamRestrict(team: TeamRestrict, local: TeamRestrict): { restrict: TeamRestrict; source: Partial<Record<TeamRestrictKey, TeamSource>> } {
  const restrict: TeamRestrict = {};
  const source: Partial<Record<TeamRestrictKey, TeamSource>> = {};
  for (const k of TEAM_RESTRICT_KEYS) {
    const t = team[k];
    const l = local[k];
    if (t === undefined && l === undefined) continue;
    source[k] = t !== undefined && l !== undefined ? 'both' : t !== undefined ? 'team' : 'local';
  }
  if (team.decisions ?? local.decisions) restrict.decisions = 'deny';
  if (team.minReadScope ?? local.minReadScope) restrict.minReadScope = 'worktree';
  if (team.allowUnscopedProviders === false || local.allowUnscopedProviders === false) restrict.allowUnscopedProviders = false;
  if (team.memoryProposals ?? local.memoryProposals) restrict.memoryProposals = 'deny';
  if (team.providers && local.providers) restrict.providers = team.providers.filter((p) => local.providers?.includes(p));
  else if (team.providers ?? local.providers) restrict.providers = [...(team.providers ?? local.providers ?? [])];
  return { restrict, source };
}

/** `.aidev/guards.yaml` (`aidev/guards@1`, 02 §7.3): guard của project, chạy sau guard cấp app; không có cờ `enabled`. */
export const GuardsYamlSchema = z.strictObject({
  schema: z.literal('aidev/guards@1'),
  guards: uniqueGuardNames(GuardDefSchema),
});
export type GuardsYaml = z.infer<typeof GuardsYamlSchema>;

// @aidev/service-config — config: đọc `.aidev/` ở commit cấu hình, ràng buộc nhóm, plugin snapshot.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 200 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';
import { type ProjectConfigDeps, projectConfig } from './project-config.ts';

// Tin cậy lệnh (INV-21) nằm ở `service-config-trust` (ADR-034); xuất lại đủ để nơi đang dùng không phải đổi.
export type {
  ConfigDoc, ConfigGitPort, ConfigReader, ConfigRefInput, ConfigSnapshot, RetrustResult, RuntimeTrust, TrustLastCommit, TrustRecord, TrustReview, TrustedOf,
} from '@aidev/service-config-trust';
export {
  CHECKS_YAML, GUARDS_YAML, InvalidBranchNameError, UntrustedCommandError, argvText, assertBranchName, checkCommands, commandsHash, configRef,
  createRuntimeTrust, extractCommands, guardCommand, isBranchName, prCommand, remoteRef, retrust, reviewOf, sortCommands, trustDiff, trustInfoDiff,
  trustedChecksRunner,
} from '@aidev/service-config-trust';
// Phần snapshot của session do service-config cung cấp (T-08-12): ràng buộc nhóm, policy đã hợp, tập lệnh đã tin cậy.
export { sessionConfigSources } from './session-snapshot.ts';
export type { SessionConfigDeps, SessionConfigSources } from './session-snapshot.ts';
// Ràng buộc nhóm `.aidev/project.yaml` (F12 R2c; T-12-16).
export { PROJECT_YAML, configHealthOf, createTeamConstraints, readTeamConstraints, readTeamDoc, settingsConflicts, teamRef } from './team.ts';
export type { ReadTeamOptions } from './team.ts';
export type {
  ConfigHealth, TeamConfigProblem, TeamConstraintsDeps, TeamConstraintsRead, TeamConstraintsService, TeamProjectRef,
} from './team.ts';
export { compareVersions, parseVersion, satisfiesRange, validRange } from './requires.ts';
export { SHELL_DISABLED, buildPluginSnapshot, createPluginSnapshot, pluginHash, sanitizeMarkdown } from './plugin-snapshot.ts'; // T-06-26
export type { PluginChange, PluginChangeKind, PluginEntry, PluginSnapshot, PluginTreeReader } from './plugin-snapshot.ts';

// guards.yaml, roles.yaml và query `project.config` (F12 R6c, R17; T-12-17).
export {
  ConfigIssues, ROLES_YAML, mergeGuards, parseGuards, parseRoles, projectConfig, readProjectGuards,
} from './project-config.ts';
export type { ProjectConfigDeps } from './project-config.ts';

// checks.yaml, policy.yaml (F08; T-08-06).
export { POLICY_YAML, parseChecks, readChecks, readPolicy } from './checks-policy.ts';
export type { ChecksRead, PolicyRead } from './checks-policy.ts';

/**
 * Đăng ký handler của `service-config` lên router. Không có cổng (`engine-host` chưa nối git) → không đăng ký gì
 * (query trả `unsupported` từ router).
 */
export function registerConfigHandlers(router: KernelRouter, deps?: ProjectConfigDeps): void {
  if (!deps) return;
  router.handle('project.config', ({ projectId }) => projectConfig(deps, projectId));
}

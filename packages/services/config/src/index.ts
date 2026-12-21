// @aidev/service-config — config: đọc `.aidev/` ở commit cấu hình, tin cậy lệnh INV-21, plugin snapshot.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 200 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';
import { projectChecks } from './checks-policy.ts';
import { type ProjectConfigDeps, projectConfig } from './project-config.ts';

// Tin cậy lệnh + tin cậy lại (F12 R2, R2b; INV-21; T-12-15). `service-project` lưu trạng thái, gọi các hàm này.
export type { ConfigDoc, ConfigGitPort, ConfigReader, ConfigSnapshot, TrustLastCommit } from './git-port.ts';
export { argvText, configRef, extractCommands, remoteRef, reviewOf, trustDiff } from './trust-commands.ts';
// Tên branch base hợp lệ (review #261: tên như `main~1` là biểu thức git, đọc ra commit khác).
export { InvalidBranchNameError, assertBranchName, isBranchName } from './branch-name.ts';
export type { ConfigRefInput, TrustReview } from './trust-commands.ts';
export { commandsHash, sortCommands } from './trust-hash.ts';
export { retrust, trustInfoDiff } from './retrust.ts';
// INV-21 lúc chạy (F08 R1c; T-08-12): so lại từng lệnh với tập đã tin cậy của snapshot trước khi chạy.
export { UntrustedCommandError, checkCommands, createRuntimeTrust, guardCommand, trustedChecksRunner } from './runtime-trust.ts';
export type { RuntimeTrust, TrustedOf } from './runtime-trust.ts';
// Phần snapshot của session do service-config cung cấp (T-08-12): ràng buộc nhóm, policy đã hợp, tập lệnh đã tin cậy.
export { enabledAppGuards, sessionConfigSources } from './session-snapshot.ts';
export type { SessionConfigDeps, SessionConfigSources } from './session-snapshot.ts';
export type { RetrustResult, TrustRecord } from './retrust.ts';
// Ràng buộc nhóm `.aidev/project.yaml` (F12 R2c; T-12-16).
export { PROJECT_YAML, configHealthOf, createTeamConstraints, readTeamConstraints, readTeamDoc, settingsConflicts, teamRef } from './team.ts';
export type { ReadTeamOptions } from './team.ts';
export type {
  ConfigHealth, TeamConfigProblem, TeamConstraintsDeps, TeamConstraintsRead, TeamConstraintsService, TeamProjectRef,
} from './team.ts';
export { compareVersions, parseVersion, satisfiesRange, validRange } from './requires.ts';
export { SHELL_DISABLED, buildPluginSnapshot, createPluginSnapshot, sanitizeMarkdown } from './plugin-snapshot.ts'; // T-06-26
export type { PluginChange, PluginChangeKind, PluginEntry, PluginSnapshot, PluginSnapshotPort, PluginTreeReader } from './plugin-snapshot.ts';

// guards.yaml, roles.yaml và query `project.config` (F12 R6c, R17; T-12-17).
export {
  ConfigIssues, GUARDS_YAML, ROLES_YAML, mergeGuards, parseGuards, parseRoles, projectConfig, readProjectGuards,
} from './project-config.ts';
export type { ProjectConfigDeps } from './project-config.ts';

// checks.yaml, policy.yaml, R6 và query `project.checks` (F08; T-08-06).
export {
  CHECKS_YAML, POLICY_YAML, parseChecks, projectChecks, readChecks, readPolicy, workflowChecksErrors,
} from './checks-policy.ts';
export type { ChecksRead, PolicyRead, ProjectChecksDeps, WorkflowChecksErrors } from './checks-policy.ts';

/**
 * Đăng ký handler của `service-config` lên router. Không có cổng (`engine-host` chưa nối git) → không đăng ký gì
 * (query trả `unsupported` từ router).
 */
export function registerConfigHandlers(router: KernelRouter, deps?: ProjectConfigDeps): void {
  if (!deps) return;
  router.handle('project.config', ({ projectId }) => projectConfig(deps, projectId));
  router.handle('project.checks', ({ projectId }) => projectChecks(deps, projectId));
}

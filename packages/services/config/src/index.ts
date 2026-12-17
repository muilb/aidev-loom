// @aidev/service-config — config: đọc `.aidev/` ở commit cấu hình, tin cậy lệnh INV-21, plugin snapshot.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 1 200 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';

// Tin cậy lệnh + tin cậy lại (F12 R2, R2b; INV-21; T-12-15). `service-project` lưu trạng thái, gọi các hàm này.
export type { ConfigDoc, ConfigGitPort, ConfigReader, ConfigSnapshot, TrustLastCommit } from './git-port.ts';
export { argvText, configRef, extractCommands, reviewOf, trustDiff } from './trust-commands.ts';
export type { ConfigRefInput, TrustReview } from './trust-commands.ts';
export { commandsHash, sortCommands } from './trust-hash.ts';
export { retrust, trustInfoDiff } from './retrust.ts';
export type { RetrustResult, TrustRecord } from './retrust.ts';
// Ràng buộc nhóm `.aidev/project.yaml` (F12 R2c; T-12-16).
export { PROJECT_YAML, configHealthOf, createTeamConstraints, readTeamConstraints, settingsConflicts, teamRef } from './team.ts';
export type {
  ConfigHealth, TeamConfigProblem, TeamConstraintsDeps, TeamConstraintsRead, TeamConstraintsService, TeamProjectRef,
} from './team.ts';
export { compareVersions, parseVersion, satisfiesRange, validRange } from './requires.ts';

/** Đăng ký handler của `service-config` lên router. Chưa có handler nào (khung rỗng, T-06-44). */
export function registerConfigHandlers(_router: KernelRouter): void {
  // Chưa có handler: đọc `.aidev/`, tin cậy lệnh và plugin snapshot do task F08, F10, F12, F06 thêm.
}

// @aidev/service-config-trust — tin cậy lệnh khai trong `.aidev/` (INV-21; F12 R2, R2b; F08 R1c): gom lệnh ở commit cấu hình, so với tập đã tin
// cậy, tin cậy lại, và chặn lệnh lạ ngay trước khi chạy. Tách từ `service-config` (ADR-034); `service-project` lưu trạng thái tin cậy.
export type { ConfigDoc, ConfigGitPort, ConfigReader, ConfigSnapshot, TrustLastCommit } from './git-port.ts';
export { CHECKS_YAML, GUARDS_YAML } from './files.ts';
export { argvText, configRef, extractCommands, prCommand, remoteRef, reviewOf, trustDiff } from './trust-commands.ts';
export type { ConfigRefInput, TrustReview } from './trust-commands.ts';
// Tên branch base hợp lệ (review #261: tên như `main~1` là biểu thức git, đọc ra commit khác).
export { InvalidBranchNameError, assertBranchName, isBranchName } from './branch-name.ts';
export { commandsHash, sortCommands } from './trust-hash.ts';
export { retrust, trustInfoDiff } from './retrust.ts';
export type { RetrustResult, TrustRecord } from './retrust.ts';
export { UntrustedCommandError, checkCommands, createRuntimeTrust, guardCommand, trustedChecksRunner } from './runtime-trust.ts';
export type { RuntimeTrust, TrustedOf } from './runtime-trust.ts';

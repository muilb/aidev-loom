// @aidev/service-project-checks — mọi thứ của tab Checks: xem check, tên check trong workflow, đề xuất từ repo, Self-test (F08 §4.3, R6, R7, R13; ADR-029).
// Tách từ `service-config` và `service-project`; `service-project` nối lệnh vì chỉ nó biết bản ghi project.
export const PACKAGE_NAME = '@aidev/service-project-checks';

export { projectChecks, workflowChecksErrors } from './checks.ts';
export type { ProjectChecksDeps, WorkflowChecksErrors } from './checks.ts';
export { checkDraft, readDraft } from './draft.ts'; // R14 (T-08-28); `readDraft` cho chạy thử và lưu
export type { DraftRead } from './draft.ts';
export { proposeChecks } from './propose.ts'; // R13 (T-08-26)
export type { RepoRootPort } from './propose.ts';
export { type CheckRuns, createCheckRuns } from './runs.ts';
export { selfTestChecks } from './self-test.ts';
export type { SelfTestPort, SelfTestProject } from './self-test.ts';
export { trialChecks, type TrialDeps } from './trial.ts'; // R15 (T-08-29)
export { type ChecksFilePort, writeChecksDraft } from './write.ts'; // R16 (T-08-30)

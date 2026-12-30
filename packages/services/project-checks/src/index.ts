// @aidev/service-project-checks — mọi thứ của tab Checks: xem check, tên check trong workflow, Self-test (F08 §4.3, R6, R7; ADR-029).
// Tách từ `service-config` và `service-project`; `service-project` nối lệnh vì chỉ nó biết bản ghi project.
export const PACKAGE_NAME = '@aidev/service-project-checks';

export { projectChecks, workflowChecksErrors } from './checks.ts';
export type { ProjectChecksDeps, WorkflowChecksErrors } from './checks.ts';
export { selfTestChecks } from './self-test.ts';
export type { SelfTestPort, SelfTestProject } from './self-test.ts';

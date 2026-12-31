/** @aidev/kernel — lõi: session, scheduler, workflow runner, event bus, guard, budget, recover, chat ghi trạng thái. 01 §3, ADR-013. */
// File do N-a giữ (docs/plans/phase1 README §5). Module dịch vụ (settings, project, agents, workflow-catalog, diagnostics,
// views) ở `packages/services/*` (ADR-013); chúng chỉ dùng API công khai export ở đây.
export const PACKAGE_NAME = '@aidev/kernel';
export { createProviderRegistry } from './provider-registry.ts';
export type { CapabilityCheck, CapabilityRejection, ListedProvider, ModelLists, ModelListView, ProviderRegistry } from './provider-registry.ts';
export type * from './services.ts';
export * from './events/index.ts';
export { normalizeFile } from './finding-file.ts';
// Luồng A
export * from './session/index.ts';
export * from './scheduler/index.ts';
export * from './runner/index.ts';
export * from './budget/index.ts';
export * from './recover/index.ts';
// Lõi xuất lại nguyên phần guard: nơi khác không import thẳng `@aidev/guard` (ADR-038 §B1).
export * from '@aidev/guard';
export * from './chat/index.ts';
export * from './human/index.ts';
export { createDecisionProviderRegistry, type DecisionLedger, decisionLedger, type DecisionProviderRegistry } from './decider/index.ts';

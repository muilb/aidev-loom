/** @aidev/kernel — Session, scheduler, workflow runner, store, event bus, policy, budget, decider, memory. 01 §3. */
// File do N-a giữ (docs/plans/phase1 README §5): mọi module Phase 1 đã được export sẵn; luồng sau không sửa file này.
export const PACKAGE_NAME = '@aidev/kernel';
export { createProviderRegistry } from './provider-registry.ts';
export type { CapabilityCheck, CapabilityRejection, ProviderRegistry } from './provider-registry.ts';
export type * from './services.ts';
export * from './events/index.ts';
// Luồng A
export * from './session/index.ts';
export * from './scheduler/index.ts';
export * from './runner/index.ts';
export * from './budget/index.ts';
export * from './recover/index.ts';
export * from './guard/index.ts';
export * from './views/chat/index.ts';
// Luồng B
export * from './project/index.ts';
export * from './settings/index.ts';
export * from './agents/index.ts';
export * from './diagnostics/index.ts';
export * from './views/tree/index.ts';
export * from './workflow-catalog/index.ts';

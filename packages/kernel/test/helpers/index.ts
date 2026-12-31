// `@aidev/kernel/testing` (ADR-013 bước 5): helper test dùng chung của lõi, cho test của package dịch vụ. Chỉ file test
// được import entry này (dependency-cruiser `kernel-testing-only-in-tests`).
export * from './chat-harness.ts';
export * from './fake-agent.ts';
export * from './fake-providers.ts';
export * from './kernel-env.ts';
export * from './runtime-stub.ts';
export * from './symlink.ts';
export * from './unzip.ts';
// `TEST_KEYRING` / `TestDb` trùng tên với `kernel-env.ts` (cùng giá trị khoá) → chỉ re-export phần riêng.
export { harness, openPhase1Db, type Harness, type Published } from './phase1-db.ts';
export { openTestDb, tamper } from '@aidev/event-log/testing';
